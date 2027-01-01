-- The versions of a form, who made it, whether it needs approval and who can file it (P5-S9). Additive: new columns have a default.
-- AlterTable
ALTER TABLE "SafetyForm" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "managersOnly" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "needsApproval" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "SafetyFormSubmission" ADD COLUMN     "needsApproval" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "SafetyFormVersion" (
    "id" TEXT NOT NULL,
    "formId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "definition" JSONB NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "publishedByName" TEXT,

    CONSTRAINT "SafetyFormVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SafetyFormVersion_formId_version_key" ON "SafetyFormVersion"("formId", "version");

-- AddForeignKey
ALTER TABLE "SafetyFormVersion" ADD CONSTRAINT "SafetyFormVersion_formId_fkey" FOREIGN KEY ("formId") REFERENCES "SafetyForm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The forms that are on the phones now, or were: what they ask today is their version. Who published it is in their history.
INSERT INTO "SafetyFormVersion" ("id", "formId", "version", "title", "definition", "publishedAt", "publishedByName")
SELECT 'v1-' || f."id", f."id", f."version", f."title", f."definition", e."createdAt", e."userName"
FROM "SafetyForm" f
LEFT JOIN LATERAL (
  SELECT r."createdAt", r."userName" FROM "RecordEvent" r
  WHERE r."recordType" = 'SAFETY_FORM' AND r."recordId" = f."id" AND r."action" = 'PUBLISHED' ORDER BY r."createdAt" DESC LIMIT 1
) e ON true
WHERE f."status" IN ('ACTIVE', 'ARCHIVED') AND f."code" NOT LIKE 'SF-HANDOFF-%';
