-- Safety: customer compliance packets

CREATE TABLE "CompliancePacket" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "customerName" TEXT NOT NULL,
    "packetType" TEXT NOT NULL,
    "periodLabel" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "itemCount" INTEGER NOT NULL DEFAULT 0,
    "format" TEXT NOT NULL DEFAULT 'PDF',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "recipientEmail" TEXT,
    "generatedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CompliancePacket_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CompliancePacket_customerId_packetType_periodLabel_key" ON "CompliancePacket"("customerId", "packetType", "periodLabel");
CREATE INDEX "CompliancePacket_status_idx" ON "CompliancePacket"("status");
CREATE INDEX "CompliancePacket_periodStart_idx" ON "CompliancePacket"("periodStart");
