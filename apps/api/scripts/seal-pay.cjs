/**
 * Data step "pay-sealed": no pay amount stays readable in the plain tables.
 *
 * What it seals (RestrictedRecord, AES-256-GCM with RESTRICTED_DATA_KEY: the seal and open of
 * v8-steps/pay-amounts.cjs, the scheme src/hr/employees/restricted.service.ts reads):
 *  - the six pay amounts inside each work order's payroll_summary      -> app.pay_amounts "work_order|<record key>"
 *  - the pay fields of pay checks, pay cycles and off-cycle runs that
 *    an earlier load left plain (handoff-trim.cjs PAY_FIELDS)          -> app.pay_amounts "<dataset>|<record key>"
 *  - PayCycle.totalAmount                                              -> app.pay_amounts "supp_pay_cycles|<record key>"
 *  - Employee.payRate and the amounts in Employee.payHistory           -> app.employee_edits "<employee code>"
 *
 * Order, for each batch of rows, in ONE transaction: lock the plain rows, write the sealed rows, read them back from
 * the database, decrypt, compare with the plain values, and only when every value of the batch is the same remove
 * the plain copy. Anything else throws: the transaction is rolled back, so that batch has sealed nothing and
 * stripped nothing, the script exits with 1 and the runner leaves the step unmarked. Batches already committed stay
 * (sealed and stripped), so a run that is stopped at any point is finished by the next one.
 *
 * Before the first write:
 *  - no key, or not a 32-byte base64 key, while plain pay exists: stops. The server starts and the screens read the
 *    plain copy as before.
 *  - the key check: every sealed row in the table must carry this key's id, and a sample of them must open. Rows
 *    sealed with another key mean the key in the environment is not the one the data was sealed with: stops.
 *  - room: on Render (or with DATABASE_SIZE_LIMIT_MB set) it stops if the rewrite would take the database past 85%.
 *
 * A database loaded after handoff-trim.cjs learned these fields has no plain copy to seal: there the amounts are
 * sealed from the repo files (the same rows the loaders read). With no key that is said and the step fails, so the
 * amounts are sealed at the first start that has the key; until then the screens show them as not available.
 *
 * After the last batch it counts the plain pay left (must be 0) and runs a plain VACUUM (no VACUUM FULL, no table
 * lock) on the tables it rewrote, so the old row versions that still hold the amounts are freed for reuse.
 *
 * Logs counts only: never an amount, a rate, a name, the key or the address.
 *
 *   node scripts/seal-pay.cjs
 */
const crypto = require('crypto');
const { PAY_FIELDS, PAY_INSIDE } = require('./handoff-trim.cjs');
const payAmounts = require('./v8-steps/pay-amounts.cjs');
const employeeEdits = require('./v8-steps/hr-employees.cjs');

const PAY = payAmounts.DATASET;
const EDITS = employeeEdits.DATASET;
const BATCH = 200;
/** Where a typed rate that differs from the plain column keeps the column's value: nothing is thrown away. */
const COLUMN_COPY = '_plain_column';

/** The HandoffRecord datasets that can hold plain pay, and where in the payload. */
const TARGETS = [
  ...Object.entries(PAY_INSIDE).map(([dataset, { object, fields }]) => ({ dataset, object, fields })),
  ...Object.entries(PAY_FIELDS).map(([dataset, fields]) => ({ dataset, object: null, fields, person: dataset === 'payroll_check' ? 'employee_name' : null })),
];

/** A reason to stop that is safe to print. */
class Stop extends Error {}

const keyOf = (env) => {
  const key = Buffer.from(env.RESTRICTED_DATA_KEY || '', 'base64');
  return key.length === 32 ? key : null;
};
const keyIdOf = (key) => crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
const noNulls = (value) => Object.fromEntries(Object.entries(value || {}).filter(([, v]) => v != null));
const same = (a, b) => payAmounts.canonical(noNulls(a)) === payAmounts.canonical(noNulls(b));
const total = (counts) => Object.values(counts).reduce((sum, n) => sum + n, 0);

