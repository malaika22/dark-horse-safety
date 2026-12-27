-- HR training fixes: the client's FAIL result, the SSE assignment reason, submission numbers and uploaded certificate files.
ALTER TYPE "TrainingRecordStatus" ADD VALUE IF NOT EXISTS 'FAILED';
ALTER TYPE "TrainingAssignReason" ADD VALUE IF NOT EXISTS 'SSE';
ALTER TABLE "TrainingRecord" ADD COLUMN IF NOT EXISTS "certificateUrl" TEXT;
ALTER TABLE "TrainingRecord" ADD COLUMN IF NOT EXISTS "submissionNumber" TEXT;
ALTER TABLE "TrainingCertificate" ADD COLUMN IF NOT EXISTS "fileUrl" TEXT;
