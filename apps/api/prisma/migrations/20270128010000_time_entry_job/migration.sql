-- The job of a time entry, as a link beside the typed code (P6-S8). Empty on every row here; the data step
-- "time-jobs" fills it where the code is exactly one job's code. No other column changes.
ALTER TABLE "TimeEntry" ADD COLUMN "workOrderId" TEXT;

CREATE INDEX "TimeEntry_workOrderId_idx" ON "TimeEntry"("workOrderId");

ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;
