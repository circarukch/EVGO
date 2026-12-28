import { Module } from "@nestjs/common";
import { config } from "../config";
import { WalletModule } from "../wallet/wallet.module";
import { GatewayClient } from "../stations/gateway-client";
import { OcppTransactionsService } from "../stations/ocpp-transactions.service";
import { StationsModule } from "../stations/stations.module";
import { CHARGER_CONTROL, SimulatedChargerControl } from "./charger-control";
import { ChargingController, UpiBlockController } from "./charging.controller";
import { ChargingService } from "./charging.service";
import { GatewayChargerControl } from "./gateway-charger-control";
import { GatewayKeyGuard, OcppInternalController } from "./ocpp-internal.controller";

@Module({
  imports: [WalletModule, StationsModule],
  controllers: [ChargingController, UpiBlockController, OcppInternalController],
  providers: [
    ChargingService,
    GatewayKeyGuard,
    {
      provide: CHARGER_CONTROL,
      inject: [GatewayClient, OcppTransactionsService],
      useFactory: (gateway: GatewayClient, transactions: OcppTransactionsService) =>
        config.chargerControl === "simulated" ? new SimulatedChargerControl(config.chargingSimSpeedup) : new GatewayChargerControl(gateway, transactions),
    },
  ],
})
export class ChargingModule {}
