-- A recurring series makes work orders (P7-S8, WO-10): what a job starts from, who usually goes, and the link from the
-- job back to its series. Additive: new columns are empty or have a default. Only a job the app made for a series is updated.
-- AlterEnum
ALTER TYPE "RecurringSeriesStatus" ADD VALUE 'PAUSED';

-- AlterTable
ALTER TABLE "WorkOrder" ADD COLUMN     "seriesDay" TIMESTAMP(3),
ADD COLUMN     "seriesId" TEXT;

-- AlterTable
ALTER TABLE "RecurringWorkOrderSeries" ADD COLUMN     "contactId" TEXT,
ADD COLUMN     "endTime" TEXT,
ADD COLUMN     "jobDays" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "locationId" TEXT,
ADD COLUMN     "poNumber" TEXT,
ADD COLUMN     "scope" TEXT,
ADD COLUMN     "startTime" TEXT,
ADD COLUMN     "title" TEXT;

-- CreateTable
CREATE TABLE "RecurringSeriesTechnician" (
    "id" TEXT NOT NULL,
    "seriesId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "truckName" TEXT,

    CONSTRAINT "RecurringSeriesTechnician_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RecurringSeriesTechnician_employeeId_idx" ON "RecurringSeriesTechnician"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "RecurringSeriesTechnician_seriesId_employeeId_key" ON "RecurringSeriesTechnician"("seriesId", "employeeId");

-- One work order for each planned day, also when two people press at the same moment.
CREATE UNIQUE INDEX "WorkOrder_seriesId_seriesDay_key" ON "WorkOrder"("seriesId", "seriesDay");

-- CreateIndex
CREATE INDEX "RecurringWorkOrderSeries_locationId_idx" ON "RecurringWorkOrderSeries"("locationId");

-- AddForeignKey
ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "RecurringWorkOrderSeries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurringWorkOrderSeries" ADD CONSTRAINT "RecurringWorkOrderSeries_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurringWorkOrderSeries" ADD CONSTRAINT "RecurringWorkOrderSeries_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurringSeriesTechnician" ADD CONSTRAINT "RecurringSeriesTechnician_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "RecurringWorkOrderSeries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurringSeriesTechnician" ADD CONSTRAINT "RecurringSeriesTechnician_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The job a series was started with, where the old occurrence list has one (live has no series at all).
UPDATE "WorkOrder" w
SET "seriesId" = s.id, "seriesDay" = s."nextOccurrence"
FROM "RecurringSeriesOccurrence" o
JOIN "RecurringWorkOrderSeries" s ON s.id = o."seriesId"
WHERE o."occurrenceNumber" = 1 AND o."workOrderId" = w.id AND w."recordKind" IS NULL AND s."nextOccurrence" IS NOT NULL;
