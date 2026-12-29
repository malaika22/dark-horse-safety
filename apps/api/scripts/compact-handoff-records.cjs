/**
 * One-time compaction of HandoffRecord: empties the table and writes it again from the repo files, with the
 * datasets and fields no code reads left out (handoff-trim.cjs).
 *
 * HandoffRecord holds only the client's raw files (no app writes it), so it can be rebuilt from them. Postgres
 * keeps the space of deleted and replaced rows for itself; TRUNCATE gives the whole file back to the disk at once
 * and writes almost no WAL, so it works on a nearly full disk where VACUUM FULL can't. The rows are then written by
 * the loaders' own code (same datasets and keys), one dataset at a time in small batches. Only HandoffRecord is
 * written: the app tables and the HandoffLoad markers are left as they are, so the startup loaders still see their
 * versions as loaded. Ends with VACUUM ANALYZE on RestrictedRecord.
 *
 * Run it with the API stopped or with LOAD_HANDOFF=false set on it (so no loader writes at the same time), then
 * restart the API (screens cache some HandoffRecord ids in memory). It writes about as much WAL as the rebuilt table
 * (~270 MB), which Postgres recycles at its next checkpoints.
 *
 *   node scripts/compact-handoff-records.cjs                               # dry run: sizes and the plan
 *   node scripts/compact-handoff-records.cjs --apply --confirm=<database>  # does it
 *
 * A dropped connection (long runs from a laptop to Render) is retried: the failed call runs again on a fresh
 * connection, up to 5 times. Every write here is idempotent (createMany skipDuplicates, INSERT ... ON CONFLICT,
 * deletes by key), so a batch that did land before the drop isn't written twice. A connection that stalls without
 * closing (the server stops acknowledging) counts as dropped after 2 minutes with no answer; the URL also gets
 * socket_timeout=60 and connect_timeout=30 unless it sets its own.
 * If it stops half way anyway, run it again: it starts over with TRUNCATE.
 */
const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');
const handoff = require('./load-handoff.cjs');
const links = require('./load-handoff-links.cjs');
const media = require('./load-handoff-media-ties.cjs');
const supplement = require('./load-supplement.cjs');
const { DROP_DATASETS } = require('./handoff-trim.cjs');

const apply = process.argv.includes('--apply');
const confirm = (process.argv.find((arg) => arg.startsWith('--confirm=')) || '').slice('--confirm='.length);
const mb = (bytes) => `${(Number(bytes) / 1048576).toFixed(1)} MB`;

const DROPPED_CODES = new Set(['P1001', 'P1002', 'P1008', 'P1017', 'P2024', 'STALLED']);
const DROPPED = /closed the connection|timed out|socket timeout|terminating connection|connection (closed|reset|refused|terminated)|ECONNRESET|kind: Closed|Can't reach database/i;
const RETRIES = 5;

/** The database URL with a socket and connect timeout, unless it sets its own. */
function withTimeouts(url) {
  const parsed = new URL(url);
  if (!parsed.searchParams.has('socket_timeout')) parsed.searchParams.set('socket_timeout', '60');
  if (!parsed.searchParams.has('connect_timeout')) parsed.searchParams.set('connect_timeout', '30');
  return parsed.toString();
}

/**
 * A client whose HandoffRecord and raw calls are retried on a fresh client after a dropped or stalled connection.
 * Prisma's socket_timeout doesn't cover every wait (a statement blocked before it runs, a send the server never
 * acknowledges), so a call with no answer in `stallMs` counts as stalled too. Only this script uses it; the startup
 * loaders keep their plain client.
 */
