/**
 * Proves the client's imported rows have not changed: a row count and a checksum for each table and HandoffRecord
 * dataset listed in history-fingerprint.config.cjs. Take one, do the work, compare.
 *
 * It only reads. The connection itself is opened read-only (Postgres refuses any write on it), and each query reads
 * at most BATCH rows by primary key, on its own, with a time limit, so it holds no lock other work waits for. Postgres
 * makes the hashes: no row contents reach this script. It prints table names, counts and hashes only.
 *
 * On the live database, from apps/api (paste the address when it waits; it is not shown or kept in the history):
 *
 *   read -rs DATABASE_URL; export DATABASE_URL
 *   node --max-old-space-size=128 scripts/history-fingerprint.cjs --out ~/fingerprint-before.json
 *   node --max-old-space-size=128 scripts/history-fingerprint.cjs --compare ~/fingerprint-before.json
 *   unset DATABASE_URL
 *
 * --compare exits with 1 when a table differs. Compare runs of one database only: row ids differ between databases.
 *
 * Pay: scripts/seal-pay.cjs removes the pay fields from the plain rows, so those tables do change. Each is hashed
 * twice, as it is and "without pay" (config: withoutPay). A table whose only difference is its pay is listed under
 * PAY SEALED and is not a fault: without the pay fields its rows are identical before and after. For that proof the
 * "before" file must come from this version of the script.
 */
const { createHash } = require('crypto');
const fs = require('fs');
// Read before Prisma loads: it fills a missing DATABASE_URL from .env, which would silently pick another database.
const givenUrl = process.env.DATABASE_URL;
const { PrismaClient } = require('@prisma/client');
const { retrying, withTimeouts } = require('./compact-handoff-records.cjs');
const config = require('./history-fingerprint.config.cjs');

const BATCH = 1000;

/** The address with every connection read-only and time-limited. */
function readOnlyUrl(url) {
  const parsed = new URL(withTimeouts(url));
  const options = '-c default_transaction_read_only=on -c statement_timeout=45000 -c lock_timeout=5000';
  parsed.searchParams.set('options', [parsed.searchParams.get('options'), options].filter(Boolean).join(' '));
  parsed.searchParams.set('connection_limit', '1');
  return parsed.toString();
}

/**
 * Count and checksum of the rows `history` accepts. Each row's md5 gives two 60-bit numbers; their sums do not depend
 * on the order of the rows.
 */
async function hashRows(db, { table, key, columns, history, where = 'true', params = [], hashed = columns.map((c) => `t."${c}"`) }) {
  const page = (operator) => `
    SELECT count(*)::int AS scanned, max(k) AS last, count(*) FILTER (WHERE h)::int AS rows,
      COALESCE(sum(('x' || substr(m, 1, 15))::bit(60)::bigint) FILTER (WHERE h), 0)::text AS a,
      COALESCE(sum(('x' || substr(m, 16, 15))::bit(60)::bigint) FILTER (WHERE h), 0)::text AS b
    FROM (
      SELECT t."${key}" AS k, (${history}) AS h, md5(row_to_json(ROW(${hashed.join(', ')}))::text) AS m
      FROM (SELECT * FROM "${table}" WHERE ${where} AND "${key}" ${operator} $1 ORDER BY "${key}" LIMIT ${BATCH}) t
    ) hashed`;
  let [last, scanned, rows, a, b] = ['', 0, 0, 0n, 0n];
  for (let size = BATCH; size === BATCH; ) {
    const [batch] = await db.$queryRawUnsafe(page(scanned ? '>' : '>='), last, ...params);
    size = batch.scanned;
    last = batch.last;
    scanned += size;
    rows += batch.rows;
    a += BigInt(batch.a);
    b += BigInt(batch.b);
  }
  const checksum = createHash('sha256').update(`${rows}:${a}:${b}`).digest('hex').slice(0, 32);
  return { rows, checksum, other: scanned - rows };
}

const hashTable = (db, name, table = config.tables[name]) => hashRows(db, { table: name, ...table });