/** The decrypted value, or undefined when this key does not open the row. */
function tryOpen(key, dataset, row) {
  try {
    return payAmounts.open(key, row, dataset);
  } catch {
    return undefined;
  }
}

/**
 * Seals `items` ([{ recordKey, personKey, value }]) in app.pay_amounts, then reads every one back and compares.
 * A row already sealed with the same value is left as it is. Returns how many rows were written.
 */
async function sealAndReadBack(tx, key, items, what) {
  const keyId = keyIdOf(key);
  const keys = items.map((item) => item.recordKey);
  const stored = new Map((await tx.sealed(PAY, keys)).map((row) => [row.recordKey, row]));
  const create = [];
  for (const item of items) {
    const row = stored.get(item.recordKey);
    if (!row) {
      create.push({ dataset: PAY, recordKey: item.recordKey, keyId, personKey: item.personKey ?? null, ...payAmounts.seal(key, item.recordKey, item.value) });
      continue;
    }
    const value = row.keyId === keyId ? tryOpen(key, PAY, row) : undefined;
    if (value === undefined) throw new Stop(`${what}: a sealed row of this batch cannot be opened with the key in the environment`);
    if (!same(value, item.value)) throw new Stop(`${what}: a sealed copy differs from the plain copy`);
  }
  if (create.length) await tx.createSealed(create);
  const back = new Map((await tx.sealed(PAY, keys)).map((row) => [row.recordKey, row]));
  for (const item of items) {
    const row = back.get(item.recordKey);
    const value = row && row.keyId === keyId ? tryOpen(key, PAY, row) : undefined;
    if (value === undefined || !same(value, item.value)) throw new Stop(`${what}: a sealed row read back from the database is not the same as the plain value`);
  }
  return create.length;
}

/** The plain pay values of one Employee row, as keys of its encrypted edits row. */
function employeePay(row) {
  const out = {};
  if (row.payRate != null) {
    const typed = !row.code.startsWith('PAY-') || (Array.isArray(row.payHistory) && row.payHistory.length > 0);
    out[typed ? 'pay_rate' : 'pay_rate_from_checks'] = String(row.payRate);
  }
  if (employeeEdits.hasAmounts(row.payHistory)) out.pay_history_amounts = JSON.stringify(row.payHistory);
  return out;
}

/** Employee pay goes into the person's edits row beside what is already there. Returns how many rows were written. */
async function sealEmployees(tx, key, rows) {
  const keyId = keyIdOf(key);
  const codes = rows.map((row) => row.code);
  const stored = new Map((await tx.sealed(EDITS, codes)).map((row) => [row.recordKey, row]));
  const held = (value, field, plain) => value[field] === plain || value[field + COLUMN_COPY] === plain;
  let written = 0;
  for (const row of rows) {
    const existing = stored.get(row.code);
    const current = existing ? (existing.keyId === keyId ? tryOpen(key, EDITS, existing) : undefined) : {};
    if (current === undefined) throw new Stop('Employee pay: a sealed row of this batch cannot be opened with the key in the environment');
    const next = { ...current };
    const pay = Object.entries(employeePay(row));
    if (!pay.length) throw new Stop('Employee pay: a row was picked that holds no pay value to seal');
    for (const [field, plain] of pay) {
      if (held(current, field, plain)) continue;
      // A value typed in the app since is newer and stays; the column's own value is kept beside it.
      next[field in current ? field + COLUMN_COPY : field] = plain;
    }
    if (payAmounts.canonical(next) === payAmounts.canonical(current)) continue;
    await tx.putSealed({ dataset: EDITS, recordKey: row.code, keyId, personKey: row.displayName ?? null, ...payAmounts.seal(key, row.code, next, EDITS) }, Boolean(existing));
    written += 1;
  }
  const back = new Map((await tx.sealed(EDITS, codes)).map((row) => [row.recordKey, row]));
  for (const row of rows) {
    const sealedRow = back.get(row.code);
    const value = sealedRow && sealedRow.keyId === keyId ? tryOpen(key, EDITS, sealedRow) : undefined;
    const plain = Object.entries(employeePay(row));
    if (value === undefined || !plain.every(([field, v]) => held(value, field, v))) {
      throw new Stop('Employee pay: a sealed row read back from the database does not hold the plain value');
    }
  }
  return written;
}

