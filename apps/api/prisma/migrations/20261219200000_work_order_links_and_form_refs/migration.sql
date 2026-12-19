-- AlterTable
ALTER TABLE "CustomerOwnedEquipment" ADD COLUMN     "deviceCount" INTEGER,
ADD COLUMN     "formName" TEXT,
ADD COLUMN     "submissionNumber" TEXT;

-- AlterTable
ALTER TABLE "FleetInspection" ADD COLUMN     "formName" TEXT,
ADD COLUMN     "submissionNumber" TEXT;

-- AlterTable
ALTER TABLE "SafetyFormSubmission" ADD COLUMN     "formName" TEXT,
ADD COLUMN     "submissionNumber" TEXT;

-- AlterTable
ALTER TABLE "SalesTicket" ADD COLUMN     "formName" TEXT,
ADD COLUMN     "submissionNumber" TEXT;

-- AlterTable
ALTER TABLE "WorkOrder" ADD COLUMN     "revenueSource" TEXT,
ADD COLUMN     "submissionNumber" TEXT;

-- CreateTable
CREATE TABLE "WorkOrderAsset" (
    "id" TEXT NOT NULL,
    "workOrderId" TEXT NOT NULL,
    "assetCode" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkOrderAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkOrderPhoto" (
    "id" TEXT NOT NULL,
    "workOrderId" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "mediaId" TEXT,
    "kind" TEXT,
    "formName" TEXT,
    "columnName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkOrderPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WorkOrderAsset_assetCode_idx" ON "WorkOrderAsset"("assetCode");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrderAsset_workOrderId_assetCode_key" ON "WorkOrderAsset"("workOrderId", "assetCode");

-- CreateIndex
CREATE INDEX "WorkOrderPhoto_workOrderId_idx" ON "WorkOrderPhoto"("workOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrderPhoto_workOrderId_storageKey_key" ON "WorkOrderPhoto"("workOrderId", "storageKey");

-- AddForeignKey
ALTER TABLE "WorkOrderAsset" ADD CONSTRAINT "WorkOrderAsset_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrderPhoto" ADD CONSTRAINT "WorkOrderPhoto_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
