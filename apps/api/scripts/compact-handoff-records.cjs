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
 * If it stops half way, run it again: it starts over with TRUNCATE.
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

async function main() {
  const prisma = new PrismaClient();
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
        await handoff.insertRecords(prisma, dataset, handoff.RAW[dataset].rows(data));
        console.log(`${dataset} written`);
      }
    }
    await links.checkEncoding(prisma);
    await links.loadReferenceFiles(prisma, root, {});
    console.log('Reference files written');
    await supplement.checkEncoding(prisma);
    const files = fs.readdirSync(supplementDir).filter((f) => f.endsWith('.json.gz')).sort();
    const counts = await supplement.loadTables(prisma, supplementDir, files);
    console.log(`${Object.keys(counts).length} supplement tables written`);

    await prisma.$executeRawUnsafe('VACUUM ANALYZE public."HandoffRecord"');
    await prisma.$executeRawUnsafe('VACUUM ANALYZE public."RestrictedRecord"');
    const after = await sizes(prisma);
    report('After', after);
    console.log(`Freed ${mb(Number(before.total) - Number(after.total))}. Restart the API now.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('Compaction failed:', error.message);
  process.exitCode = 1;
});
