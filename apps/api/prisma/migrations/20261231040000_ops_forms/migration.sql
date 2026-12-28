-- Form corrections: link to the submitted form, who reviewed it, and the reject reason. Additive, nullable.
ALTER TABLE "FormCorrectionRequest" ADD COLUMN IF NOT EXISTS "submissionId" TEXT;
ALTER TABLE "FormCorrectionRequest" ADD COLUMN IF NOT EXISTS "reviewedBy" TEXT;
ALTER TABLE "FormCorrectionRequest" ADD COLUMN IF NOT EXISTS "rejectReason" TEXT;
CREATE INDEX IF NOT EXISTS "FormCorrectionRequest_submissionId_idx" ON "FormCorrectionRequest"("submissionId");
