-- One home for required-form rules (P4-S5): customer or all, job type or all, the form itself, before work or before
-- closeout, on or off. Additive: the old columns stay, and no client row is touched (FormRule is made in the app only).
CREATE TYPE "FormStage" AS ENUM ('BEFORE_WORK', 'BEFORE_CLOSEOUT');

ALTER TABLE "FormRule"
  ALTER COLUMN "customerId" DROP NOT NULL,
  ALTER COLUMN "formTemplate" DROP NOT NULL,
  ADD COLUMN "formId" TEXT,
  ADD COLUMN "stage" "FormStage" NOT NULL DEFAULT 'BEFORE_CLOSEOUT';

CREATE INDEX "FormRule_formId_idx" ON "FormRule"("formId");

-- RESTRICT: a form a rule needs can't be deleted from under it.
ALTER TABLE "FormRule" ADD CONSTRAINT "FormRule_formId_fkey"
  FOREIGN KEY ("formId") REFERENCES "SafetyForm"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Extra forms of one job: tied to the form too.
ALTER TABLE "WorkOrderRequiredForm" ADD COLUMN "formId" TEXT;

ALTER TABLE "WorkOrderRequiredForm" ADD CONSTRAINT "WorkOrderRequiredForm_formId_fkey"
  FOREIGN KEY ("formId") REFERENCES "SafetyForm"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Rows from before: tie the name to the form when exactly one form has that title or code. The client has no rules yet.
WITH "named" AS (
  SELECT n."name", min(f."id") AS "formId"
  FROM (SELECT upper(btrim("formTemplate")) AS "name" FROM "FormRule" UNION SELECT upper(btrim("formName")) FROM "WorkOrderRequiredForm") n
  JOIN "SafetyForm" f ON n."name" IN (upper(btrim(f."title")), upper(btrim(f."code")))
  GROUP BY n."name" HAVING count(*) = 1
), "extra" AS (
  UPDATE "WorkOrderRequiredForm" r SET "formId" = n."formId" FROM "named" n WHERE upper(btrim(r."formName")) = n."name"
)
UPDATE "FormRule" r SET "formId" = n."formId" FROM "named" n WHERE upper(btrim(r."formTemplate")) = n."name";

UPDATE "FormRule" SET "jobType" = NULL WHERE btrim("jobType") = '' OR upper(replace("jobType", '_', ' ')) IN ('ALL', 'ALL JOBS', 'ALL JOB TYPES');

UPDATE "FormRule" SET "stage" = 'BEFORE_WORK' WHERE "due" IS NOT NULL AND "due" NOT ILIKE '%closeout%';

-- A rule that was not required, or that names no form there is, asks for nothing: it is off, and the list shows it so.
UPDATE "FormRule" SET "status" = 'INACTIVE' WHERE "status" = 'ACTIVE' AND ("formId" IS NULL OR NOT "required");
