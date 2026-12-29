/**
 * Move the mobile tester's sample jobs to today, so GET /mobile/v1/home has a nextJob and clock-in can be tested.
 * Run it by hand when a test round starts; the API never does this itself.
 *
 *   node apps/api/scripts/refresh-mobile-tester-jobs.cjs                                       # shows the plan, changes nothing
 *   node apps/api/scripts/refresh-mobile-tester-jobs.cjs --apply --confirm=<db name>           # write
 *   ... --days=14              also put an accepted job on each of the next 13 days
 *   ... --employee=EMP-1042    another tester (default EMP-4602)
 *
 * Only this employee's assignments on the four sample work orders are touched.
 */
const { PrismaClient } = require('@prisma/client');

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const TODAY = 'WO-46005950';
const PLAN = [
  { code: TODAY, offset: 0, status: 'ACCEPTED' },
  { code: 'WO-46005951', offset: 1, status: 'POSTED' },
  { code: 'WO-46005952', offset: -1, status: 'ACCEPTED' },
  { code: 'WO-46005953', offset: -2, status: 'ACCEPTED' },
];

/** The Texas calendar day, stored at UTC midnight like DispatchAssignment.scheduledDate. */
function day(offset) {
  const d = new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d;
}

async function main() {
  const apply = process.argv.includes('--apply');
  const code = arg('employee') ?? 'EMP-4602';
  const days = Number(arg('days') ?? 1);
  if (!Number.isInteger(days) || days < 1 || days > 60) throw new Error('--days must be a whole number from 1 to 60.');
  const prisma = new PrismaClient();
  try {
    const [{ db }] = await prisma.$queryRaw`SELECT current_database() AS db`;
    if (apply && !process.argv.includes(`--confirm=${db}`)) throw new Error(`Pass --confirm=${db} to write to this database.`);
    const employee = await prisma.employee.findUnique({ where: { code } });
    const orders = await prisma.workOrder.findMany({ where: { code: { in: PLAN.map((p) => p.code) } }, select: { id: true, code: true } });
    if (!employee || !orders.some((o) => o.code === TODAY)) {
      throw new Error(`${!employee ? `Employee ${code}` : `Work order ${TODAY}`} is not in ${db}. Dispatch a job to the tester for today from the dashboard instead.`);
    }
    const plan = [...PLAN, ...Array.from({ length: days - 1 }, (_, i) => ({ code: TODAY, offset: i + 1, status: 'ACCEPTED' }))];
    const used = [];
    await prisma.$transaction(async (tx) => {
      for (const job of plan) {
        const order = orders.find((o) => o.code === job.code);
        if (!order) continue;
        const scheduledDate = day(job.offset);
        const mine = { employeeId: employee.id, workOrderId: order.id, id: { notIn: used } };
        // Keep a row that is already on that day; else reuse an old one, so job links in the app keep working.
        const row = (await tx.dispatchAssignment.findFirst({ where: { ...mine, scheduledDate } }))
          ?? (await tx.dispatchAssignment.findFirst({ where: { ...mine, scheduledDate: { lt: day(0) } }, orderBy: { scheduledDate: 'desc' } }));
        console.log(`${scheduledDate.toISOString().slice(0, 10)}  ${job.code}  ${job.status}  ${row ? `(was ${row.scheduledDate.toISOString().slice(0, 10)} ${row.status})` : '(new)'}`);
        if (row) used.push(row.id);
        if (!apply) continue;
        const now = new Date();
        const data = { scheduledDate, status: job.status, postedAt: now, acceptedAt: job.status === 'ACCEPTED' ? now : null, declinedAt: null, declineReason: null };
        if (row) await tx.dispatchAssignment.update({ where: { id: row.id }, data });
        else used.push((await tx.dispatchAssignment.create({ data: { ...data, employeeId: employee.id, workOrderId: order.id, startTime: '07:00', endTime: '15:30', jobType: 'VISIT' } })).id);
      }
    });
    console.log(apply ? `Written to ${db}.` : `Nothing changed. To write: --apply --confirm=${db}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
