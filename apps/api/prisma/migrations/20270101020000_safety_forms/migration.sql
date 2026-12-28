-- Forms: who last saved a safety form definition (additive, nullable).
ALTER TABLE "SafetyForm" ADD COLUMN IF NOT EXISTS "updatedByName" TEXT;
