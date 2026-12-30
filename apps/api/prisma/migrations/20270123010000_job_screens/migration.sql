-- An issue reported on a job gets a number to name it by (ISS-000001), and can carry one photo.
ALTER TABLE "SupervisorMessage" ADD COLUMN "code" TEXT, ADD COLUMN "photoUrl" TEXT;
CREATE SEQUENCE IF NOT EXISTS "issue_code_seq";
UPDATE "SupervisorMessage" m SET code = 'ISS-' || lpad(o.n::text, GREATEST(6, length(o.n::text)), '0')
FROM (SELECT id, row_number() OVER (ORDER BY "createdAt", id) AS n FROM "SupervisorMessage" WHERE kind = 'JOB_HELP') o
WHERE o.id = m.id;
SELECT setval('"issue_code_seq"', (SELECT count(*) + 1 FROM "SupervisorMessage" WHERE code IS NOT NULL), false);
CREATE UNIQUE INDEX "SupervisorMessage_code_key" ON "SupervisorMessage"("code");

-- The miles driven and extra costs a technician enters for a job at the closeout. Empty: not entered.
ALTER TABLE "DispatchAssignment" ADD COLUMN "mileage" DECIMAL(8,1), ADD COLUMN "extraCosts" JSONB;
