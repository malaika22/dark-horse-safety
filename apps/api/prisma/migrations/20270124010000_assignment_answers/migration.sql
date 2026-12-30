-- How long a technician has to answer a posted job. Empty on jobs posted before this, which never run out by the clock.
ALTER TABLE "DispatchAssignment" ADD COLUMN "respondBy" TIMESTAMP(3);
-- Who took the job over, so the phone of the one who had it can say so.
ALTER TABLE "DispatchAssignment" ADD COLUMN "reassignedAt" TIMESTAMP(3), ADD COLUMN "replacedById" TEXT;
-- Minutes; 0: no limit.
ALTER TABLE "GlobalDefaults" ADD COLUMN "dispatchResponseMinutes" INTEGER NOT NULL DEFAULT 120;
-- The office marks a job as urgent; the phone shows it on the card.
ALTER TABLE "WorkOrder" ADD COLUMN "highPriority" BOOLEAN NOT NULL DEFAULT false;
