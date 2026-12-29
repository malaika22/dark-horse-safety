-- The truck of each dispatch assignment (P4-S7). Additive: the column is empty and no old row is changed.
-- The truck's fleet name, not a foreign key: taking a truck off the fleet list leaves the assignments as they are.
ALTER TABLE "DispatchAssignment" ADD COLUMN "truckName" TEXT;

CREATE INDEX "DispatchAssignment_truckName_idx" ON "DispatchAssignment"("truckName");
