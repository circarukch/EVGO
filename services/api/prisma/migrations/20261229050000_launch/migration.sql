-- Account deletion, per-sender limits on login codes, and payments that could never be collected.
ALTER TYPE "PaymentBlockStatus" ADD VALUE 'UNCOLLECTED';
ALTER TABLE "User" ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "OtpChallenge" ADD COLUMN "senderHash" TEXT;
CREATE INDEX "OtpChallenge_senderHash_createdAt_idx" ON "OtpChallenge"("senderHash", "createdAt");
CREATE INDEX "OtpChallenge_createdAt_idx" ON "OtpChallenge"("createdAt");
CREATE INDEX "PaymentBlock_status_idx" ON "PaymentBlock"("status");
