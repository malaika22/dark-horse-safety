// Read-only: counts how much of the loaded data is linked. Prints counts only, no names or values.
// Run from apps/api: node scripts/link-check.cjs
const { PrismaClient } = require('@prisma/client');
const p = new PrismaClient();
const Q = {
  'Work orders (real)': `SELECT count(*) total, count("customerId") customer, count("locationId") location, count("jobType") job_type FROM "WorkOrder" WHERE NOT "isTest" AND ("recordKind" IS NULL OR "recordKind"='work_order')`,
  'Sales tickets': `SELECT count(*) total, count("workOrderId") work_order, count("customerId") customer, count("employeeId") employee, count("invoicedTotal") invoiced_total FROM "SalesTicket"`,
  'Time entries': `SELECT count(*) total, count("employeeId") employee, count("salesTicketId") sales_ticket, count("jobType") job_type FROM "TimeEntry"`,
  'Purchase orders': `SELECT count(*) total, count("workOrderId") work_order, count("customerId") customer FROM "PurchaseOrder"`,
  'Expenses': `SELECT count(*) total, count("customerId") customer, count("repId") rep_login, count(NULLIF("repName",'')) rep_name FROM "Expense"`,
  'Sales activity': `SELECT count(*) total, count("customerId") customer, count("contactId") contact, count("repId") rep_login, count(NULLIF("repName",'')) rep_name FROM "SalesActivity"`,
  'EOD reports': `SELECT count(*) total, count("repId") rep_login, count(NULLIF("repName",'')) rep_name FROM "EodReport"`,
  'Customers': `SELECT count(*) FILTER (WHERE "archivedAt" IS NULL) live, count(*) FILTER (WHERE "archivedAt" IS NOT NULL) archived, count("netsuiteId") FILTER (WHERE "archivedAt" IS NULL) netsuite_id, count("accountOwnerName") FILTER (WHERE "archivedAt" IS NULL) account_owner FROM "Customer"`,
  'Quotes': `SELECT count(*) total, count("ownerName") owner FROM "Quote"`,
  'Contacts (live)': `SELECT count(*) total, count("primaryCustomerId") customer FROM "Contact" WHERE "archivedAt" IS NULL`,
  'Locations (live)': `SELECT count(*) total, count("customerId") customer, count("county") county, count("emergencySource") emergency_numbers FROM "Location" WHERE "archivedAt" IS NULL`,
  'Employees': `SELECT count(*) total, count("supervisorId") supervisor, count("userId") login FROM "Employee" WHERE "archivedAt" IS NULL`,
  'Training records': `SELECT count(*) total, count("employeeId") employee, count("courseId") course FROM "TrainingRecord"`,
  'Calibration': `SELECT count(*) total, count("frequencyDays") interval, count("nextDueAt") due_date FROM "FleetCalibration"`,
  'Restricted rows': `SELECT count(*) total FROM "RestrictedRecord"`,
  'Database size': `SELECT pg_size_pretty(pg_database_size(current_database())) size`,
};
(async () => {
  for (const [name, sql] of Object.entries(Q)) {
    try {
      const [row] = await p.$queryRawUnsafe(sql);
      console.log(name.padEnd(20), Object.entries(row).map(([k, v]) => `${k} ${v}`).join(' · '));
    } catch (e) { console.log(name.padEnd(20), 'ERROR', e.message.split('\n').pop()); }
  }
  await p.$disconnect();
})();
