-- Who approved or declined an on-call swap request, when and why. Additive: every new column is empty.
ALTER TABLE "OnCallSwapRequest" ADD COLUMN     "decidedAt" TIMESTAMP(3),
ADD COLUMN     "decidedByName" TEXT,
ADD COLUMN     "decisionNote" TEXT;
