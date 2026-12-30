-- When the technician sent the explanation. Until now the app showed the row's last change instead.
ALTER TABLE "HrGpsFlag" ADD COLUMN "explainedAt" TIMESTAMP(3);

-- For the ones already there: the time the phone's own call was saved. Without it, the last change only when the office
-- has not touched the flag since; otherwise the time is not known and stays empty.
UPDATE "HrGpsFlag" f SET "explainedAt" = COALESCE(
  (SELECT max(l."createdAt") FROM "MobileRequestLog" l
   WHERE l.response->'data'->>'id' = f.id AND l.response->'data'->>'status' = 'EXPLAINED'
     AND (f."resolvedAt" IS NULL OR l."createdAt" <= f."resolvedAt")),
  CASE WHEN f.decision = 'PENDING' THEN f."updatedAt" END)
WHERE f.explanation IS NOT NULL;

-- A short number for each clock-in made in the app (TE-000001), to name it on the phone and in the office.
-- The client's own timesheet rows keep none: they are never changed.
ALTER TABLE "TimeEntry" ADD COLUMN "code" TEXT;
CREATE SEQUENCE IF NOT EXISTS "timeEntry_code_seq";
UPDATE "TimeEntry" t SET code = 'TE-' || lpad(o.n::text, GREATEST(6, length(o.n::text)), '0')
FROM (
  SELECT id, row_number() OVER (ORDER BY "createdAt", id) AS n FROM "TimeEntry"
  WHERE "importKey" IS NULL AND source <> 'IMPORTED'
) o
WHERE o.id = t.id;
SELECT setval('"timeEntry_code_seq"', (SELECT count(*) + 1 FROM "TimeEntry" WHERE code IS NOT NULL), false);
CREATE UNIQUE INDEX "TimeEntry_code_key" ON "TimeEntry"("code");
