-- Notices are saved when something is decided. "push" is for sending them later: WAITING, SILENT, or null for older rows. Additive only.
ALTER TABLE "MobileNotification" ADD COLUMN "push" TEXT;
