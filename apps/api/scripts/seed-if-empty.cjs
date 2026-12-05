/**
 * Run prisma db seed only when the mobile tester fixture is missing.
 * Safe to put in front of the server start command: once the rows exist, this exits immediately.
 * Set SEED_ON_BOOT=false to skip.
 */
const { spawnSync } = require('child_process');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

const apiRoot = path.join(__dirname, '..');

async function missing() {
  if (process.env.SEED_ON_BOOT === 'false') {
    console.log('SEED_ON_BOOT=false, skipping database seed');
    return false;
  }
  const prisma = new PrismaClient();
  try {
    const emp = await prisma.employee.findUnique({
      where: { code: 'EMP-4602' },
      select: { id: true },
    });
    const [jobs, forms, cycles, edits] = await Promise.all([
      emp
        ? prisma.dispatchAssignment.count({ where: { employeeId: emp.id } })
        : Promise.resolve(0),
      prisma.safetyForm.count({ where: { code: 'SF-MOBILE-JSA', status: 'ACTIVE' } }),
      prisma.payCycle.count(),
      emp
        ? prisma.timeEditRequest.count({ where: { employeeId: emp.id, status: 'PENDING' } })
        : Promise.resolve(0),
    ]);
    const ready = Boolean(emp) && jobs >= 3 && forms > 0 && cycles > 0 && edits > 0;
    console.log(
      `Mobile fixture check: employee=${Boolean(emp)} jobs=${jobs} forms=${forms} payCycles=${cycles} pendingEdits=${edits}`,
    );
    return !ready;
  } finally {
    await prisma.$disconnect();
  }
}

async function main() {
  let shouldSeed = true;
  try {
    shouldSeed = await missing();
  } catch (error) {
    console.error('Mobile fixture check failed; starting API without seeding.', error);
    return;
  }
  if (!shouldSeed) return;

  console.log('Mobile test data is missing. Running prisma db seed.');
  const result = spawnSync('npx', ['prisma', 'db', 'seed'], {
    cwd: apiRoot,
    stdio: 'inherit',
    env: process.env,
    shell: true,
  });
  if (result.status !== 0) {
    console.error(`prisma db seed exited ${result.status}. Starting the API anyway so the next boot can retry.`);
  }
}

main().catch((error) => {
  console.error(error);
});
