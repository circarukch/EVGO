import { Injectable } from "@nestjs/common";
import { OcppTransaction, Prisma } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { PrismaService } from "../prisma/prisma.service";

export interface StartReport {
  chargePointId: string;
  connectorId: number;
  idTag: string;
  meterStartWh: number;
  at?: string;
}

export interface MeterSample {
  measurand: string;
  value: number;
  unit?: string;
  phase?: string;
  location?: string;
  at?: string;
}

/** The plug is already charging, or someone else is starting on it. */
export class PlugBusyError extends Error {}

/** Statuses in which a plug can take a new session. "Preparing" is a cable already plugged in, waiting for the start. */
export const STARTABLE = ["Available", "Preparing"];

const instant = (s?: string) => {
  const d = new Date(s ?? NaN);
  return Number.isNaN(d.getTime()) ? new Date() : d;
};

/** What chargers report about charging, and who may start. The database is the record, not the gateway's memory. */
@Injectable()
export class OcppTransactionsService {
  constructor(private readonly db: PrismaService) {}

  /** Reserve a plug and make the one-time idTag that lets the charger start on it. */
  async issueStart(req: { chargePointId: string; connectorId: number; userId: string | null; validMs: number; prefix: "APP" | "OPS" }): Promise<string> {
    const idTag = `${req.prefix}-${randomBytes(8).toString("hex").toUpperCase()}`; // 20 characters, the OCPP 1.6 limit
    await this.db.$transaction(async (tx) => {
      // One start at a time per charger and per customer.
      const [charger] = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Charger" WHERE "chargePointId" = ${req.chargePointId} FOR UPDATE`;
      if (!charger) throw new Error("Unknown charger");
      if (req.userId) await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${req.userId} FOR UPDATE`;
      const now = new Date();
      const plug = { chargerId: charger.id, connectorOcppId: req.connectorId };
      const pending = await tx.chargeStart.findFirst({
        where: { usedAt: null, cancelledAt: null, expiresAt: { gt: now }, OR: [plug, ...(req.userId ? [{ userId: req.userId }] : [])] },
      });
      const connector = await tx.connector.findUnique({ where: { chargerId_ocppId: { chargerId: charger.id, ocppId: req.connectorId } } });
      if (pending || !connector || !STARTABLE.includes(connector.status)) throw new PlugBusyError();
      // "Preparing" can also be the moment just after a start, before the charger reports "Charging".
      const open = await tx.ocppTransaction.findFirst({ where: { ...plug, stoppedAt: null } });
      if (open && connector.status !== "Available") throw new PlugBusyError();
      await tx.chargeStart.create({ data: { idTag, ...plug, userId: req.userId, expiresAt: new Date(now.getTime() + req.validMs) } });
    });
    return idTag;
  }

  /** Withdraw a start. False when the charger has already used it. */
  async cancelStart(idTag: string): Promise<boolean> {
    const r = await this.db.chargeStart.updateMany({ where: { idTag, usedAt: null, cancelledAt: null }, data: { cancelledAt: new Date() } });
    return r.count === 1;
  }

  /** Charger asks whether a tag may charge. Cards (RFID) are refused: there is no way to bill them yet. */
  async authorize(chargePointId: string, idTag: string): Promise<"Accepted" | "Invalid"> {
    const s = await this.db.chargeStart.findFirst({ where: { idTag, cancelledAt: null, charger: { chargePointId } } });
    if (!s) return "Invalid";
    if (!s.usedAt) return s.expiresAt > new Date() ? "Accepted" : "Invalid";
    // Some chargers ask again before stopping.
    return (await this.db.ocppTransaction.findFirst({ where: { idTag, stoppedAt: null } })) ? "Accepted" : "Invalid";
  }

  /**
   * StartTransaction from a charger. `replaced` lists older transactions on the plug that never got a
   * StopTransaction; they are closed at their last meter reading and still need billing.
   */
  async start(r: StartReport): Promise<{ transactionId: number; status: "Accepted" | "Invalid"; chargerId?: string; replaced: number[] }> {
    const refused = { transactionId: 0, status: "Invalid" as const, replaced: [] };
    const charger = await this.db.charger.findUnique({ where: { chargePointId: r.chargePointId } });
    if (!charger || !Number.isInteger(r.meterStartWh)) return refused;
    const key = { chargerId: charger.id, connectorOcppId: r.connectorId, idTag: r.idTag, meterStartWh: r.meterStartWh, startedAt: instant(r.at) };
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Charger" WHERE "id" = ${charger.id} FOR UPDATE`;
      const again = await tx.ocppTransaction.findUnique({ where: { chargerId_connectorOcppId_idTag_meterStartWh_startedAt: key } });
      if (again) return { transactionId: again.id, status: "Accepted" as const, chargerId: charger.id, replaced: [] };
      const used = await tx.chargeStart.updateMany({
        where: { idTag: r.idTag, chargerId: charger.id, connectorOcppId: r.connectorId, usedAt: null, cancelledAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (used.count !== 1) return refused;
      const stale = await tx.ocppTransaction.findMany({ where: { chargerId: charger.id, connectorOcppId: r.connectorId, stoppedAt: null } });
      for (const t of stale) {
        await tx.ocppTransaction.update({ where: { id: t.id }, data: { stoppedAt: new Date(), stopReason: "Other", meterStopWh: t.lastMeterWh, powerW: 0 } });
      }
      const row = await tx.ocppTransaction.create({ data: { ...key, lastMeterWh: r.meterStartWh } });
      return { transactionId: row.id, status: "Accepted" as const, chargerId: charger.id, replaced: stale.map((t) => t.id) };
    });
  }

  /** MeterValues from a charger. Returns the running transaction it belongs to, if any. */
  async meter(chargePointId: string, e: { transactionId?: number; connectorId?: number; values?: MeterSample[] }): Promise<OcppTransaction | null> {
    const t = await this.db.ocppTransaction.findFirst({
      where: {
        charger: { chargePointId },
        stoppedAt: null,
        ...(e.transactionId ? { id: e.transactionId } : { connectorOcppId: e.connectorId ?? -1 }),
      },
      orderBy: { id: "desc" },
    });
    if (!t) return null;
    // Totals at the plug only: per-phase, inlet and signed readings are not what the customer pays for.
    const totals = (e.values ?? []).filter((v) => Number.isFinite(v.value) && !v.phase && (!v.location || v.location === "Outlet"));
    const last = (measurand: string) => totals.filter((v) => v.measurand === measurand).pop();
    const energy = last("Energy.Active.Import.Register");
    const power = last("Power.Active.Import");
    if (!energy && !power) return t;

    const data: Prisma.OcppTransactionUpdateInput = {};
    if (energy) {
      const wh = Math.round(energy.unit === "kWh" ? energy.value * 1000 : energy.value);
      const at = instant(energy.at);
      if (wh >= t.lastMeterWh) {
        data.lastMeterWh = wh;
        data.lastMeterAt = at;
        // Many AC chargers send no power reading: work it out from the energy since the last one.
        const ms = at.getTime() - (t.lastMeterAt ?? t.startedAt).getTime();
        if (!power && ms > 0) data.powerW = Math.min(1_000_000, Math.round(((wh - t.lastMeterWh) * 3_600_000) / ms));
      }
    }
    if (power) data.powerW = Math.max(0, Math.round(power.unit === "kW" ? power.value * 1000 : power.value));
    return this.db.ocppTransaction.update({ where: { id: t.id }, data });
  }

  /** StopTransaction from a charger. Repeats are harmless. Returns the transaction, or null if it is not ours. */
  async stop(chargePointId: string, e: { transactionId: number; meterStopWh: number; reason?: string; at?: string }): Promise<OcppTransaction | null> {
    const t = await this.db.ocppTransaction.findFirst({ where: { id: e.transactionId, charger: { chargePointId } } });
    if (!t) return null;
    await this.db.ocppTransaction.updateMany({
      where: { id: t.id, stoppedAt: null },
      // "Local" is what OCPP says to assume when a charger gives no reason.
      data: { stoppedAt: instant(e.at), stopReason: e.reason ?? "Local", meterStopWh: Math.max(t.meterStartWh, e.meterStopWh), powerW: 0 },
    });
    return this.db.ocppTransaction.findUnique({ where: { id: t.id } });
  }

  byId(id: number) {
    return this.db.ocppTransaction.findUnique({ where: { id } });
  }

  byIdTag(idTag: string) {
    return this.db.ocppTransaction.findFirst({ where: { idTag } });
  }

  openOnPlug(chargerId: string, connectorOcppId: number) {
    return this.db.ocppTransaction.findFirst({ where: { chargerId, connectorOcppId, stoppedAt: null }, orderBy: { id: "desc" } });
  }
}
