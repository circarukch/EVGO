import { config } from "../config";
import { GatewayClient } from "../stations/gateway-client";
import { OcppTransactionsService, PlugBusyError } from "../stations/ocpp-transactions.service";
import { ChargerControl, ChargerControlError, ChargerReading } from "./charger-control";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Real chargers, through the OCPP gateway: RemoteStartTransaction, MeterValues, RemoteStopTransaction. */
export class GatewayChargerControl implements ChargerControl {
  readonly reportsPlugStatus = true;

  constructor(
    private readonly gateway: GatewayClient,
    private readonly transactions: OcppTransactionsService,
    private readonly waits = { startMs: config.chargerStartWaitMs, stopMs: config.chargerStopWaitMs, pollMs: 300 },
  ) {}

  async start(req: { chargePointId: string; connectorId: number; userId: string }) {
    let idTag: string;
    try {
      idTag = await this.transactions.issueStart({ ...req, validMs: this.waits.startMs + 5_000, prefix: "APP" });
    } catch (e) {
      throw e instanceof PlugBusyError ? new ChargerControlError("BUSY") : e;
    }
    // "Accepted" only means the charger will try. Charging has begun when it sends StartTransaction with our tag,
    // which can take a while if the driver still has to plug in.
    let accepted: boolean;
    try {
      accepted = (await this.gateway.call(req.chargePointId, "RemoteStartTransaction", { connectorId: req.connectorId, idTag })).status === "Accepted";
    } catch (e) {
      const started = await this.withdraw(idTag);
      if (started) return started;
      throw e;
    }
    if (!accepted) {
      const started = await this.withdraw(idTag);
      if (started) return started;
      throw new ChargerControlError("REJECTED");
    }
    const deadline = Date.now() + this.waits.startMs;
    while (Date.now() < deadline) {
      const t = await this.transactions.byIdTag(idTag);
      if (t) return { transactionId: t.id, meterStartWh: t.meterStartWh, idTag };
      await sleep(this.waits.pollMs);
    }
    const started = await this.withdraw(idTag);
    if (started) return started;
    throw new ChargerControlError("NOT_STARTED");
  }

  /** Cancel a start, unless the charger used it at the last moment: then it counts as started. */
  private async withdraw(idTag: string) {
    if (await this.transactions.cancelStart(idTag)) return null;
    const t = await this.transactions.byIdTag(idTag);
    return t ? { transactionId: t.id, meterStartWh: t.meterStartWh, idTag } : null;
  }

  async meter(_chargePointId: string, transactionId: number): Promise<ChargerReading> {
    const t = await this.transactions.byId(transactionId);
    if (!t) throw new Error("Unknown transaction");
    return {
      meterWh: t.meterStopWh ?? t.lastMeterWh,
      powerKw: t.powerW / 1000,
      ...(t.stoppedAt ? { stoppedReason: t.stopReason ?? "Local" } : {}),
    };
  }

  async stop(chargePointId: string, transactionId: number) {
    const stopped = async () => {
      const t = await this.transactions.byId(transactionId);
      return t?.stoppedAt ? { meterStopWh: t.meterStopWh ?? t.lastMeterWh } : null;
    };
    const already = await stopped();
    if (already) return already;
    const answer = await this.gateway.call(chargePointId, "RemoteStopTransaction", { transactionId });
    // The final reading is in the charger's StopTransaction, never guessed from the last MeterValues.
    const deadline = Date.now() + (answer.status === "Accepted" ? this.waits.stopMs : 2_000);
    do {
      const done = await stopped();
      if (done) return done;
      await sleep(this.waits.pollMs);
    } while (Date.now() < deadline);
    throw new ChargerControlError("NOT_STOPPED");
  }
}