/** Every sealed row must carry this key's id, and a sample must open. */
async function checkKey(db, key) {
  const keyId = keyIdOf(key);
  const groups = await db.keyGroups();
  const other = groups.filter((group) => group.keyId !== keyId).reduce((sum, group) => sum + group.n, 0);
  if (other) throw new Stop(`${other} sealed rows were written with another key than the one in the environment. Nothing was sealed or stripped`);
  const sample = await db.sampleSealed();
  const closed = sample.filter((row) => tryOpen(key, row.dataset, row) === undefined).length;
  if (closed) throw new Stop(`${closed} of ${sample.length} sampled sealed rows cannot be opened with the key in the environment. Nothing was sealed or stripped`);
  return sample.length;
}

/** Amounts that are in the repo files but neither plain nor sealed in this database: [{ recordKey, personKey, value }]. */
async function onlyInFiles(db, files) {
  const missing = new Map();
  for (const { dataset } of TARGETS) {
    const keys = await db.unsealedKeys(dataset);
    if (keys.length) missing.set(dataset, new Set(keys));
  }
  if (!missing.size) return [];
  const seen = new Set();
  const items = [];
  // The first row of a key is the one the loaders store.
  for (const source of files([...missing.keys()])) {
    const recordKey = `${source.dataset}|${source.key}`;
    if (!missing.get(source.dataset)?.has(source.key) || seen.has(recordKey)) continue;
    seen.add(recordKey);
    items.push({ recordKey, personKey: source.personKey ?? null, value: source.value });
  }
  return items;
}

/**
 * The whole step. `db` is prismaStore(prisma) (an in-memory one in the tests), `files` gives the repo rows.
 * Resolves with counts, or rejects: with a Stop when it decided to stop, with the database's error otherwise.
 */
