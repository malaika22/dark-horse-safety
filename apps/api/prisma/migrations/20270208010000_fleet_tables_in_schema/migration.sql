-- The fleet side tables are in schema.prisma now, and the server no longer makes them (P3-S1).
-- Where the server made one first, its "updatedAt" can have another type. Nothing happens where it is right already.
ALTER TABLE "FleetCalibrationExtra" ALTER COLUMN "updatedAt" TYPE TIMESTAMP(3), ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "FleetCustomerOwnedExtra" ALTER COLUMN "updatedAt" TYPE TIMESTAMP(3), ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "FleetRepairDetail" ALTER COLUMN "updatedAt" TYPE TIMESTAMP(3), ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;

-- A reconciliation without a card got a made-up card number.
ALTER TABLE "CardReconciliation" ALTER COLUMN "cardLabel" DROP DEFAULT;