/** `payload`: the SQL hashed in place of the payload column. */
const hashDataset = (db, dataset, payload = 't."payload"') =>
  hashRows(db, {
    table: 'HandoffRecord',
    key: 'recordKey',
    columns: ['dataset', 'recordKey', 'payload'], // a rebuilt row gets a new id and createdAt
    hashed: ['t."dataset"', 't."recordKey"', payload],
    history: `t."recordKey" !~ '^QA-'`,
    where: 'dataset = $2',
    params: [dataset],
  });

/** The payload with its pay fields taken out, in SQL. The names come from the config, never from a row. */
function payloadWithoutPay({ object, fields }) {
  const names = `ARRAY[${fields.map((field) => `'${field.replace(/[^A-Za-z0-9_]/g, '')}'`).join(', ')}]`;
  if (!object) return `t."payload" - ${names}`;
  const inner = `t."payload"->'${object.replace(/[^A-Za-z0-9_]/g, '')}'`;
  return `CASE WHEN jsonb_typeof(${inner}) = 'object' THEN jsonb_set(t."payload", '{${object.replace(/[^A-Za-z0-9_]/g, '')}}', (${inner}) - ${names}) ELSE t."payload" END`;
}

/** The tables and datasets that can hold pay, hashed without it: { name: { rows, checksum } }. */
async function hashWithoutPay(db) {
  const out = {};
  for (const [name, pay] of Object.entries(config.withoutPay.tables)) {
    const table = config.tables[name];
    const { rows, checksum } = await hashRows(db, { table: name, ...table, columns: table.columns.filter((column) => !pay.includes(column)) });
    out[name] = { rows, checksum };
  }
  for (const [dataset, pay] of Object.entries(config.withoutPay.datasets)) {
    const { rows, checksum } = await hashDataset(db, dataset, payloadWithoutPay(pay));
    out[`HandoffRecord ${dataset}`] = { rows, checksum };
  }
  return out;
}

/** What the database has that the config does not name, and the other way round. */
async function checkConfig(db) {
  const found = await db.$queryRawUnsafe(`
    SELECT c.relname::text AS name, array_agg(a.attname::text ORDER BY a.attnum) AS columns
    FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    WHERE c.relnamespace = current_schema()::regnamespace AND c.relkind IN ('r', 'p') GROUP BY 1 ORDER BY 1`);
  const datasets = await db.$queryRawUnsafe('SELECT DISTINCT dataset FROM "HandoffRecord" ORDER BY 1');
  const columnsOf = new Map(found.map((row) => [row.name, row.columns]));
  const missing = Object.entries(config.tables).flatMap(([name, table]) =>
    table.columns.filter((column) => !columnsOf.get(name)?.includes(column)).map((column) => `${name}.${column}`),
  );
  if (missing.length) throw new Error(`In the config but not in this database: ${missing.join(', ')}`);
  return {
    tables: found.map((row) => row.name).filter((name) => name !== 'HandoffRecord' && !config.tables[name] && !config.appTables.includes(name)),
    datasets: datasets.map((row) => row.dataset).filter((name) => !config.datasets.includes(name)),
    columns: Object.entries(config.tables).flatMap(([name, table]) =>
      columnsOf.get(name).filter((column) => !table.columns.includes(column) && !table.ignored.includes(column)).map((column) => `${name}.${column}`),
    ),
  };
}

/** Everything, in a fixed order and with nothing that changes from run to run. */
async function fingerprint(db, onRow = () => {}) {
  const result = { tables: {}, datasets: {}, notInConfig: await checkConfig(db) };
  const add = (group, name, { rows, checksum, other }) => {
    result[group][name] = { rows, checksum };
    onRow(group, name, { rows, checksum, other });
  };
  for (const name of Object.keys(config.tables)) add('tables', name, await hashTable(db, name));
  for (const name of config.datasets) add('datasets', name, await hashDataset(db, name));
  result.withoutPay = await hashWithoutPay(db);
  for (const [name, hash] of Object.entries(result.withoutPay)) onRow('withoutPay', name, hash);
  return result;
}

