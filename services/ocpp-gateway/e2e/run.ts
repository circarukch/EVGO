// End-to-end charging test over real OCPP 1.6J. Starts the API and the OCPP gateway as separate processes, adds a
// charger the way an operator does, connects a virtual one, and uses it through the same API calls the app makes.
// Every bill is checked against the energy the charger itself delivered.
//
//   pnpm --filter @evgo/api build
//   E2E_DATABASE_URL=postgresql://evgo:evgo_dev_only@localhost:5432/evgo_e2e pnpm --filter @evgo/ocpp-gateway e2e
//
// The database is WIPED and seeded each run, so its name must end in _e2e.
import { ChildProcess, execFileSync, spawn } from "node:child_process";
import { openSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { VirtualCharger } from "../src/virtual-charger.js";

const here = dirname(fileURLToPath(import.meta.url));
const apiDir = join(here, "../../api");
const gatewayDir = join(here, "..");
const db = process.env.E2E_DATABASE_URL ?? "postgresql://evgo:evgo_dev_only@localhost:5432/evgo_e2e";
if (!/_e2e$/.test(new URL(db).pathname)) throw new Error("E2E_DATABASE_URL must name a database ending in _e2e: this test wipes it");

const API_PORT = 3901;
const GW_PORT = 9901;
const API = `http://localhost:${API_PORT}/v1`;
const WS = `ws://localhost:${GW_PORT}/ocpp`;
const logFile = process.env.E2E_LOG ?? "/tmp/evgo-ocpp-e2e.log";
writeFileSync(logFile, "");
const START_WAIT_MS = 4000;
const PRICE = 1800; // paise per kWh

const env = {
  ...process.env,
  NODE_ENV: "development",
  DATABASE_URL: db,
  OTP_DEV_ECHO: "true",
  JWT_SECRET: "e2e",
  ADMIN_API_KEY: "e2e-admin",
  GATEWAY_API_KEY: "e2e-gateway",
  CHARGER_CONTROL: "gateway",
  PAYMENT_GATEWAY: "mock",
  CHARGER_START_WAIT_MS: String(START_WAIT_MS),
  CHARGER_STOP_WAIT_MS: "4000",
  OCPP_GATEWAY_URL: `http://localhost:${GW_PORT}`,
  OCPP_PUBLIC_URL: WS,
  CORE_API_URL: API,
  OCPP_LOG: "1",
};

// ---------- Small helpers ----------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, fn: () => T | Promise<T>, ms = 8000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
}
function equal(actual: unknown, expected: unknown, what: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
const cost = (wh: number) => Math.ceil((wh * PRICE) / 1000);

async function req(method: string, path: string, headers: Record<string, string>, body?: unknown) {
  const res = await fetch(`${API}${path}`, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
}
const admin = (method: string, path: string, body?: unknown) => req(method, path, { "x-admin-key": "e2e-admin" }, body);
async function must(p: Promise<{ status: number; body: any }>) {
  const r = await p;
  if (r.status >= 300) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)}`);
  return r.body;
}

let phones = 9_100_000_000;
async function customer(walletPaise = 0) {
  const phone = String(phones++);
  const { devCode } = await must(req("POST", "/auth/otp/request", {}, { phone }));
  const { accessToken } = await must(req("POST", "/auth/otp/verify", {}, { phone, code: devCode }));
  const call = (method: string, path: string, body?: unknown) => req(method, path, { authorization: `Bearer ${accessToken}` }, body);
  const me = {
    call,
    topUp: async (amountPaise: number) => {
      const t = await must(call("POST", "/wallet/topups", { amountPaise }));
      await must(call("POST", `/wallet/topups/${t.topUpId}/mock-confirm`));
    },
    balance: async () => (await must(call("GET", "/wallet"))).balancePaise as number,
    start: () => call("POST", "/charging/sessions", { chargePointId: CP, connectorId: 1 }),
    active: async () => (await must(call("GET", "/charging/sessions/active"))).session,
    get: (id: string) => must(call("GET", `/charging/sessions/${id}`)),
    recent: async () => (await must(call("GET", "/charging/sessions"))).sessions as any[],
    stop: (id: string) => call("POST", `/charging/sessions/${id}/stop`),
  };
  if (walletPaise) await me.topUp(walletPaise);
  return me;
}

const procs: Record<string, ChildProcess> = {};
const out = openSync(logFile, "a");
async function startApi() {
  procs.api = spawn("node", ["dist/main.js"], { cwd: apiDir, env: { ...env, PORT: String(API_PORT) }, stdio: ["ignore", out, out] });
  await until("the API", () => fetch(`${API}/health`).then((r) => r.ok, () => false), 20_000);
}
async function startGateway() {
  procs.gateway = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], { cwd: gatewayDir, env: { ...env, PORT: String(GW_PORT) }, stdio: ["ignore", out, out] });
  await until("the gateway", () => fetch(`http://localhost:${GW_PORT}/`).then((r) => r.ok, () => false), 20_000);
}
async function kill(name: string) {
  const p = procs[name];
  if (!p || p.exitCode !== null) return;
  const gone = new Promise((r) => p.once("exit", r));
  p.kill("SIGKILL");
  await gone;
}

