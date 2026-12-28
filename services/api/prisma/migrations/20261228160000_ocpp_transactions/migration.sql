-- CreateTable
CREATE TABLE "ChargeStart" (
    "idTag" TEXT NOT NULL,
    "chargerId" TEXT NOT NULL,
    "connectorOcppId" INTEGER NOT NULL,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),

    CONSTRAINT "ChargeStart_pkey" PRIMARY KEY ("idTag")
);

-- CreateTable
CREATE TABLE "OcppTransaction" (
    "id" SERIAL NOT NULL,
    "chargerId" TEXT NOT NULL,
    "connectorOcppId" INTEGER NOT NULL,
    "idTag" TEXT NOT NULL,
    "meterStartWh" INTEGER NOT NULL,
    "lastMeterWh" INTEGER NOT NULL,
    "lastMeterAt" TIMESTAMP(3),
    "powerW" INTEGER NOT NULL DEFAULT 0,
    "meterStopWh" INTEGER,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "stoppedAt" TIMESTAMP(3),
    "stopReason" TEXT,

    CONSTRAINT "OcppTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChargeStart_chargerId_connectorOcppId_idx" ON "ChargeStart"("chargerId", "connectorOcppId");

-- CreateIndex
CREATE INDEX "ChargeStart_userId_idx" ON "ChargeStart"("userId");

-- CreateIndex
CREATE INDEX "OcppTransaction_idTag_idx" ON "OcppTransaction"("idTag");

-- CreateIndex
CREATE UNIQUE INDEX "OcppTransaction_chargerId_connectorOcppId_idTag_meterStartW_key" ON "OcppTransaction"("chargerId", "connectorOcppId", "idTag", "meterStartWh", "startedAt");

-- AddForeignKey
ALTER TABLE "ChargeStart" ADD CONSTRAINT "ChargeStart_chargerId_fkey" FOREIGN KEY ("chargerId") REFERENCES "Charger"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OcppTransaction" ADD CONSTRAINT "OcppTransaction_chargerId_fkey" FOREIGN KEY ("chargerId") REFERENCES "Charger"("id") ON DELETE CASCADE ON UPDATE CASCADE;

