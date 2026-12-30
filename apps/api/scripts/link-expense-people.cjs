/**
 * Data step "expense-people" (P6-S11): each company card expense of the client gets a link to the employee who spent it.
 *
 * A client row (EXP-H-…) names the person by payroll name (HandoffRecord supp_expenses, person_key). It is linked only
 * when exactly one employee has that payroll name; a blank name, a name nobody has or a name two people have gets no
 * link. Only empty links are filled, so a second run changes nothing. The row's other columns, updatedAt included, are
 * not touched. An expense made in the app gets its employee when it is saved. `run(prisma)` returns counts.
 *
 *   node scripts/link-expense-people.cjs
 */
const { runStep } = require('./data-step.cjs');

async function run(prisma) {
  const linkedNow = await prisma.$executeRawUnsafe(`
    UPDATE "Expense" e SET "employeeId" = p.id
    FROM "HandoffRecord" h
    JOIN (
      SELECT upper(trim("displayName")) AS name, min(id) AS id FROM "Employee"
      WHERE trim("displayName") <> '' GROUP BY 1 HAVING count(*) = 1
    ) p ON p.name = upper(trim(h.payload->>'person_key'))
    WHERE h.dataset = 'supp_expenses' AND h.payload->>'code' = e.code AND e.code LIKE 'EXP-H-%' AND e."employeeId" IS NULL`);
  const [left] = await prisma.$queryRawUnsafe(`
    SELECT count(*)::int AS expenses, count(*) FILTER (WHERE "employeeId" IS NULL)::int AS "withoutEmployee"
    FROM "Expense" WHERE code LIKE 'EXP-H-%'`);
  return { ...left, linkedNow };
}

if (require.main === module) runStep('expense-people', run);

module.exports = { run };
