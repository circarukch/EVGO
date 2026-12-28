// A virtual OCPP 1.6J charge point that follows the rules a real one does: one message at a time, a cable that
// is plugged in or not, charging that carries on while the network is down, and transaction messages that are
// kept and sent again until the server answers. Used by the simulator and the end-to-end test.
import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";

export interface VirtualChargerOptions {
  url: string; // ws(s)://host/ocpp/<chargePointId>
  password?: string;
  connectors?: number;
  powerKw?: number;
  vendor?: string;
  model?: string;
  heartbeatSec?: number;
  /** After an accepted remote start, how long to wait for the cable (ConnectionTimeOut). */
  plugInTimeoutMs?: number;
  reconnectMs?: number;
  /** Whether it can answer TriggerMessage (optional in OCPP 1.6). */
  supportsTrigger?: boolean;
  log?: (line: string) => void;
}

interface Session {
  idTag: string;
  meterStart: number;
  startedAt: string;
  /** Unknown until the server answers StartTransaction. */
  transactionId?: number;
}

interface Plug {
  id: number;
  cable: boolean;
  faulted: boolean;
  status: string;
  meterWh: number;
  session?: Session;
  /** Accepted remote start waiting for the cable. */
  waiting?: { idTag: string; timer: NodeJS.Timeout };
}

interface Queued {
  action: string;
  payload: () => Record<string, unknown>;
  /** Transaction messages survive a lost connection and are retried. */
  keep: boolean;
  attempts: number;
  done: (answer: any) => void;
}

export class VirtualCharger {
  readonly plugs: Plug[];
  readonly id: string;
  /** Commands received from the server, in order. */
  readonly commands: { action: string; payload: any }[] = [];
  /** HTTP status when the server refused the connection. */
  refusedWith?: number;
  /** Make the next remote start fail, as a charger with an internal problem does. */
  rejectStarts = false;

  private ws?: WebSocket;
  private booted = false;
  private closing = false;
  private cut = false;
  private heartbeat?: NodeJS.Timeout;
  private retry?: NodeJS.Timeout;
  private readonly queue: Queued[] = [];
  private paused = false;
  private inFlight?: { uid: string; item: Queued };

  constructor(private readonly o: VirtualChargerOptions) {
    this.id = decodeURIComponent(o.url.split("/").filter(Boolean).pop()!);
    this.plugs = Array.from({ length: o.connectors ?? 1 }, (_, i) => ({ id: i + 1, cable: false, faulted: false, status: "Available", meterWh: 0 }));
  }

  get online() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  /** Connect. Resolves true once online, false if the server refused the login. Reconnects by itself afterwards. */
  connect(): Promise<boolean> {
    return new Promise((resolve) => {
      const headers: Record<string, string> = {};
      if (this.o.password) headers.authorization = `Basic ${Buffer.from(`${this.id}:${this.o.password}`).toString("base64")}`;
      const ws = new WebSocket(this.o.url, "ocpp1.6", { headers });
      this.ws = ws;
      ws.on("unexpected-response", (_req, res) => {
        this.refusedWith = res.statusCode;
        this.log(`server refused the connection (HTTP ${res.statusCode}): check the charger ID and password`);
        ws.terminate();
        resolve(false);
      });
      ws.on("error", (e) => this.log(`connection error: ${e.message}`));
      ws.on("message", (raw) => this.onMessage(raw.toString()));
      ws.on("open", () => {
        this.log("connected");
        if (!this.booted) this.boot();
        this.pump();
        resolve(true);
      });
      ws.on("close", () => {
        if (this.ws !== ws) return;
        clearInterval(this.heartbeat);
        // The message we were waiting on is lost; transaction messages go back to the front.
        const lost = this.inFlight?.item;
        this.inFlight = undefined;
        if (lost?.keep) this.queue.unshift(lost);
        for (let i = this.queue.length - 1; i >= 0; i--) if (!this.queue[i].keep) this.queue.splice(i, 1);
        if (!this.closing && !this.cut && this.refusedWith === undefined) this.reconnectSoon();
      });
    });
  }

  private reconnectSoon() {
    this.log("disconnected, trying again");
    this.retry = setTimeout(() => void this.connect(), this.o.reconnectMs ?? 3000);
  }

  private boot() {
    this.booted = true;
    void this.send("BootNotification", () => ({
      chargePointVendor: this.o.vendor ?? "EVGO",
      chargePointModel: this.o.model ?? "AC-22",
      firmwareVersion: "virtual-1.0",
    })).then((r) => this.beat(r?.interval));
    for (const p of this.plugs) this.report(p);
  }

