-- The client's filed safety forms as the Safety Forms list shows them. Filled by the API from HandoffRecord
-- (safety/records/form-filings.ts) and filled again when a data step changed those; nothing is entered here.
CREATE TABLE "FormFiling" (
    "id" SERIAL NOT NULL,
    "recordId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "wo" TEXT NOT NULL,
    "customer" TEXT NOT NULL,
    "person" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "time" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "job" TEXT NOT NULL,
    "expiry" TEXT NOT NULL,
    "expiryAt" TEXT NOT NULL,
    "hazards" INTEGER NOT NULL,
    "reviewer" TEXT NOT NULL,
    "reviewerMeta" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "gps" TEXT NOT NULL,
    "mismatch" BOOLEAN NOT NULL,
    "words" TEXT NOT NULL,

    CONSTRAINT "FormFiling_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "FormFiling_number_idx" ON "FormFiling"("number");

-- One form's rows in the client's records, by its number or its job: until now each such read went through the whole dataset.
CREATE INDEX "HandoffRecord_submission_number_idx" ON "HandoffRecord" ("dataset", (payload->>'submission_number')) WHERE payload->>'submission_number' IS NOT NULL;
CREATE INDEX "HandoffRecord_wo_number_idx" ON "HandoffRecord" ("dataset", (payload->>'wo_number')) WHERE payload->>'wo_number' IS NOT NULL;
