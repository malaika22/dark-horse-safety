-- Scheduled quotes are now really sent: keep their files, and why one was not sent. Additive.
ALTER TABLE "Quote" ADD COLUMN     "scheduledAttachPdf" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "scheduledAttachmentIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "scheduledError" TEXT;