async function run({ db, env = process.env, log = console.log, files = payAmounts.sources }) {
  const key = keyOf(env);
  const before = await db.plainCounts();
  const plain = total(before.rows);
  log(`Pay sealing: ${plain} rows with plain pay (${JSON.stringify(before.rows)})`);

  if (!key) {
    const given = env.RESTRICTED_DATA_KEY ? 'is not a 32-byte base64 key' : 'is not set';
    if (plain) throw new Stop(`RESTRICTED_DATA_KEY ${given} and ${plain} rows hold plain pay. Nothing was sealed or stripped; the screens keep reading the plain copy. Set the key and restart`);
    const waiting = (await onlyInFiles(db, files)).length;
    if (waiting) throw new Stop(`RESTRICTED_DATA_KEY ${given}. This database holds no plain pay, and ${waiting} amounts of the client's files are not sealed in it: they are only in the repo files and show as not available. Set the key and restart to seal them`);
    log('Pay sealing: nothing to do, no plain pay and nothing waiting in the files');
    return { plainBefore: 0, plainLeft: 0 };
  }

  const sampled = await checkKey(db, key);
  log(sampled ? `Pay sealing: the key opens the ${sampled} sealed rows sampled` : 'Pay sealing: no sealed rows yet to check the key against');
  if (before.limitBytes && before.databaseBytes + before.rewriteBytes > before.limitBytes * 0.85) {
    throw new Stop(`not enough room: the rewrite needs about ${Math.ceil(before.rewriteBytes / 1048576)} MB and would take the database past 85% of ${Math.round(before.limitBytes / 1048576)} MB. Nothing was sealed or stripped`);
  }

  const counts = { plainBefore: plain, sealed: 0, stripped: 0, fromFiles: 0 };
  const rewritten = new Set();
  for (const target of TARGETS) {
    for (let after = '', size = BATCH; size === BATCH; ) {
      const batch = await db.transaction(async (tx) => {
        const rows = await tx.lockPlain(target, after, BATCH);
        if (!rows.length) return rows;
        const items = rows.map((row) => ({ recordKey: `${target.dataset}|${row.recordKey}`, personKey: row.personKey, value: row.plain }));
        counts.sealed += await sealAndReadBack(tx, key, items, target.dataset);
        const stripped = await tx.stripPlain(target, rows.map((row) => row.recordKey));
        if (stripped !== rows.length) throw new Stop(`${target.dataset}: ${rows.length} rows were to be stripped and the database changed ${stripped}`);
        return rows;
      });
      size = batch.length;
      if (size) {
        after = batch[size - 1].recordKey;
        counts.stripped += size;
        rewritten.add('HandoffRecord');
      }
    }
  }

  for (let size = BATCH; size === BATCH; ) {
    size = await db.transaction(async (tx) => {
      const rows = await tx.lockCycles(BATCH);
      if (!rows.length) return 0;
      if (rows.some((row) => !row.recordKey)) throw new Stop('PayCycle: a cycle with a total has no client pay cycle row to seal it under');
      const items = rows.map((row) => ({ recordKey: `supp_pay_cycles|${row.recordKey}`, personKey: null, value: { totalAmount: Number(row.amount) } }));
      counts.sealed += await sealAndReadBack(tx, key, items, 'PayCycle');
      const stripped = await tx.stripCycles(rows.map((row) => row.code));
      if (stripped !== rows.length) throw new Stop(`PayCycle: ${rows.length} rows were to be stripped and the database changed ${stripped}`);
      return rows.length;
    });
    if (size) {
      counts.stripped += size;
      rewritten.add('PayCycle');
    }
  }

  for (let size = BATCH; size === BATCH; ) {
    size = await db.transaction(async (tx) => {
      const rows = await tx.lockEmployees(BATCH);
      if (!rows.length) return 0;
      counts.sealed += await sealEmployees(tx, key, rows);
      const stripped = await tx.stripEmployees(rows.map((row) => row.id));
      if (stripped !== rows.length) throw new Stop(`Employee: ${rows.length} rows were to be stripped and the database changed ${stripped}`);
      return rows.length;
    });
    if (size) {
      counts.stripped += size;
      rewritten.add('Employee');
    }
  }

  // A database loaded with these fields already left out: seal them from the repo files.
  const waiting = await onlyInFiles(db, files);
  for (let i = 0; i < waiting.length; i += BATCH) {
    const items = waiting.slice(i, i + BATCH);
    counts.fromFiles += await db.transaction((tx) => sealAndReadBack(tx, key, items, 'repo files'));
  }

  counts.plainLeft = total((await db.plainCounts()).rows);
  if (counts.plainLeft) throw new Stop(`${counts.plainLeft} rows still hold plain pay after the run`);
  for (const table of rewritten) {
    await db.vacuum(table).catch((error) => log(`Pay sealing: VACUUM of ${table} did not finish (${error.code || error.name}); autovacuum will do it`));
  }
  log(`Pay sealing: done ${JSON.stringify(counts)}`);
  return counts;
}

const HISTORY_HAS_AMOUNTS = `EXISTS (
  SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(e."payHistory") = 'array' THEN e."payHistory" ELSE '[]'::jsonb END) h
  WHERE jsonb_typeof(h) = 'object' AND (COALESCE(h->'from', 'null'::jsonb) <> 'null'::jsonb OR COALESCE(h->'to', 'null'::jsonb) <> 'null'::jsonb OR h->>'label' ~ '\\$\\s*[0-9]'))`;
const EMPLOYEE_PLAIN = `(e."payRate" IS NOT NULL OR ${HISTORY_HAS_AMOUNTS})`;
const holder = (target) => (target.object ? `payload->'${target.object}'` : 'payload');
const SEALED_COLUMNS = { dataset: true, recordKey: true, keyId: true, iv: true, tag: true, data: true };

