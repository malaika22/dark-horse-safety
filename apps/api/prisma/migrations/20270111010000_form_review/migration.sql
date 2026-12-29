-- The office's decisions on forms filed in the app, each with the answers it was about. Additive only, starts empty.
CREATE TYPE "FormDecision" AS ENUM ('APPROVED', 'RETURNED');

CREATE TABLE "FormReview" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "round" INTEGER NOT NULL,
    "decision" "FormDecision" NOT NULL,
    "reason" TEXT,
    "values" JSONB NOT NULL,
    "meta" JSONB,
    "decidedById" TEXT,
    "decidedByName" TEXT NOT NULL,
    "decidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "FormReview_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "FormReview_submissionId_endedAt_idx" ON "FormReview"("submissionId", "endedAt");

ALTER TABLE "FormReview" ADD CONSTRAINT "FormReview_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "SafetyFormSubmission"("id") ON DELETE CASCADE ON UPDATE CASCADE;
