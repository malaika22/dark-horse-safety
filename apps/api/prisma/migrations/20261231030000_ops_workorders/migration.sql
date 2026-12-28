-- Work orders: the job's last day (multi-day jobs) and the customer PO / AFE typed on the create form. Additive, nullable.
ALTER TABLE "WorkOrder" ADD COLUMN IF NOT EXISTS "serviceEndDate" TIMESTAMP(3);
ALTER TABLE "WorkOrder" ADD COLUMN IF NOT EXISTS "poNumber" TEXT;
