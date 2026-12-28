-- Who approved a pay cycle's payroll total (additive).
ALTER TABLE "PayCycle" ADD COLUMN IF NOT EXISTS "payrollApprovedBy" TEXT;