  private beat(interval?: number) {
    clearInterval(this.heartbeat);
    const every = this.o.heartbeatSec ?? Math.max(5, Math.min(interval ?? 60, 300));
    this.heartbeat = setInterval(() => void this.send("Heartbeat", () => ({})), every * 1000);
  }

  // ---------- What a person or the vehicle does ----------

  plugIn(n = 1) {
    const p = this.plug(n);
    p.cable = true;
    if (p.waiting) {
      clearTimeout(p.waiting.timer);
      const { idTag } = p.waiting;
      p.waiting = undefined;
      this.begin(p, idTag);
    } else if (!p.session) this.set(p, "Preparing");
  }

  unplug(n = 1) {
    const p = this.plug(n);
    p.cable = false;
    if (p.session) this.end(p, "EVDisconnected");
    this.set(p, "Available");
  }

  /** Energy flows: move the meter on and report it. */
  deliver(wh: number, n = 1) {
    const p = this.plug(n);
    if (!p.session) return;
    p.meterWh += wh;
    this.meterValues(p);
  }

  /** RFID card held against the reader. Resolves to the server's answer. */
  async tapCard(idTag: string, n = 1): Promise<string> {
    const status = (await this.send("Authorize", () => ({ idTag })))?.idTagInfo?.status;
    if (status === "Accepted") this.begin(this.plug(n), idTag);
    return status;
  }

  emergencyStop(n = 1) {
    const p = this.plug(n);
    p.faulted = true;
    if (p.session) this.end(p, "EmergencyStop");
    this.set(p, "Faulted");
  }

  clearFault(n = 1) {
    const p = this.plug(n);
    p.faulted = false;
    this.set(p, p.cable ? "Preparing" : "Available");
  }

  /** Network cable out. Charging carries on. */
  cutNetwork() {
    this.cut = true;
    clearTimeout(this.retry);
    this.ws?.terminate();
  }

  restoreNetwork() {
    this.cut = false;
    return this.connect();
  }

  /** Send a raw message, for testing repeats. */
  raw(action: string, payload: Record<string, unknown>) {
    return this.send(action, () => payload);
  }

  close() {
    this.closing = true;
    clearInterval(this.heartbeat);
    clearTimeout(this.retry);
    for (const p of this.plugs) if (p.waiting) clearTimeout(p.waiting.timer);
    this.ws?.close();
  }

  // ---------- Charging ----------

  private plug(n: number): Plug {
    const p = this.plugs[n - 1];
    if (!p) throw new Error(`No plug ${n}`);
    return p;
  }

  private begin(p: Plug, idTag: string) {
    const session: Session = { idTag, meterStart: p.meterWh, startedAt: new Date().toISOString() };
    p.session = session;
    this.set(p, "Preparing");
    void this.send("StartTransaction", () => ({ connectorId: p.id, idTag, meterStart: session.meterStart, timestamp: session.startedAt }), true).then((r) => {
      session.transactionId = r?.transactionId ?? 0;
      if (r?.idTagInfo?.status !== "Accepted" && p.session === session) {
        this.log(`plug ${p.id}: start refused (${r?.idTagInfo?.status})`);
        p.session = undefined;
        this.set(p, p.cable ? "Preparing" : "Available");
      } else if (p.session === session) {
        this.log(`plug ${p.id}: charging, transaction ${session.transactionId}`);
        this.set(p, "Charging");
      }
    });
  }

  private end(p: Plug, reason: string) {
    const s = p.session!;
    p.session = undefined;
    const meterStop = p.meterWh;
    const timestamp = new Date().toISOString();
    this.log(`plug ${p.id}: stopped (${reason}), meter ${meterStop} Wh`);
    void this.send("StopTransaction", () => ({ transactionId: s.transactionId ?? 0, idTag: s.idTag, meterStop, timestamp, reason }), true);
  }

  private meterValues(p: Plug) {
    const s = p.session!;
    const watts = Math.round((this.o.powerKw ?? 22) * 1000);
    const reading = {
      timestamp: new Date().toISOString(),
      sampledValue: [
        { value: String(p.meterWh), measurand: "Energy.Active.Import.Register", unit: "Wh", context: "Sample.Periodic" },
        // A three-phase meter reports the total and each phase; only the total counts.
        { value: String(watts), measurand: "Power.Active.Import", unit: "W" },
        ...["L1", "L2", "L3"].map((phase) => ({ value: String(Math.round(watts / 3)), measurand: "Power.Active.Import", unit: "W", phase })),
      ],
    };
    void this.send("MeterValues", () => ({ connectorId: p.id, transactionId: s.transactionId ?? 0, meterValue: [reading] }), true);
  }

