/**
 * Remove the mobile tester records the API used to write on every start (src/mobile/mobile-tester-seed.ts,
 * now deleted), and the sample closeouts HR Closeouts used to make when its queue was empty. Logins stay; only the
 * sample employees, jobs, closeouts and records made for them go.
 *
 *   node apps/api/scripts/remove-mobile-tester-data.cjs                              # counts only, changes nothing
 *   node apps/api/scripts/remove-mobile-tester-data.cjs --apply --confirm=<db name>  # delete
 *
 * Rows that point at a removed row follow the database's own rule: CASCADE deletes them, SET NULL clears the
 * link, and for NO ACTION / RESTRICT a nullable link is cleared and a required one is deleted with it.
 * Everything runs in one transaction; the dry run does the same work and rolls it back.
 */
const { PrismaClient } = require('@prisma/client');

const q = (name) => `"${name.replace(/"/g, '""')}"`;
// The two sample employees the seed wrote, by their fixed code AND the seed's names. Never by the EMP- prefix: employees
// made in the app get EMP- codes too (EmployeesService.nextCode starts at EMP-1001, the seed's own code).
const SEED_EMPLOYEE_WHERE = `(code = 'EMP-1001' AND "firstName" = 'Jose' AND "lastName" = 'Martinez')
  OR (code = 'EMP-4602' AND "firstName" = 'Sabih' AND "lastName" = 'SK' AND "displayName" = 'Sabih SK')`;
const SEED_EMPLOYEES = `(SELECT id FROM "Employee" WHERE ${SEED_EMPLOYEE_WHERE})`;
// Real mobile submissions are coded SFS-M-/AFR-M-<time>; the seed's own were SFS-M-4602…, FCR-M-4602, AFR-M-4602.
const ROOTS = [
  // Rows that only link to a sample employee loosely (no foreign key, or SET NULL): match them before the employees go.
  ['OnCallAssignment', `"employeeId" IN ${SEED_EMPLOYEES}`],
  ['LocationAccessRequest', `"employeeId" IN ${SEED_EMPLOYEES}`],
  ['HomeLocationChangeRequest', `"employeeId" IN ${SEED_EMPLOYEES}`],
  ['Employee', SEED_EMPLOYEE_WHERE],
  ['Customer', `code = 'CUST-M-4602'`],
  ['Location', `code LIKE 'LOC-M-4602-%'`],
  ['WorkOrder', `code IN ('WO-46005950', 'WO-46005951', 'WO-46005952', 'WO-46005953')`],
  ['FormRule', `code = 'FR-M-4602'`],
  ['PayCycle', `code IN ('MOBILE-OPEN', 'MOBILE-CLOSED')`],
  ['SafetyForm', `code LIKE 'SF-MOBILE-%'`],
  ['SafetyFormSubmission', `code LIKE 'SFS-M-4602%' OR code LIKE 'SFS-EMP%'`],
  ['FormCorrectionRequest', `code LIKE 'FCR-M-4602%' OR code LIKE 'FCR-EMP%'`],
  ['AdditionalFormRequest', `code LIKE 'AFR-M-4602%' OR code LIKE 'AFR-EMP%'`],
  ['SalesTicket', `code LIKE 'ST-M-4602%'`],
  ['FleetCalibration', `code = 'CAL-M-4602'`],
  ['FleetInspection', `code = 'INS-M-4602'`],
  ['FleetRepairRequest', `code = 'REP-M-4602'`],
  ['MobileNotification', `"dedupeKey" IN ('job-posted-seed', 'closeout-seed', 'ticket-seed') OR "dedupeKey" LIKE 'gps:%'`],
  ['MobileProfile', `"homeAddress" = '410 W Texas Ave, Midland, TX 79701'`],
  // Real closeouts take submittedAt from the insert itself; the sample ones were back-dated 2 to 23 hours.
  ['CloseoutReview', `"createdAt" - "submittedAt" >= interval '1 hour'`],
];

class DryRun extends Error {}

async function main() {
  const apply = process.argv.includes('--apply');
  const prisma = new PrismaClient();
  try {
    const [{ db }] = await prisma.$queryRaw`SELECT current_database() AS db`;
    if (apply && !process.argv.includes(`--confirm=${db}`)) throw new Error(`Pass --confirm=${db} to delete from this database.`);
    const tables = new Set((await prisma.$queryRaw`
      SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'`).map((r) => r.name));
    // Single-column foreign keys into each table, with the column's nullability and the delete rule.
    const fks = await prisma.$queryRaw`
      SELECT t.relname AS parent, f.relname AS child, a.attname AS col, a.attnotnull AS required, c.confdeltype AS rule,
        EXISTS (SELECT 1 FROM pg_attribute i WHERE i.attrelid = f.oid AND i.attname = 'id' AND NOT i.attisdropped) AS "hasId"
      FROM pg_constraint c JOIN pg_class f ON f.oid = c.conrelid JOIN pg_class t ON t.oid = c.confrelid
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND f.relnamespace = 'public'::regnamespace AND array_length(c.conkey, 1) = 1`;
    const counts = {};
    const add = (key, n) => n && (counts[key] = (counts[key] ?? 0) + n);

    const removedCheck = {};
    try {
      await prisma.$transaction(async (tx) => {
        const remove = async (table, ids) => {
          if (!ids.length) return;
          for (const fk of fks.filter((row) => row.parent === table)) {
            const where = `${q(fk.col)}::text = ANY($1::text[])`;
            const clear = fk.rule === 'n' || (!fk.required && fk.rule !== 'c');
            if (clear) {
              add(`${fk.child}.${fk.col} cleared`, await tx.$executeRawUnsafe(`UPDATE ${q(fk.child)} SET ${q(fk.col)} = NULL WHERE ${where}`, ids));
            } else if (fk.hasId) {
              const rows = await tx.$queryRawUnsafe(`SELECT id::text AS id FROM ${q(fk.child)} WHERE ${where}`, ids);
              await remove(fk.child, rows.map((row) => row.id));
            } else {
              add(fk.child, await tx.$executeRawUnsafe(`DELETE FROM ${q(fk.child)} WHERE ${where}`, ids));
            }
          }
          add(table, await tx.$executeRawUnsafe(`DELETE FROM ${q(table)} WHERE id::text = ANY($1::text[])`, ids));
        };
        for (const [table, where] of ROOTS) {
          if (!tables.has(table)) continue;
          const rows = await tx.$queryRawUnsafe(`SELECT id::text AS id FROM ${q(table)} WHERE ${where}`);
          await remove(table, rows.map((row) => row.id));
        }
        // Self-check: nothing the seed made is left.
        for (const [table, where] of ROOTS) {
          if (!tables.has(table)) continue;
          const [{ n }] = await tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM ${q(table)} WHERE ${where}`);
          removedCheck[table] = n;
          if (n) throw new Error(`${table}: ${n} sample rows still there`);
        }
        if (!apply) throw new DryRun();
      }, { timeout: 300000 });
    } catch (error) {
      if (!(error instanceof DryRun)) throw error;
    }
    console.log(`Database ${db}`);
    console.log(apply ? 'Removed:' : 'Would remove (dry run, nothing changed):', counts);
    if (!apply) console.log(`To delete: --apply --confirm=${db}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
