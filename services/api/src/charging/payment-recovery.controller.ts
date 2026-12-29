import { Controller, Get, HttpCode, Post, UseGuards } from "@nestjs/common";
import { AdminGuard } from "../admin/admin.guard";
import { PaymentRecoveryService } from "./payment-recovery.service";

/** Console, admins only: payments that need attention. */
@Controller("admin/payments")
@UseGuards(AdminGuard)
export class PaymentRecoveryController {
  constructor(private readonly recovery: PaymentRecoveryService) {}

  @Get("problems")
  problems() {
    return this.recovery.problems();
  }

  @Post("retry")
  @HttpCode(200)
  async retry() {
    await this.recovery.sweep();
    return this.recovery.problems();
  }
}
