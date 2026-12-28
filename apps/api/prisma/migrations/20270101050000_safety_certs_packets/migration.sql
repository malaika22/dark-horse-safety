-- Certifications: the client's cert_type on imported training records (filled by the v8 step safety-certs-packets.cjs).
ALTER TABLE "TrainingRecord" ADD COLUMN IF NOT EXISTS "certType" TEXT;

-- Compliance packets: who generated / marked a packet sent, and what the generate found.
ALTER TABLE "CompliancePacket" ADD COLUMN IF NOT EXISTS "generatedById" TEXT;
ALTER TABLE "CompliancePacket" ADD COLUMN IF NOT EXISTS "generatedBy" TEXT;
ALTER TABLE "CompliancePacket" ADD COLUMN IF NOT EXISTS "sentById" TEXT;
ALTER TABLE "CompliancePacket" ADD COLUMN IF NOT EXISTS "sentBy" TEXT;
ALTER TABLE "CompliancePacket" ADD COLUMN IF NOT EXISTS "contents" JSONB;