  private set(p: Plug, status: string) {
    if (p.status === status) return;
    p.status = status;
    this.report(p);
  }

  private report(p: Plug) {
    const { status, faulted, id } = p;
    void this.send("StatusNotification", () => ({ connectorId: id, errorCode: faulted ? "OtherError" : "NoError", status, timestamp: new Date().toISOString() }), true);
  }

  // ---------- Commands from the server ----------

  private onCommand(uid: string, action: string, payload: any) {
    this.commands.push({ action, payload });
    this.log(`command ${action} ${JSON.stringify(payload)}`);
    const answer = (status: string) => this.ws?.send(JSON.stringify([3, uid, { status }]));
    switch (action) {
      case "RemoteStartTransaction": {
        const p = this.plugs[Number(payload.connectorId ?? 1) - 1];
        const ok = !!p && !p.faulted && !p.session && !p.waiting && p.status !== "Finishing" && !this.rejectStarts;
        answer(ok ? "Accepted" : "Rejected");
        if (!ok) return;
        const idTag = String(payload.idTag);
        if (p.cable) return this.begin(p, idTag);
        this.set(p, "Preparing");
        const timer = setTimeout(() => {
          p.waiting = undefined;
          this.set(p, "Available");
        }, this.o.plugInTimeoutMs ?? 60_000);
        p.waiting = { idTag, timer };
        return;
      }
      case "RemoteStopTransaction": {
        const p = this.plugs.find((x) => x.session?.transactionId === payload.transactionId);
        answer(p ? "Accepted" : "Rejected");
        if (p) {
          this.end(p, "Remote");
          this.set(p, "Finishing");
        }
        return;
      }
      case "UnlockConnector": {
        const p = this.plugs[Number(payload.connectorId) - 1];
        answer(p ? "Unlocked" : "NotSupported");
        if (p?.session) {
          this.end(p, "UnlockCommand");
          this.set(p, "Finishing");
        }
        return;
      }
      case "TriggerMessage": {
        const can = this.o.supportsTrigger !== false && payload.requestedMessage === "StatusNotification";
        answer(can ? "Accepted" : "NotImplemented");
        if (can) for (const p of this.plugs) this.report(p);
        return;
      }
      case "Reset":
        answer("Accepted");
        for (const p of this.plugs) {
          if (p.session) this.end(p, payload.type === "Hard" ? "HardReset" : "SoftReset");
          p.status = p.cable ? "Preparing" : "Available";
        }
        this.log("restarting");
        // Let the StopTransaction go out, then boot afresh.
        setTimeout(() => {
          this.booted = false;
          this.ws?.close();
        }, 300);
        return;
      default:
        this.ws?.send(JSON.stringify([4, uid, "NotImplemented", `${action} is not supported`, {}]));
    }
  }

  // ---------- Messages: one at a time, as OCPP-J requires ----------

  private send(action: string, payload: () => Record<string, unknown>, keep = false): Promise<any> {
    return new Promise((done) => {
      if (!this.online && !keep) return done(undefined);
      this.queue.push({ action, payload, keep, attempts: 0, done });
      this.pump();
    });
  }

  private pump() {
    if (this.inFlight || this.paused || !this.online) return;
    const item = this.queue.shift();
    if (!item) return;
    const uid = randomUUID();
    this.inFlight = { uid, item };
    // Built now, not when queued: a StopTransaction made offline needs the id its StartTransaction got.
    this.ws!.send(JSON.stringify([2, uid, item.action, item.payload()]));
  }

  private onMessage(raw: string) {
    const f = JSON.parse(raw);
    if (f[0] === 2) return this.onCommand(f[1], f[2], f[3]);
    if (this.inFlight?.uid !== f[1]) return;
    const { item } = this.inFlight!;
    this.inFlight = undefined;
    if (f[0] === 4) {
      this.log(`${item.action} failed: ${f[2]} ${f[3]}`);
      // TransactionMessageAttempts: the server had a problem, so try again shortly.
      if (item.keep && ++item.attempts < 5) {
        this.queue.unshift(item); // in order: later messages wait for this one
        this.paused = true;
        setTimeout(() => {
          this.paused = false;
          this.pump();
        }, 1000);
        return;
      }
    }
    item.done(f[0] === 3 ? f[2] : undefined);
    this.pump();
  }

  private log(line: string) {
    this.o.log?.(line);
  }
}
