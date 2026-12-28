-- Fleet calibration / customer-owned fixes. Additive only.
-- A calibration replaced by a newer one of the same asset keeps its row (its history), flagged here instead of listed.
ALTER TABLE "FleetCalibration" ADD COLUMN IF NOT EXISTS "supersededAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "FleetCalibration_assetCode_idx" ON "FleetCalibration"("assetCode");

-- Side tables the services used to create on every request (same DDL as before).
CREATE TABLE IF NOT EXISTS "FleetCalibrationExtra" (
  "calibrationId" TEXT PRIMARY KEY,
  extra JSONB NOT NULL,
  "updatedAt" TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS "FleetCustomerOwnedExtra" (
  "equipmentId" TEXT PRIMARY KEY,
  extra JSONB NOT NULL,
  "updatedAt" TIMESTAMP NOT NULL DEFAULT NOW()
);