/** True when both fingerprints hashed this table or dataset without its pay, and those hashes are the same. */
const samePayAside = (before, after, label) =>
  Boolean(before.withoutPay?.[label]) && before.withoutPay[label].checksum === after.withoutPay?.[label]?.checksum;
const labelOf = (group, name) => (group === 'tables' ? name : `HandoffRecord ${name}`);

/**
 * One line for each table or dataset that is not the same in both. `payOnly` picks the other half instead: those
 * that differ only by the pay fields scripts/seal-pay.cjs removed (see the top of this file).
 */
function differences(before, after, payOnly = false) {
  return ['tables', 'datasets'].flatMap((group) =>
    [...new Set([...Object.keys(before[group]), ...Object.keys(after[group])])]
      .filter((name) => before[group][name]?.checksum !== after[group][name]?.checksum)
      .filter((name) => samePayAside(before, after, labelOf(group, name)) === payOnly)
      .map((name) => {
        const [was, is] = [before, after].map((side) => side[group][name]?.rows ?? 'not taken');
        const living = config.tables[name]?.living && group === 'tables' ? ' (the office may edit these rows)' : '';
        return `${group === 'tables' ? name : `HandoffRecord ${name}`}: ${was === is ? `${is} rows, contents changed` : `rows ${was} -> ${is}`}${living}`;
      }),
  );
}

async function main() {
  const option = (name) => {
    const at = process.argv.indexOf(name);
    if (at < 0) return null;
    if (!process.argv[at + 1]) throw new Error(`${name} needs a file`);
    return process.argv[at + 1];
  };
  const [out, compare] = [option('--out'), option('--compare')];
  const before = compare && JSON.parse(fs.readFileSync(compare, 'utf8'));
  if (!givenUrl) throw new Error('Set DATABASE_URL in this shell first (see the top of this file).');
  const datasourceUrl = readOnlyUrl(givenUrl);
  const db = retrying(() => new PrismaClient({ datasourceUrl, log: [] }));
  const started = Date.now();
  try {
    const [mode] = await db.$queryRawUnsafe(`SELECT current_setting('default_transaction_read_only') AS readonly`);
    if (mode.readonly !== 'on') throw new Error('The connection is not read-only, so nothing was read.');
    const after = await fingerprint(db, (group, name, { rows, checksum, other }) =>
      console.log(`${group === 'datasets' ? `HandoffRecord ${name}` : name}${group === 'withoutPay' ? ' without pay' : ''}: ${rows} rows ${checksum}${other ? ` (${other} other rows are not client history)` : ''}`),
    );
    for (const [kind, names] of Object.entries(after.notInConfig)) if (names.length) console.log(`NOT IN CONFIG, not hashed (${kind}): ${names.join(', ')}`);
    // On macOS and Linux maxRSS is in KB.
    console.log(`Done in ${Math.round((Date.now() - started) / 1000)}s, peak memory ${Math.round(process.resourceUsage().maxRSS / 1024)} MB`);
    if (out) fs.writeFileSync(out, `${JSON.stringify(after, null, 1)}\n`);
    if (before) {
      const changed = differences(before, after);
      const sealed = differences(before, after, true);
      if (sealed.length) console.log(`PAY SEALED (${sealed.length}), expected: these differ only by the pay fields that were removed; without them every row is identical:\n  ${sealed.join('\n  ')}`);
      console.log(changed.length ? `DIFFERENT (${changed.length}):\n  ${changed.join('\n  ')}` : `SAME: every client row is unchanged${sealed.length ? ' apart from the sealed pay' : ''}`);
      if (changed.length) process.exitCode = 1;
    }
  } finally {
    await db.$disconnect();
  }
}

/** Database errors can quote the address or a row: only their code is shown. */
const safeMessage = (error) => (error.clientVersion || error instanceof TypeError ? `database error ${error.meta?.code ?? error.code ?? error.errorCode ?? error.name}` : error.message);

module.exports = { fingerprint, hashTable, hashDataset, differences, readOnlyUrl, safeMessage };

if (require.main === module) {
  main().catch((error) => {
    console.error('Fingerprint failed:', safeMessage(error));
    process.exitCode = 2;
  });
}