/** The database side of the step. Every statement names its columns: no payload leaves the database. */
function prismaStore(prisma, env = process.env) {
  const on = (client) => ({
    sealed: (dataset, recordKeys) => client.restrictedRecord.findMany({ where: { dataset, recordKey: { in: recordKeys } }, select: SEALED_COLUMNS }),
    createSealed: (rows) => client.restrictedRecord.createMany({ data: rows }),
    putSealed: ({ dataset, recordKey, ...sealed }, exists) =>
      exists
        ? client.restrictedRecord.update({ where: { dataset_recordKey: { dataset, recordKey } }, data: sealed })
        : client.restrictedRecord.create({ data: { dataset, recordKey, ...sealed } }),
    // FOR UPDATE: nothing else can change these rows between the comparison and the strip.
    lockPlain: (target, after, limit) =>
      client.$queryRawUnsafe(
        `SELECT "recordKey", ${target.person ? `payload->>'${target.person}'` : 'NULL'} AS "personKey",
           (SELECT COALESCE(jsonb_object_agg(f, ${holder(target)}->f), '{}'::jsonb) FROM unnest($2::text[]) f WHERE ${holder(target)} ? f) AS plain
         FROM "HandoffRecord"
         WHERE dataset = $1 AND jsonb_typeof(${holder(target)}) = 'object' AND ${holder(target)} ?| $2::text[] AND "recordKey" > $3
         ORDER BY "recordKey" LIMIT ${limit} FOR UPDATE`,
        target.dataset, target.fields, after,
      ),
    stripPlain: (target, recordKeys) =>
      client.$executeRawUnsafe(
        `UPDATE "HandoffRecord" SET payload = ${target.object ? `jsonb_set(payload, '{${target.object}}', (${holder(target)}) - $2::text[])` : 'payload - $2::text[]'}
         WHERE dataset = $1 AND "recordKey" = ANY($3::text[])`,
        target.dataset, target.fields, recordKeys,
      ),
    lockCycles: (limit) =>
      client.$queryRawUnsafe(
        `SELECT c.code, c."totalAmount"::text AS amount,
           (SELECT min(h."recordKey") FROM "HandoffRecord" h WHERE h.dataset = 'supp_pay_cycles' AND h.payload->>'code' = c.code) AS "recordKey"
         FROM "PayCycle" c WHERE c."totalAmount" IS NOT NULL ORDER BY c.code LIMIT ${limit} FOR UPDATE OF c`,
      ),
    stripCycles: (codes) =>
      client.$executeRawUnsafe(`UPDATE "PayCycle" SET "totalAmount" = NULL, "updatedAt" = now() WHERE code = ANY($1::text[]) AND "totalAmount" IS NOT NULL`, codes),
    lockEmployees: (limit) =>
      client.$queryRawUnsafe(
        `SELECT e.id, e.code, e."displayName", e."payRate"::text AS "payRate", e."payHistory"
         FROM "Employee" e WHERE ${EMPLOYEE_PLAIN} ORDER BY e.id LIMIT ${limit} FOR UPDATE OF e`,
      ),
    // The change log keeps when and by whom, as the app writes it (employees.service.ts), without the amounts.
    stripEmployees: (ids) =>
      client.$executeRawUnsafe(
        `UPDATE "Employee" e SET "payRate" = NULL,
           "payHistory" = CASE WHEN ${HISTORY_HAS_AMOUNTS}
             THEN (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', h->'id', 'date', h->'date', 'by', h->'by', 'label', 'Pay rate changed')), '[]'::jsonb)
                   FROM jsonb_array_elements(e."payHistory") h)
             ELSE e."payHistory" END,
           "updatedAt" = now()
         WHERE e.id = ANY($1::text[])`,
        ids,
      ),
  });
  return {
    ...on(prisma),
    transaction: (work) => prisma.$transaction((tx) => work(on(tx)), { maxWait: 15000, timeout: 120000 }),
    keyGroups: () => prisma.$queryRawUnsafe(`SELECT "keyId", count(*)::int AS n FROM "RestrictedRecord" GROUP BY 1`),
    // One row of each dataset, and a few more of the pay rows.
    sampleSealed: async () => [
      ...(await prisma.$queryRawUnsafe(`SELECT DISTINCT ON (dataset) dataset, "recordKey", "keyId", iv, tag, data FROM "RestrictedRecord" ORDER BY dataset, "recordKey"`)),
      ...(await prisma.restrictedRecord.findMany({ where: { dataset: { in: [PAY, EDITS] } }, select: SEALED_COLUMNS, orderBy: { recordKey: 'desc' }, take: 20 })),
    ],
    /** rows: plain pay left, by place. rewriteBytes: what stripping them writes again, plus the sealed rows. */
    plainCounts: async () => {
      const rows = {};
      let rewriteBytes = 0;
      for (const target of TARGETS) {
        const [found] = await prisma.$queryRawUnsafe(
          `SELECT count(*)::int AS n, COALESCE(sum(pg_column_size(payload)), 0)::float8 AS bytes FROM "HandoffRecord"
           WHERE dataset = $1 AND jsonb_typeof(${holder(target)}) = 'object' AND ${holder(target)} ?| $2::text[]`,
          target.dataset, target.fields,
        );
        rows[`HandoffRecord ${target.dataset}`] = found.n;
        rewriteBytes += found.bytes + found.n * 600;
      }
      const [cycles] = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "PayCycle" WHERE "totalAmount" IS NOT NULL`);
      const [people] = await prisma.$queryRawUnsafe(
        `SELECT count(*) FILTER (WHERE e."payRate" IS NOT NULL)::int AS rate, count(*) FILTER (WHERE ${HISTORY_HAS_AMOUNTS})::int AS history FROM "Employee" e`,
      );
      Object.assign(rows, { 'PayCycle.totalAmount': cycles.n, 'Employee.payRate': people.rate, 'Employee.payHistory': people.history });
      const [size] = await prisma.$queryRawUnsafe(`SELECT pg_database_size(current_database())::float8 AS bytes`);
      // Render's smallest database is 1 GB; elsewhere there is no limit unless one is given.
      const limitMb = Number(env.DATABASE_SIZE_LIMIT_MB) || (env.RENDER ? 1024 : 0);
      return { rows, rewriteBytes, databaseBytes: size.bytes, limitBytes: limitMb * 1048576 };
    },
    /** Record keys of a dataset's rows that have no plain pay and no sealed row. */
    unsealedKeys: async (dataset) => {
      const target = TARGETS.find((t) => t.dataset === dataset);
      const found = await prisma.$queryRawUnsafe(
        `SELECT h."recordKey" FROM "HandoffRecord" h
         WHERE h.dataset = $1 AND NOT (jsonb_typeof(${holder(target)}) = 'object' AND ${holder(target)} ?| $2::text[])
           AND NOT EXISTS (SELECT 1 FROM "RestrictedRecord" r WHERE r.dataset = $3 AND r."recordKey" = $1 || '|' || h."recordKey")`,
        dataset, target.fields, PAY,
      );
      return found.map((row) => row.recordKey);
    },
    // Plain VACUUM: it takes no lock that blocks reads or writes, and cannot run inside a transaction.
    vacuum: (table) => prisma.$executeRawUnsafe(`VACUUM "${table}"`),
  };
}

async function main() {
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient({ log: [] });
  try {
    await run({ db: prismaStore(prisma) });
  } finally {
    await prisma.$disconnect();
  }
}

/** Database errors can quote a row or the address: only their code is shown. */
const safeMessage = (error) => (error instanceof Stop ? error.message : `database error ${error?.meta?.code ?? error?.code ?? error?.name ?? 'unknown'}`);

if (require.main === module) {
  main().catch((error) => {
    console.error(`Pay sealing STOPPED: ${safeMessage(error)}`);
    process.exitCode = 1;
  });
}

module.exports = { run, prismaStore, Stop, TARGETS, PAY, EDITS, COLUMN_COPY, keyOf, keyIdOf, tryOpen, employeePay, safeMessage };