function retrying(connect, { wait = (attempt) => 2000 * attempt, stallMs = 120_000 } = {}) {
  let client = connect();
  const again = async (run) => {
    for (let attempt = 1; ; attempt++) {
      let timer;
      const stalled = new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error(`no answer in ${stallMs / 1000}s`), { code: 'STALLED' })), stallMs);
      });
      try {
        return await Promise.race([run(client), stalled]);
      } catch (error) {
        if (attempt >= RETRIES || !(DROPPED_CODES.has(error.code) || DROPPED.test(String(error.message)))) throw error;
        console.log(`  Connection lost (${error.code || String(error.message).trim().split('\n').pop().replace(/`[^`]*`/g, 'its address')}); reconnecting, try ${attempt + 1} of ${RETRIES}`);
        // A new client, so a new pool; the old one isn't waited on, as a stalled socket may never close.
        const old = client;
        client = connect();
        old.$disconnect().catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, wait(attempt)));
      } finally {
        clearTimeout(timer);
      }
    }
  };
  const RAW = ['$queryRaw', '$queryRawUnsafe', '$executeRaw', '$executeRawUnsafe'];
  return new Proxy({}, {
    get(_, prop) {
      if (prop === '$client') return client; // the current client, for a call that shouldn't be retried
      if (RAW.includes(prop)) return (...args) => again((c) => c[prop](...args));
      if (prop === 'handoffRecord') return new Proxy({}, { get: (__, op) => (...args) => again((c) => c.handoffRecord[op](...args)) });
      // Anything else (other models, $disconnect) goes to the current client as it is, without retries.
      const value = client[prop];
      return typeof value === 'function' ? value.bind(client) : value;
    },
  });
}

async function sizes(prisma) {
  const [row] = await prisma.$queryRawUnsafe(`
    SELECT current_database() AS db, pg_database_size(current_database()) AS total,
      pg_total_relation_size('public."HandoffRecord"') AS handoff, pg_indexes_size('public."HandoffRecord"') AS handoff_indexes,
      pg_total_relation_size('public."RestrictedRecord"') AS restricted,
      (SELECT count(*) FROM public."HandoffRecord") AS rows`);
  return row;
}

function report(label, row) {
  console.log(`${label}: database ${row.db} ${mb(row.total)}; HandoffRecord ${mb(row.handoff)} (indexes ${mb(row.handoff_indexes)}, ${row.rows} rows); RestrictedRecord ${mb(row.restricted)}`);
}

const started = Date.now();
const progress = (line) => console.log(`[${Math.round((Date.now() - started) / 1000)}s] ${line}`);

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set.');
  const datasourceUrl = withTimeouts(process.env.DATABASE_URL);
  const prisma = retrying(() => new PrismaClient({ datasourceUrl }));
  try {
    const before = await sizes(prisma);
    report('Before', before);
    const markers = await prisma.handoffLoad.findMany({ select: { id: true, version: true } });
    for (const marker of markers) console.log(`  HandoffLoad ${marker.id}: ${marker.version}`);
    if (!markers.some((marker) => marker.id === 'handoff')) {
      throw new Error('The handoff was never loaded here (no HandoffLoad "handoff"); let the startup loaders run first.');
    }
    const supplementMarker = markers.find((marker) => marker.id === 'supplement');
    if (supplementMarker?.version !== supplement.VERSION) {
      console.log(`  Supplement marker is ${supplementMarker?.version ?? 'missing'}, not ${supplement.VERSION}: the next start loads it`
        + ' again, which now writes only changed rows (about none after this) and runs its link steps.');
    }
    const root = handoff.handoffDir();
    const mediaFile = media.mediaFile();
    const supplementDir = path.join(__dirname, '..', 'data', 'supplement');
    if (!root || !mediaFile || !fs.existsSync(supplementDir)) throw new Error('Handoff or supplement files not found.');
    console.log(`Plan: TRUNCATE HandoffRecord, write media ties, ${Object.keys(handoff.RAW).length} seed datasets, the name and`
      + ' pricing reference files and the supplement tables from the repo, then VACUUM ANALYZE RestrictedRecord.');
    if (!apply) {
      console.log('Dry run. Add --apply --confirm=<database name> to do it.');
      return;
    }
    if (confirm !== before.db) throw new Error(`--confirm=${confirm || '<missing>'} does not match the database ${before.db}.`);

    progress('TRUNCATE HandoffRecord');
    await prisma.$executeRawUnsafe('TRUNCATE TABLE public."HandoffRecord"');
    console.log('Truncated', mb((await sizes(prisma)).total));

    // Same order as the startup loaders (main.ts), so the first writer of a key wins as it does there.
    await media.loadMediaTies(prisma, mediaFile);
    await handoff.checkEncoding(prisma);
    const byFile = new Map();
    for (const [dataset, { file }] of Object.entries(handoff.RAW)) {
      if (!DROP_DATASETS.has(dataset)) byFile.set(file, [...(byFile.get(file) || []), dataset]);
    }
    for (const [file, datasets] of byFile) {
      if (!fs.existsSync(path.join(root, file))) continue;
      const data = handoff.readJson(root, file);
      for (const dataset of datasets) {
        const rows = handoff.RAW[dataset].rows(data);
        progress(`${dataset}: writing ${rows.length} rows`);
        await handoff.insertRecords(prisma, dataset, rows);
      }
    }
    await links.checkEncoding(prisma);
    progress('name and pricing reference files: writing');
    await links.loadReferenceFiles(prisma, root, {});
    await supplement.checkEncoding(prisma);
    const files = fs.readdirSync(supplementDir).filter((f) => f.endsWith('.json.gz')).sort();
    const counts = {};
    // One table at a time, so each gets a progress line before its rows go in.
    for (const name of [...new Set(files.map((f) => f.split('.')[0]))]) {
      if (DROP_DATASETS.has(`supp_${name}`)) continue;
      progress(`supp_${name}: writing`);
      Object.assign(counts, await supplement.loadTables(prisma, supplementDir, files.filter((f) => f.split('.')[0] === name)));
    }
    console.log(`${Object.keys(counts).length} supplement tables written`);

    progress('VACUUM ANALYZE');
    // The rows are all in by now, so a VACUUM that times out is reported, not retried; autovacuum gets to it later.
    for (const table of ['HandoffRecord', 'RestrictedRecord']) {
      await prisma.$client.$executeRawUnsafe(`VACUUM ANALYZE public."${table}"`)
        .catch((error) => console.log(`  VACUUM ANALYZE ${table} did not finish (${error.code || error.message}); autovacuum will do it.`));
    }
    const after = await sizes(prisma);
    report('After', after);
    console.log(`Freed ${mb(Number(before.total) - Number(after.total))}. Restart the API now.`);
  } finally {
    await prisma.$disconnect();
  }
}

module.exports = { retrying, withTimeouts };

if (require.main === module) {
  main()
    .catch((error) => {
      console.error('Compaction failed:', error.message);
      process.exitCode = 1;
    })
    // A client left behind on a stalled socket can keep Node alive; exit anyway once the work is done.
    .finally(() => setTimeout(() => process.exit(), 2000).unref());
}
