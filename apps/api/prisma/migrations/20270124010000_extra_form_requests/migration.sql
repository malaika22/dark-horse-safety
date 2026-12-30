-- The published form behind a request for an extra form, and the technician who asked. Both stay empty on older requests.
ALTER TABLE "AdditionalFormRequest" ADD COLUMN "technicianId" TEXT;
ALTER TABLE "AdditionalFormRequest" ADD COLUMN "formId" TEXT;
CREATE INDEX "AdditionalFormRequest_technicianId_idx" ON "AdditionalFormRequest"("technicianId");
CREATE INDEX "AdditionalFormRequest_formId_idx" ON "AdditionalFormRequest"("formId");
ALTER TABLE "AdditionalFormRequest" ADD CONSTRAINT "AdditionalFormRequest_technicianId_fkey" FOREIGN KEY ("technicianId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AdditionalFormRequest" ADD CONSTRAINT "AdditionalFormRequest_formId_fkey" FOREIGN KEY ("formId") REFERENCES "SafetyForm"("id") ON DELETE SET NULL ON UPDATE CASCADE;
