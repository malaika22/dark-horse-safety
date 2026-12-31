-- The sync settings and the default reason for non-billable time, as chosen on the phone.
ALTER TABLE "MobileProfile" ADD COLUMN "autoSync" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "MobileProfile" ADD COLUMN "syncEveryMinutes" INTEGER NOT NULL DEFAULT 15;
ALTER TABLE "MobileProfile" ADD COLUMN "nonBillableReason" TEXT;
-- Which event of the phone a waiting or failed item is, so that a later success removes it.
ALTER TABLE "FieldDeviceQueueItem" ADD COLUMN "clientRequestId" TEXT;
-- Set when the office asks a phone to send what it holds; empty again once the phone has.
ALTER TABLE "FieldDevice" ADD COLUMN "syncRequestedAt" TIMESTAMP(3);
