import { Body, CanActivate, Controller, ExecutionContext, HttpCode, Injectable, Post, UnauthorizedException, UseGuards } from "@nestjs/common";
import { timingSafeEqual } from "node:crypto";
import { config } from "../config";
import { MeterSample, OcppTransactionsService, StartReport } from "../stations/ocpp-transactions.service";
import { GatewayEvent, StationsService } from "../stations/stations.service";
import { ChargingService } from "./charging.service";

/** Only the OCPP gateway may report charger events and check charger logins. */
@Injectable()
export class GatewayKeyGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const a = Buffer.from(String(ctx.switchToHttp().getRequest().headers["x-gateway-key"] ?? ""));
    const b = Buffer.from(config.gatewayApiKey);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException("Gateway key required");
    return true;
  }
}

type SessionEvent = GatewayEvent & {
  transactionId?: number;
  connectorId?: number;
  values?: MeterSample[];
  meterStopWh?: number;
  reason?: string;
  at?: string;
};

/** What the OCPP gateway asks and tells the API on behalf of chargers. */
@Controller("internal/ocpp")
@UseGuards(GatewayKeyGuard)
export class OcppInternalController {
  constructor(
    private readonly stations: StationsService,
    private readonly transactions: OcppTransactionsService,
    private readonly charging: ChargingService,
  ) {}

  /** The password a charger connects with. */
  @Post("auth")
  @HttpCode(200)
  async auth(@Body() body: { chargePointId: string; password: string }) {
    return { accepted: await this.stations.verifyChargerLogin(String(body?.chargePointId ?? ""), String(body?.password ?? "")) };
  }

  @Post("authorize")
  @HttpCode(200)
  async authorize(@Body() body: { chargePointId: string; idTag: string }) {
    return { status: await this.transactions.authorize(String(body?.chargePointId ?? ""), String(body?.idTag ?? "")) };
  }

  @Post("transactions")
  @HttpCode(200)
  async startTransaction(@Body() body: StartReport) {
    const { transactionId, status, chargerId, replaced } = await this.transactions.start(body);
    for (const id of replaced) await this.charging.settleStoppedAtCharger(chargerId!, id);
    return { transactionId, status };
  }

  @Post("events")
  @HttpCode(200)
  async event(@Body() body: SessionEvent) {
    const result = await this.stations.applyEvent(body);
    if (body.type === "session.meter") {
      const t = await this.transactions.meter(body.chargePointId, body);
      // Not awaited: the charger sends its next message only after this one is answered, and a stop needs that.
      if (t) void this.charging.stopAtLimit(t.chargerId, t.id);
    } else if (body.type === "session.stopped") {
      const t = await this.transactions.stop(body.chargePointId, { transactionId: Number(body.transactionId), meterStopWh: Number(body.meterStopWh), reason: body.reason, at: body.at });
      if (t) await this.charging.settleStoppedAtCharger(t.chargerId, t.id);
    }
    return result;
  }
}
