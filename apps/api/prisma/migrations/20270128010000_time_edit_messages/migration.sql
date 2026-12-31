-- Time edit requests: the questions and answers, the note for the technician and who decided, each in its own place
-- ("adminNote" stays with the office). Hours to the minute, as on the time entries.
ALTER TABLE "TimeEditRequest"
  ADD COLUMN "messages" JSONB,
  ADD COLUMN "decisionNote" TEXT,
  ADD COLUMN "decidedByName" TEXT,
  ALTER COLUMN "deltaHours" TYPE DECIMAL(10,2),
  ALTER COLUMN "originalHours" TYPE DECIMAL(10,2),
  ALTER COLUMN "requestedHours" TYPE DECIMAL(10,2);