// ---------- The journey ----------

const CP = "EVGO-AC22-01";
let siteId = "";
let password = "";
let charger!: VirtualCharger;

const plugInApp = async () => (await must(req("GET", `/chargers/${CP}`, {}))).connectors[0].status as string;
const inConsole = async () => (await must(admin("GET", `/admin/stations/${siteId}`))).chargers[0];
const appShows = (s: string) => until(`the app to show the plug ${s}`, async () => (await plugInApp()) === s);
const lastCommand = (action: string) => charger.commands.filter((c) => c.action === action).pop();
/** Cable out, plug free, ready for the next test. */
async function reset() {
  charger.rejectStarts = false;
  if (charger.plugs[0].faulted) charger.clearFault();
  charger.unplug();
  await appShows("Available");
}
/** Plugged in, started from the app, charger reports Charging. */
async function charging(c: Awaited<ReturnType<typeof customer>>) {
  charger.plugIn();
  await appShows("Preparing");
  const s = await must(c.start());
  await appShows("Charging");
  return s;
}
const billed = (c: Awaited<ReturnType<typeof customer>>, id: string) =>
  until("the bill", async () => {
    const s = (await c.recent()).find((x) => x.id === id);
    return s?.status === "STOPPED" && s.orderId ? s : null;
  });

