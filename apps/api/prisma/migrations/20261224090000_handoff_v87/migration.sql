-- Handoff v8.7: fields the new data needs, and a PurchaseOrder table.
-- AlterTable
ALTER TABLE "EodReport" ADD COLUMN     "repName" TEXT,
ALTER COLUMN "repId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "repName" TEXT,
ALTER COLUMN "customerId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "FleetCalibration" ALTER COLUMN "frequencyDays" DROP NOT NULL,
ALTER COLUMN "frequencyDays" DROP DEFAULT;

-- AlterTable
ALTER TABLE "Location" ADD COLUMN     "emergencySource" JSONB,
ADD COLUMN     "emsEmergency" TEXT;

-- AlterTable
ALTER TABLE "SalesActivity" ADD COLUMN     "repName" TEXT;

-- AlterTable
ALTER TABLE "SalesTicket" ADD COLUMN     "invoicedTotal" DECIMAL(14,2);

-- AlterTable
ALTER TABLE "WorkOrder" ADD COLUMN     "isTest" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "jobType" TEXT,
ADD COLUMN     "recordKind" TEXT;

-- CreateTable
CREATE TABLE "PurchaseOrder" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "poKind" TEXT,
    "poNumber" TEXT,
    "poDate" TIMESTAMP(3),
    "vendorName" TEXT,
    "purchaseType" TEXT,
    "itemDescription" TEXT,
    "quantity" DECIMAL(14,3),
    "unitPrice" DECIMAL(14,2),
    "lineTotal" DECIMAL(14,2),
    "invoiceOrSalesOrder" TEXT,
    "approvedBy" TEXT,
    "billedBackToCustomer" TEXT,
    "salesTicketNumber" TEXT,
    "assetNumber" TEXT,
    "employeeName" TEXT,
    "submissionNumber" TEXT,
    "workOrderId" TEXT,
    "customerId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PurchaseOrder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseOrder_code_key" ON "PurchaseOrder"("code");

-- CreateIndex
CREATE INDEX "PurchaseOrder_workOrderId_idx" ON "PurchaseOrder"("workOrderId");

-- CreateIndex
CREATE INDEX "PurchaseOrder_poDate_idx" ON "PurchaseOrder"("poDate");

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
