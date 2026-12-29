-- Mobile API gaps: real clock instants, photo details, help issue type, on-call window and area. Additive only.
ALTER TABLE "TimeEntry" ADD COLUMN "clockInAt" TIMESTAMP(3), ADD COLUMN "clockOutAt" TIMESTAMP(3);

ALTER TABLE "WorkOrderPhoto" ADD COLUMN "capturedAt" TIMESTAMP(3), ADD COLUMN "lat" DOUBLE PRECISION, ADD COLUMN "lng" DOUBLE PRECISION, ADD COLUMN "takenById" TEXT;

ALTER TABLE "SupervisorMessage" ADD COLUMN "issueType" TEXT;

ALTER TABLE "OnCallRules" ADD COLUMN "shiftStart" TEXT, ADD COLUMN "shiftEnd" TEXT, ADD COLUMN "responseMinutes" INTEGER, ADD COLUMN "zoneAreas" JSONB;

ALTER TABLE "OnCallAssignment" ADD COLUMN "startTime" TEXT, ADD COLUMN "endTime" TEXT, ADD COLUMN "responseMinutes" INTEGER, ADD COLUMN "dispatchAssignmentId" TEXT;
CREATE INDEX "OnCallAssignment_dispatchAssignmentId_idx" ON "OnCallAssignment"("dispatchAssignmentId");
ALTER TABLE "OnCallAssignment" ADD CONSTRAINT "OnCallAssignment_dispatchAssignmentId_fkey" FOREIGN KEY ("dispatchAssignmentId") REFERENCES "DispatchAssignment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
