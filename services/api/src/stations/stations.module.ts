import { Module } from "@nestjs/common";
import { GatewayClient } from "./gateway-client";
import { OcppTransactionsService } from "./ocpp-transactions.service";
import { StationsAdminController } from "./stations.controller";
import { StationsService } from "./stations.service";

@Module({
  controllers: [StationsAdminController],
  providers: [StationsService, GatewayClient, OcppTransactionsService],
  exports: [StationsService, GatewayClient, OcppTransactionsService],
})
export class StationsModule {}
