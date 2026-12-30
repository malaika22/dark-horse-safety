-- Office lines on a sales ticket (a correction or a discount), and what the ticket was before it was sent again.
CREATE TABLE "SalesTicketOfficeLine" (
    "id" TEXT NOT NULL,
    "salesTicketId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "removedByName" TEXT,

    CONSTRAINT "SalesTicketOfficeLine_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SalesTicketVersion" (
    "id" TEXT NOT NULL,
    "salesTicketId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "sentByName" TEXT,
    "lines" JSONB NOT NULL,
    "notes" TEXT,
    "submittedValue" DECIMAL(14,2) NOT NULL,
    "officeLines" JSONB NOT NULL,
    "total" DECIMAL(14,2) NOT NULL,
    "returnedAt" TIMESTAMP(3),
    "returnedByName" TEXT,
    "returnNote" TEXT,
    "corrections" JSONB,
    "dueBackBy" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalesTicketVersion_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SalesTicketOfficeLine_salesTicketId_idx" ON "SalesTicketOfficeLine"("salesTicketId");
CREATE UNIQUE INDEX "SalesTicketVersion_salesTicketId_version_key" ON "SalesTicketVersion"("salesTicketId", "version");

ALTER TABLE "SalesTicketOfficeLine" ADD CONSTRAINT "SalesTicketOfficeLine_salesTicketId_fkey" FOREIGN KEY ("salesTicketId") REFERENCES "SalesTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalesTicketVersion" ADD CONSTRAINT "SalesTicketVersion_salesTicketId_fkey" FOREIGN KEY ("salesTicketId") REFERENCES "SalesTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- An hourly rate the office changed before (the old "Adjust rate") becomes one correction line of the same amount, so the
-- ticket shows and adds up as it did. The ticket's own columns are not touched. A client's ticket never had one.
INSERT INTO "SalesTicketOfficeLine" ("id", "salesTicketId", "kind", "amount", "reason", "createdById", "createdByName", "createdAt")
SELECT gen_random_uuid()::text, t."id", 'CORRECTION', t."adjustedValue" - t."submittedValue",
    concat_ws(': ', CASE WHEN t."adjustedRate" IS NOT NULL THEN concat('Hourly rate changed from $', t."submittedRate", ' to $', t."adjustedRate", ' for ', t."submittedHours", ' h') ELSE 'Total changed' END, NULLIF(trim(t."rateAdjustReason"), '')),
    t."rateAdjustedById", COALESCE(NULLIF(trim(t."rateAdjustedByName"), ''), 'The office'), COALESCE(t."rateAdjustedAt", t."updatedAt")
FROM "SalesTicket" t
WHERE t."adjustedValue" IS NOT NULL AND t."netsuiteStatus" IS DISTINCT FROM 'PRE_PLATFORM';
