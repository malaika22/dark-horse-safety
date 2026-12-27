-- HR ops screens: keep the client's time-off form fields and the app's decision apart from the import marker;
-- keep the technician's closeout notes apart from the reviewer's note. Additive only.
ALTER TABLE "TimeOffRequest"
  ADD COLUMN IF NOT EXISTS "submissionNumber" TEXT,
  ADD COLUMN IF NOT EXISTS "returnDate" DATE,
  ADD COLUMN IF NOT EXISTS "partDayDetail" TEXT,
  ADD COLUMN IF NOT EXISTS "formType" TEXT,
  ADD COLUMN IF NOT EXISTS "formStatus" TEXT,
  ADD COLUMN IF NOT EXISTS "formFlags" JSONB,
  ADD COLUMN IF NOT EXISTS "decisionNote" TEXT,
  ADD COLUMN IF NOT EXISTS "decidedById" TEXT,
  ADD COLUMN IF NOT EXISTS "decidedAt" TIMESTAMP(3);

-- App-created requests kept the approve/deny note in adminNote; move it (import markers stay).
UPDATE "TimeOffRequest" SET "decisionNote" = "adminNote", "adminNote" = NULL
WHERE "adminNote" IS NOT NULL AND "adminNote" <> 'HANDOFF' AND "adminNote" NOT LIKE 'HANDOFF-GAP|%' AND "decisionNote" IS NULL;

ALTER TABLE "CloseoutReview" ADD COLUMN IF NOT EXISTS "submissionNote" TEXT;

-- Mobile stored the technician's notes in decisionNote; a pending closeout's note is still the technician's.
UPDATE "CloseoutReview" SET "submissionNote" = "decisionNote", "decisionNote" = NULL
WHERE "status" = 'PENDING' AND "decisionNote" IS NOT NULL AND "submissionNote" IS NULL;
