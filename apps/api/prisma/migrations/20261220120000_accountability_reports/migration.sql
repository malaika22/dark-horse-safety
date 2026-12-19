-- CreateTable
CREATE TABLE "WeeklyReport" (
    "id" TEXT NOT NULL,
    "repId" TEXT NOT NULL,
    "weekEnding" DATE NOT NULL,
    "wins" TEXT NOT NULL,
    "issuesCount" INTEGER NOT NULL DEFAULT 0,
    "nextFocus" TEXT NOT NULL,
    "pipelineCommentary" TEXT,
    "pipelineAreas" TEXT,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),
    "reviewedBy" TEXT,
    "reviewNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WeeklyReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BookClubSubmission" (
    "id" TEXT NOT NULL,
    "repId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "book" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "takeaway" TEXT,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),
    "reviewedBy" TEXT,
    "reviewNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BookClubSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WeeklyReport_weekEnding_idx" ON "WeeklyReport"("weekEnding");

-- CreateIndex
CREATE UNIQUE INDEX "WeeklyReport_repId_weekEnding_key" ON "WeeklyReport"("repId", "weekEnding");

-- CreateIndex
CREATE INDEX "BookClubSubmission_month_idx" ON "BookClubSubmission"("month");

-- CreateIndex
CREATE UNIQUE INDEX "BookClubSubmission_repId_month_key" ON "BookClubSubmission"("repId", "month");

-- AddForeignKey
ALTER TABLE "WeeklyReport" ADD CONSTRAINT "WeeklyReport_repId_fkey" FOREIGN KEY ("repId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BookClubSubmission" ADD CONSTRAINT "BookClubSubmission_repId_fkey" FOREIGN KEY ("repId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

