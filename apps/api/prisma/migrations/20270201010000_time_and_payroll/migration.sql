-- Time and payroll (P7-S21, S22, S25, S26). Only adds: empty columns, one flag type and two empty tables.
-- AlterEnum
ALTER TYPE "HrGpsFlagType" ADD VALUE 'NOT_ASSIGNED';

-- AlterTable
ALTER TABLE "TimeEditRequest" ADD COLUMN     "attachments" JSONB,
ADD COLUMN     "decidedByName" TEXT;

-- AlterTable
ALTER TABLE "HrGpsFlag" ADD COLUMN     "decidedByName" TEXT;

-- CreateTable
CREATE TABLE "PayrollExport" (
    "id" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "exportedByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "keyId" TEXT,
    "iv" BYTEA,
    "tag" BYTEA,
    "data" BYTEA,

    CONSTRAINT "PayrollExport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollExportPerson" (
    "exportId" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "regularHours" DECIMAL(10,1) NOT NULL,
    "overtimeHours" DECIMAL(10,1) NOT NULL,
    "leaveHours" DECIMAL(10,1) NOT NULL,

    CONSTRAINT "PayrollExportPerson_pkey" PRIMARY KEY ("cycleId","employeeId")
);

-- CreateIndex
CREATE UNIQUE INDEX "PayrollExport_cycleId_number_key" ON "PayrollExport"("cycleId", "number");

-- CreateIndex
CREATE INDEX "PayrollExportPerson_exportId_idx" ON "PayrollExportPerson"("exportId");

-- CreateIndex
CREATE INDEX "PayrollExportPerson_employeeId_idx" ON "PayrollExportPerson"("employeeId");

-- AddForeignKey
ALTER TABLE "PayrollExport" ADD CONSTRAINT "PayrollExport_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "PayCycle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollExportPerson" ADD CONSTRAINT "PayrollExportPerson_exportId_fkey" FOREIGN KEY ("exportId") REFERENCES "PayrollExport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollExportPerson" ADD CONSTRAINT "PayrollExportPerson_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

