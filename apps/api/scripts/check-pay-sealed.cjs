/**
 * Counts only: is any pay amount still readable in the plain tables, how many rows are sealed, and does the key
 * open them. Run it before and after the "pay-sealed" data step (scripts/seal-pay.cjs).
 *
 * It only reads: the connection is opened read-only, as history-fingerprint.cjs does. It prints table names and
 * counts, never an amount, a name, the key or the address. The key is optional; without it the last line says
 * "not given".
 *
 * On the live database, from apps/api (paste each value when it waits; neither is shown or kept in the history):
 *
 *   read -rs DATABASE_URL; export DATABASE_URL
 *   read -rs RESTRICTED_DATA_KEY; export RESTRICTED_DATA_KEY     # optional
 *   node scripts/check-pay-sealed.cjs
 *   unset DATABASE_URL RESTRICTED_DATA_KEY
 *
 * Before the step: "Plain pay left" lists the work orders (and whatever else was never sealed). After it: every
 * line under "Plain pay left" is 0 and "app.pay_amounts work_order" equals the number of work order rows.
 */
// Read before Prisma loads: it fills a missing DATABASE_URL from .env, which would silently pick another database.
const givenUrl = process.env.DATABASE_URL;
const givenKey = process.env.RESTRICTED_DATA_KEY;
const { PrismaClient } = require('@prisma/client');
const { readOnlyUrl, safeMessage } = require('./history-fingerprint.cjs');
const { prismaStore, keyOf, keyIdOf, tryOpen, PAY } = require('./seal-pay.cjs');

/** yes, no, or why it could not be tried. */
async function keyAnswer(store, env) {
  if (!env.RESTRICTED_DATA_KEY) return 'not given';
  const key = keyOf(env);
  if (!key) return 'no (it is not a 32-byte base64 key)';
  const groups = await store.keyGroups();
  if (!groups.length) return 'nothing is sealed yet to try it on';
  const other = groups.filter((group) => group.keyId !== keyIdOf(key)).reduce((sum, group) => sum + group.n, 0);
  const sample = await store.sampleSealed();
  const opened = sample.filter((row) => tryOpen(key, row.dataset, row) !== undefined).length;
  if (!other && opened === sample.length) return `yes (${opened} of ${sample.length} sampled rows open)`;
  return `no (${opened} of ${sample.length} sampled rows open; ${other} rows carry another key's id)`;
}

/** The lines to print. `db` is a Prisma client; `env` holds the optional key. */
async function report(db, env) {
  const store = prismaStore(db, env);
  const { rows } = await store.plainCounts();
  const sealed = await db.$queryRawUnsafe(
    `SELECT CASE WHEN dataset = $1 THEN dataset || ' ' || split_part("recordKey", '|', 1) WHEN dataset LIKE 'app.%' THEN dataset
                 ELSE 'the client''s restricted files' END AS place, count(*)::int AS n
     FROM "RestrictedRecord" GROUP BY 1 ORDER BY 1`,
    PAY,
  );
  const [orders] = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "HandoffRecord" WHERE dataset = 'work_order'`);
  const left = Object.values(rows).reduce((sum, n) => sum + n, 0);
  return [
    `Plain pay left: ${left} rows`,
    ...Object.entries(rows).map(([place, n]) => `  ${place}: ${n}`),
    `Sealed rows: ${sealed.reduce((sum, row) => sum + row.n, 0)}`,
    ...sealed.map((row) => `  ${row.place}: ${row.n}`),
    `Work order rows: ${orders.n}`,
    `Keys the sealed rows were written with: ${(await store.keyGroups()).length}`,
    `The key in the environment opens a sample: ${await keyAnswer(store, env)}`,
  ];
}

async function main() {
  if (!givenUrl) throw new Error('Set DATABASE_URL in this shell first (see the top of this file).');
  const db = new PrismaClient({ datasourceUrl: readOnlyUrl(givenUrl), log: [] });
  try {
    const [mode] = await db.$queryRawUnsafe(`SELECT current_setting('default_transaction_read_only') AS readonly`);
    if (mode.readonly !== 'on') throw new Error('The connection is not read-only, so nothing was read.');
    for (const line of await report(db, { RESTRICTED_DATA_KEY: givenKey })) console.log(line);
  } finally {
    await db.$disconnect();
  }
}

module.exports = { report, keyAnswer };

if (require.main === module) {
  main().catch((error) => {
    console.error('Pay count failed:', safeMessage(error));
    process.exitCode = 2;
  });
}