const tests: [string, () => Promise<string | void>][] = [
  ["Console: operator adds the 22 kW AC Type 2 charger and gets its login", async () => {
    const st = await must(admin("POST", "/admin/stations", { name: "OCPP test bay", city: "Guntur", lat: 16.3, lng: 80.43, orgId: "org-evgo" }));
    siteId = st.id;
    const r = await must(admin("POST", `/admin/stations/${siteId}/chargers`, { chargePointId: CP, connectors: [{ type: "TYPE2", powerKw: 22, pricePerKwhInr: PRICE / 100, segments: ["4W"] }] }));
    password = r.connection.password;
    equal(r.connection.url, `${WS}/${CP}`, "address for the charger");
    equal(await plugInApp(), "Unavailable", "plug before the charger connects");
  }],
  ["Security: wrong password and no password are both refused", async () => {
    for (const pw of ["wrong", undefined]) {
      const c = new VirtualCharger({ url: `${WS}/${CP}`, password: pw });
      equal(await c.connect(), false, "connection");
      equal(c.refusedWith, 401, "answer");
    }
  }],
  ["Charger connects: BootNotification, status, online in the console, free in the app", async () => {
    charger = new VirtualCharger({ url: `${WS}/${CP}`, password, connectors: 1, powerKw: 22, vendor: "EVGO", model: "AC-22", heartbeatSec: 1, reconnectMs: 200, plugInTimeoutMs: START_WAIT_MS });
    equal(await charger.connect(), true, "connection");
    await appShows("Available");
    const c = await inConsole();
    equal([c.online, c.vendor, c.model], [true, "EVGO", "AC-22"], "console");
  }],
  ["Heartbeat keeps the charger's last-heard time fresh", async () => {
    const before = (await inConsole()).lastSeenAt;
    await until("a heartbeat", async () => (await inConsole()).lastSeenAt > before);
  }],
  ["Start needs ₹100 in the wallet, and the charger is not touched without it", async () => {
    const r = await (await customer()).start();
    equal([r.status, r.body.shortfallPaise], [402, 10_000], "answer");
    equal(lastCommand("RemoteStartTransaction"), undefined, "command to the charger");
  }],
  ["Wallet journey: plug in, start, live meter, stop in the app, exact bill", async () => {
    const c = await customer(100_000);
    const s = await charging(c);
    const cmd = lastCommand("RemoteStartTransaction")!;
    if (String(cmd.payload.idTag).length > 20) throw new Error("idTag is over the 20 character OCPP limit");
    charger.deliver(1500);
    charger.deliver(2345);
    const live = await until("the meter in the app", async () => { const a = await c.active(); return a?.energyKwh === 3.845 ? a : null; });
    equal([live.powerKw, live.costPaise], [22, cost(3845)], "live power and cost");
    charger.plugs[0].meterWh += 155; // energy since the last reading: only the final StopTransaction carries it
    const done = await must(c.stop(s.id));
    equal(lastCommand("RemoteStopTransaction")?.payload.transactionId > 0, true, "RemoteStopTransaction");
    equal([done.status, done.energyKwh, done.costPaise, done.stopReason], ["STOPPED", 4, cost(4000), "StoppedInApp"], "bill");
    equal(await c.balance(), 100_000 - cost(4000), "wallet after");
    await appShows("Finishing");
    await reset();
    return `4.000 kWh at ₹18 = ₹${cost(4000) / 100}`;
  }],
  ["Start first, plug in after: charging begins when the cable goes in", async () => {
    const c = await customer(50_000);
    const starting = c.start();
    await until("the start command", () => charger.plugs[0].waiting);
    await sleep(500);
    charger.plugIn();
    const s = await must(starting);
    charger.deliver(1000);
    const done = await must(c.stop(s.id));
    equal(done.costPaise, cost(1000), "bill");
    await reset();
  }],
  ["UPI journey: hold ₹500, charge, take only what was used", async () => {
    const c = await customer();
    charger.plugIn();
    await appShows("Preparing");
    const b = await must(c.call("POST", "/charging/upi-blocks", { chargePointId: CP, connectorId: 1, amountPaise: 50_000 }));
    await must(c.call("POST", `/charging/upi-blocks/${b.id}/mock-approve`));
    const { session } = await must(c.call("POST", `/charging/upi-blocks/${b.id}/start`));
    charger.deliver(5000);
    const done = await must(c.stop(session.id));
    equal([done.costPaise, done.payment.status, done.payment.capturedPaise, done.payment.releasedPaise], [9000, "CAPTURED", 9000, 41_000], "UPI bill");
    await reset();
    return "₹90 taken, ₹410 released";
  }],
  ["UPI: nobody plugs in, so the whole hold is released", async () => {
    const c = await customer();
    const b = await must(c.call("POST", "/charging/upi-blocks", { chargePointId: CP, connectorId: 1, amountPaise: 50_000 }));
    await must(c.call("POST", `/charging/upi-blocks/${b.id}/mock-approve`));
    const starting = c.call("POST", `/charging/upi-blocks/${b.id}/start`);
    await until("the start command", () => charger.plugs[0].waiting);
    const poll = await must(c.call("POST", `/charging/upi-blocks/${b.id}/start`));
    equal([poll.block.status, poll.session], ["IN_USE", null], "asking again while waiting");
    const r = await starting;
    equal(r.status, 409, "answer");
    if (!/Plug the cable/.test(r.body.message)) throw new Error(`message: ${r.body.message}`);
    equal((await must(c.call("DELETE", `/charging/upi-blocks/${b.id}`))).status, "RELEASED", "hold");
    await appShows("Available");
  }],
  ["Two customers, one plug: the second is told it is busy", async () => {
    const [a, b] = [await customer(50_000), await customer(50_000)];
    charger.plugIn();
    await appShows("Preparing");
    const both = await Promise.all([a.start(), b.start()]);
    equal(both.map((r) => r.status).sort(), [201, 409], "answers to two starts at once");
    const winner = both[0].status === 201 ? a : b;
    await appShows("Charging");
    const third = await (await customer(50_000)).start();
    equal([third.status, third.body.message], [409, "This connector is busy"], "a start while charging");
    await must(winner.stop(both.find((r) => r.status === 201)!.body.id));
    await reset();
  }],
  ["Driver pulls the cable: session ends and is billed with the app closed", async () => {
    const c = await customer(50_000);
    const s = await charging(c);
    charger.deliver(2000);
    charger.unplug();
    const done = await billed(c, s.id);
    equal([done.energyKwh, done.costPaise, done.stopReason], [2, cost(2000), "EVDisconnected"], "bill");
    equal(await c.balance(), 50_000 - cost(2000), "wallet");
    await reset();
  }],
  ["Wallet runs out: charger is stopped with the app closed", async () => {
    const c = await customer(10_000);
    const s = await charging(c);
    charger.deliver(6000); // ₹108 of energy on a ₹100 wallet
    await until("the charger to be told to stop", () => !charger.plugs[0].session);
    const done = await billed(c, s.id);
    equal([done.costPaise, done.stopReason, await c.balance()], [10_000, "WalletLimit", 0], "bill, reason and balance");
    await reset();
  }],
  ["Emergency stop: session billed, app shows the plug out of service and refuses starts", async () => {
    const c = await customer(50_000);
    const s = await charging(c);
    charger.deliver(1200);
    charger.emergencyStop();
    const done = await billed(c, s.id);
    equal([done.costPaise, done.stopReason], [cost(1200), "EmergencyStop"], "bill");
    await appShows("Faulted");
    equal((await c.start()).body.message, "This connector is out of service", "start on a faulted plug");
    await reset();
  }],
  ["Charger refuses to start: clear message, nothing charged", async () => {
    const c = await customer(50_000);
    charger.plugIn();
    await appShows("Preparing");
    charger.rejectStarts = true;
    const r = await c.start();
    equal([r.status, /refused to start/.test(r.body.message), await c.balance()], [409, true, 50_000], "answer and balance");
    charger.rejectStarts = false;
    const s = await must(c.start()); // and it can be tried again at once
    await must(c.stop(s.id));
    await reset();
  }],
  ["Unknown RFID card gets no free power", async () => {
    charger.plugIn();
    equal(await charger.tapCard("04A1B2C3"), "Invalid", "Authorize");
    const r = await charger.raw("StartTransaction", { connectorId: 1, idTag: "04A1B2C3", meterStart: 0, timestamp: new Date().toISOString() });
    equal(r.idTagInfo.status, "Invalid", "StartTransaction");
    await reset();
  }],
  ["Network drops while charging: charging carries on and the bill is complete", async () => {
    const c = await customer(100_000);
    const s = await charging(c);
    charger.deliver(1000);
    await until("the first reading", async () => (await c.active())?.energyKwh === 1);
    charger.cutNetwork();
    await until("offline in the console", async () => !(await inConsole()).online);
    equal((await c.active()).status, "ACTIVE", "session while offline");
    equal((await c.stop(s.id)).status, 503, "stop while offline");
    charger.deliver(2000);
    charger.unplug(); // stopped at the charger, still offline
    await charger.restoreNetwork();
    const done = await billed(c, s.id);
    equal([done.energyKwh, done.costPaise], [3, cost(3000)], "bill");
    await reset();
  }],
  ["Network drops while idle: the plug comes back to Available by itself", async () => {
    charger.cutNetwork();
    await appShows("Unavailable");
    await charger.restoreNetwork();
    await appShows("Available");
  }],
  ["OCPP server restarts mid-charge: session continues, bill is right", async () => {
    const c = await customer(100_000);
    const s = await charging(c);
    charger.deliver(1000);
    await kill("gateway");
    await sleep(300);
    await startGateway();
    await until("the charger to reconnect", () => charger.online);
    charger.deliver(1500);
    await until("the meter after the restart", async () => (await c.active())?.energyKwh === 2.5);
    const done = await must(c.stop(s.id));
    equal(done.costPaise, cost(2500), "bill");
    await reset();
  }],
  ["API restarts mid-charge and misses the stop: billed once it is back", async () => {
    const c = await customer(100_000);
    const s = await charging(c);
    charger.deliver(1000);
    await until("the first reading", async () => (await c.active())?.energyKwh === 1);
    await kill("api");
    charger.deliver(700);
    charger.unplug();
    await sleep(500);
    await startApi();
    const done = await billed(c, s.id);
    equal(done.costPaise, cost(1700), "bill");
    await until("the charger online again", async () => (await inConsole()).online);
    await reset();
  }],
  ["Repeated messages are harmless: same transaction id, billed once", async () => {
    const c = await customer(100_000);
    const s = await charging(c);
    const own = charger.plugs[0].session!;
    const again = await charger.raw("StartTransaction", { connectorId: 1, idTag: own.idTag, meterStart: own.meterStart, timestamp: own.startedAt });
    equal(again.transactionId, own.transactionId, "transaction id");
    charger.deliver(1000);
    await must(c.stop(s.id));
    await charger.raw("StopTransaction", { transactionId: own.transactionId, meterStop: own.meterStart + 9000, timestamp: new Date().toISOString() });
    equal(await c.balance(), 100_000 - cost(1000), "wallet after a repeated StopTransaction");
    await reset();
  }],
  ["Console: remote start, stop, unlock and restart reach the charger", async () => {
    const act = (action: string) => must(admin("POST", `/admin/chargers/${CP}/actions`, { action, connectorId: 1 }));
    charger.plugIn();
    await appShows("Preparing");
    equal((await act("start")).status, "Accepted", "start");
    await appShows("Charging");
    equal((await act("stop")).status, "Accepted", "stop");
    await appShows("Finishing");
    equal((await act("unlock")).status, "Unlocked", "unlock");
    await reset();
    equal((await act("reset")).status, "Accepted", "restart");
    await until("the restart", () => !charger.online);
    await until("the charger back online", () => charger.online);
    await appShows("Available");
  }],
  ["Console stops a customer's session: the customer is billed for what they used", async () => {
    const c = await customer(50_000);
    const s = await charging(c);
    charger.deliver(800);
    await must(admin("POST", `/admin/chargers/${CP}/actions`, { action: "stop", connectorId: 1 }));
    equal((await billed(c, s.id)).costPaise, cost(800), "bill");
    await reset();
  }],
];

let failed = 0;
try {
  const prisma = (args: string[]) => execFileSync("pnpm", ["exec", ...args], { cwd: apiDir, env, stdio: ["ignore", out, out] });
  prisma(["prisma", "migrate", "deploy"]);
  prisma(["tsx", "prisma/seed.ts"]);
  await startApi();
  await startGateway();
  for (const [name, run] of tests) {
    const t0 = Date.now();
    try {
      const note = await run();
      console.log(`PASS  ${name}${note ? ` (${note})` : ""}  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    } catch (e) {
      failed++;
      console.log(`FAIL  ${name}\n      ${(e as Error).message}`);
      if (!(charger as VirtualCharger | undefined)) break; // nothing works without a connected charger
      await reset().catch(() => undefined);
    }
  }
  console.log(`\n${tests.length - failed} of ${tests.length} passed. Every OCPP message: ${logFile}`);
} finally {
  (charger as VirtualCharger | undefined)?.close();
  await kill("gateway");
  await kill("api");
}
process.exit(failed ? 1 : 0);
