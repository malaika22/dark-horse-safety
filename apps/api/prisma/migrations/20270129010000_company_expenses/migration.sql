-- Who spent it, and the job it was bought for. Both empty until the data step expense-people or a person fills them.
ALTER TABLE "Expense" ADD COLUMN "employeeId" TEXT, ADD COLUMN "workOrderId" TEXT;

CREATE INDEX "Expense_employeeId_idx" ON "Expense"("employeeId");
CREATE INDEX "Expense_workOrderId_idx" ON "Expense"("workOrderId");

ALTER TABLE "Expense" ADD CONSTRAINT "Expense_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;
