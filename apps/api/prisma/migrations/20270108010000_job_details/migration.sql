-- Job details as real fields (P4-S3) and the customer PO (P4-S4). Additive: new columns are empty, nothing is rewritten.
ALTER TABLE "WorkOrder"
  ADD COLUMN "poRequired" BOOLEAN,
  ADD COLUMN "poDate" TIMESTAMP(3),
  ADD COLUMN "poFileName" TEXT,
  ADD COLUMN "poFileUrl" TEXT,
  ADD COLUMN "poRequestedAt" TIMESTAMP(3),
  ADD COLUMN "poReceivedAt" TIMESTAMP(3),
  ADD COLUMN "contactId" TEXT,
  ADD COLUMN "scope" TEXT;

CREATE INDEX "WorkOrder_contactId_idx" ON "WorkOrder"("contactId");

ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_contactId_fkey"
  FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "WorkOrderRequiredForm" (
    "id" TEXT NOT NULL,
    "workOrderId" TEXT NOT NULL,
    "formName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkOrderRequiredForm_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WorkOrderRequiredForm_workOrderId_formName_key" ON "WorkOrderRequiredForm"("workOrderId", "formName");

ALTER TABLE "WorkOrderRequiredForm" ADD CONSTRAINT "WorkOrderRequiredForm_workOrderId_fkey"
  FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
