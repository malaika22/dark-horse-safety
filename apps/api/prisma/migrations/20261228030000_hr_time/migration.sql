-- Hours keep the client's 2 decimals (widening only: existing values are unchanged).
ALTER TABLE "TimeEntry" ALTER COLUMN "hours" TYPE DECIMAL(10,2);
ALTER TABLE "TimeEntry" ALTER COLUMN "workHours" TYPE DECIMAL(10,2);
ALTER TABLE "TimeEntry" ALTER COLUMN "travelHours" TYPE DECIMAL(10,2);
ALTER TABLE "TimeEntry" ALTER COLUMN "systemSuggestedHours" TYPE DECIMAL(10,2);
ALTER TABLE "TimeEntry" ALTER COLUMN "payrollHours" TYPE DECIMAL(10,2);
ALTER TABLE "TimeEntry" ALTER COLUMN "billableHours" TYPE DECIMAL(10,2);
ALTER TABLE "TimeEntry" ALTER COLUMN "nonBillableHours" TYPE DECIMAL(10,2);

-- Handoff row key, the client's QA flags, and the duplicate marker (v8-steps/time-entries.cjs fills them).
ALTER TABLE "TimeEntry" ADD COLUMN "importKey" TEXT;
ALTER TABLE "TimeEntry" ADD COLUMN "importFlags" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "TimeEntry" ADD COLUMN "duplicateOfId" TEXT;
CREATE INDEX "TimeEntry_importKey_idx" ON "TimeEntry"("importKey");

-- The clock-in entry a GPS flag belongs to.
ALTER TABLE "HrGpsFlag" ADD COLUMN "timeEntryId" TEXT;
