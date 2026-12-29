import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PaymentBlock, Prisma } from "@prisma/client";
import { config } from "../config";
import { PrismaService } from "../prisma/prisma.service";
import { RefundsService } from "../payments/refunds.service";
import { ChargingService } from "./charging.service";

const MINUTE = 60_000;

/**
 * Finishes what a dropped connection, a silent charger or a restart left half done: every minute, and on
 * "Retry now" in the console. Each step claims its row first, so a customer acting at the same time is safe.
 */
@Injectable()
export class PaymentRecoveryService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(PaymentRecoveryService.name);
  private timer?: NodeJS.Timeout;
  private running: Promise<unknown> | null = null;

  constructor(
    private readonly db: PrismaService,
    private readonly charging: ChargingService,
    private readonly refunds: RefundsService,
  ) {}

  onModuleInit() {
    if (config.sweepEverySec > 0) this.timer = setInterval(() => void this.sweep(), config.sweepEverySec * 1000);
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.running;
  }

  /** One round at a time; a second caller waits for the round already running. */
  sweep(): Promise<unknown> {
    return (this.running ??= this.round().finally(() => (this.running = null)));
  }

  private async round() {
    await this.step("silent chargers", () => this.closeSilent());
    await this.step("unrecorded charges", () => this.stopUnrecorded());
    await this.step("unbilled sessions", () => this.billStopped());
    await this.step("abandoned UPI holds", () => this.releaseAbandoned());
    await this.step("failed UPI payments", () => this.retryFailed());
    await this.step("refunds", () => this.refunds.retryPending());
    await this.step("old login codes", () => this.db.otpChallenge.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 7 * 24 * 60 * MINUTE) } } }));
  }

  /** One failing step must not hold up the others. */
  private async step(what: string, fn: () => Promise<unknown>) {
    try {
      await fn();
    } catch (e) {
      this.log.error(`checking ${what} failed: ${(e as Error).message}`);
    }
  }

  private async each<T extends { id: string }>(what: string, rows: T[], fn: (row: T) => Promise<unknown>) {
    for (const row of rows) await this.step(`${what} ${row.id}`, () => fn(row));
  }

  private async closeSilent() {
    // Pretend chargers never report in, so silence means nothing there.
    if (config.chargerControl !== "gateway") return;
    const since = new Date(Date.now() - config.offlineCloseMinutes * MINUTE);
    const rows = await this.db.chargingSession.findMany({
      where: { status: "ACTIVE", userId: { not: null }, startedAt: { lt: since }, charger: { OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: since } }] } },
      select: { id: true },
      take: 50,
    });
    await this.each("session", rows, (s) => this.charging.closeOffline(s.id));
  }

  private async stopUnrecorded() {
    if (config.chargerControl !== "gateway") return;
    const rows = await this.db.$queryRaw<{ id: number; chargePointId: string }[]>`
      SELECT t."id", c."chargePointId" FROM "OcppTransaction" t
      JOIN "Charger" c ON c."id" = t."chargerId"
      JOIN "ChargeStart" b ON b."idTag" = t."idTag" AND b."userId" IS NOT NULL
      LEFT JOIN "ChargingSession" s ON s."chargerId" = t."chargerId" AND s."ocppTransactionId" = t."id"
      WHERE t."stoppedAt" IS NULL AND s."id" IS NULL AND b."usedAt" < ${new Date(Date.now() - 5 * MINUTE)} AND c."online"
      LIMIT 20`;
    for (const t of rows) await this.step(`transaction ${t.id}`, () => this.charging.stopUnrecorded(t.chargePointId, t.id));
  }

  private async billStopped() {
    const rows = await this.db.chargingSession.findMany({
      where: { status: "STOPPED", costPaise: null, userId: { not: null }, stoppedAt: { lt: new Date(Date.now() - 3 * MINUTE) } },
      select: { id: true },
      take: 50,
    });
    await this.each("session", rows, (s) => this.charging.finishBilling(s.id));
  }

  /** Approved in the UPI app but the charge never began, for example because the phone was closed: give the money back now. */
  private async releaseAbandoned() {
    const over = new Date(Date.now() - MINUTE);
    // A customer who cancelled may still have approved a moment later, so holds that ended here are checked once more.
    const waiting = await this.db.paymentBlock.findMany({
      where: {
        approveBy: { lt: over },
        gatewayRef: { not: null },
        OR: [{ status: { in: ["PENDING", "AUTHORIZED"] } }, { status: "EXPIRED", expiresAt: { gt: new Date() } }],
      },
      orderBy: { createdAt: "asc" },
      take: 500,
    });
    const unchecked = waiting.filter((b) => (b.meta as Prisma.JsonObject | null)?.checkedAfterExpiry !== true);
    await this.each("hold", unchecked.slice(0, 50), (b) => this.endHold(b));
    // The server stopped between taking the hold and recording the session.
    const orphans = await this.db.paymentBlock.findMany({ where: { status: "IN_USE", chargingSession: null, updatedAt: { lt: new Date(Date.now() - 5 * MINUTE) } }, take: 50 });
    await this.each("hold", orphans, async (b) => {
      if (await this.claim(b)) await this.charging.releaseBlock(b);
    });
  }

  private async endHold(b: PaymentBlock) {
    const at = await this.charging.blockAtGateway(b);
    if (at === "AUTHORIZED") {
      if (await this.claim(b)) await this.charging.releaseBlock(b);
      return;
    }
    await this.db.paymentBlock.updateMany({
      where: { id: b.id, status: b.status },
      data: { status: at === "FAILED" || at === "RELEASED" ? at : "EXPIRED", meta: { ...(b.meta as Prisma.JsonObject), checkedAfterExpiry: true } },
    });
  }

  /** Take the hold for release; false when a customer's start got there first. */
  private async claim(b: PaymentBlock) {
    return (await this.db.paymentBlock.updateMany({ where: { id: b.id, status: b.status }, data: { status: "CAPTURE_FAILED" } })).count === 1;
  }

  private async retryFailed() {
    const rows = await this.db.paymentBlock.findMany({ where: { status: "CAPTURE_FAILED" }, orderBy: { updatedAt: "asc" }, select: { id: true }, take: 50 });
    await this.each("hold", rows, (b) => this.charging.retryCapture(b.id));
  }

  /** For the console: what customers owe that has not been collected, and refunds still on their way. */
  async problems() {
    const blocks = await this.db.paymentBlock.findMany({
      where: { status: { in: ["CAPTURE_FAILED", "UNCOLLECTED"] } },
      include: { chargingSession: { include: { charger: true } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return {
      charging: blocks.map((b) => ({
        id: b.id,
        status: b.status,
        owedPaise: b.chargingSession?.costPaise ?? 0,
        heldPaise: b.amountPaise,
        holdEndsAt: b.expiresAt,
        createdAt: b.createdAt,
        chargePointId: b.chargingSession?.charger.chargePointId ?? null,
        gatewayRef: b.gatewayRef,
      })),
      refunds: [...(await this.refunds.list("PENDING")), ...(await this.refunds.list("FAILED"))],
    };
  }
}
