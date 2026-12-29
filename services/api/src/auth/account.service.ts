import { ConflictException, Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { walletBalance } from "../wallet/ledger";

/** Customers can delete their account in the app, as the Apple and Google stores require. */
@Injectable()
export class AccountService {
  constructor(private readonly db: PrismaService) {}

  /**
   * Wipes who the customer is. Bills and payments stay, without a name or number, because tax law needs them.
   * Refused while money or a service is still open, so nobody loses a refund or a trip by accident.
   */
  async delete(userId: string) {
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, include: { wallet: true } });
      if (user.deletedAt) return;
      if (await tx.chargingSession.findFirst({ where: { userId, status: "ACTIVE" } })) {
        throw new ConflictException("Stop charging first, then delete your account");
      }
      if (await tx.paymentBlock.findFirst({ where: { userId, status: { in: ["PENDING", "AUTHORIZED", "IN_USE", "CAPTURE_FAILED"] } } })) {
        throw new ConflictException("A payment is still being settled. Please try again tomorrow, or contact support");
      }
      if (user.wallet && (await walletBalance(tx, user.wallet.id)) > 0) {
        throw new ConflictException("Your wallet still has money in it. Use it or ask support for a refund first");
      }
      const openTrip = await tx.booking.findFirst({ where: { status: "CONFIRMED", orderItem: { order: { userId } }, trip: { departsAt: { gt: new Date() } } } });
      if (openTrip) throw new ConflictException("You have an upcoming trip. Travel or cancel it first");
      if (await tx.refund.findFirst({ where: { status: "PENDING", payment: { order: { userId } } } })) {
        throw new ConflictException("A refund is still on its way to you. Please try again once it arrives");
      }
      await tx.user.update({ where: { id: userId }, data: { phone: `deleted:${userId}`, name: null, email: null, deletedAt: new Date() } });
      await tx.passenger.deleteMany({ where: { userId } });
      await tx.vehicle.deleteMany({ where: { userId } });
      await tx.rfidToken.deleteMany({ where: { userId } });
      await tx.otpChallenge.deleteMany({ where: { phone: user.phone } });
      await tx.chargerLead.updateMany({ where: { userId }, data: { name: "Deleted customer", phone: "", notes: null, userId: null } });
      await tx.booking.updateMany({ where: { orderItem: { order: { userId } } }, data: { passengerName: "Deleted customer" } });
    });
    return { deleted: true };
  }
}
