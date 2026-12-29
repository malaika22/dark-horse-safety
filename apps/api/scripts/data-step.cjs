/**
 * What a small data step shares: one database client, the counts in the log and in HandoffLoad "counts:<id>" (so they
 * can be read after the start-up log is gone), and exit code 1 when it fails, so run-data-steps.cjs tries it again.
 * Logs counts only: a database error can quote a row or the address, so only its code is shown.
 */
async function runStep(id, run) {
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient({ log: [] });
  try {
    const counts = await run(prisma);
    console.log(`Data step ${id}: ${JSON.stringify(counts)}`);
    await prisma.handoffLoad.upsert({
      where: { id: `counts:${id}` },
      update: { version: '1', loadedAt: new Date(), counts },
      create: { id: `counts:${id}`, version: '1', counts },
    });
  } catch (error) {
    console.error(`Data step ${id} STOPPED: database error ${error?.meta?.code ?? error?.code ?? error?.name ?? 'unknown'}`);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

/** Rows read and written at a time. */
const BATCH = 500;

module.exports = { runStep, BATCH };
