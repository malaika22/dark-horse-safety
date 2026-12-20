/**
 * Load the client's standard supplement (data/supplement/*.json.gz, built by pack-supplement.cjs)
 * into HandoffRecord, one dataset per table: "supp_<table>", recordKey "<source_file>|<source_row>"
 * (or the row's position when a table has no source row). Payloads are the rows exactly as sent.
 * Runs at startup after the handoff loaders; skips itself once this version is loaded.
 *
 *   node scripts/load-supplement.cjs
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { PrismaClient } = require('@prisma/client');

const VERSION = 'v7.11';

/** Same rule as the handoff loaders: UTF8 keeps text as sent (minus NUL); WIN1252 drops what it can't store. */
let latin1Only = false;
function storable(value) {
  if (typeof value === 'string') return latin1Only ? value.replace(/[^\u0000-ÿ]/g, '') : value.replace(/\u0000/g, '');
  if (Array.isArray(value)) return value.map(storable);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[storable(key)] = storable(item);
    return out;
  }
  return value;
}

function recordKeys(rows) {
  const seen = new Map();
  return rows.map((row, index) => {
    const key = row.source_file != null && row.source_row != null ? `${row.source_file}|${row.source_row}` : `#${index}`;
    const n = (seen.get(key) || 0) + 1;
    seen.set(key, n);
    return n === 1 ? key : `${key}|${n}`;
  });
}

async function main() {
  const dir = path.join(__dirname, '..', 'data', 'supplement');
  if (!fs.existsSync(dir)) {
    console.log('No supplement folder, skipping');
    return;
  }
  const prisma = new PrismaClient();
  try {
    const [enc] = await prisma.$queryRaw`SHOW server_encoding`;
    latin1Only = !/UTF8/i.test(String(enc.server_encoding));
    const done = await prisma.handoffLoad.findUnique({ where: { id: 'supplement' } });
    if (done?.version === VERSION) {
      console.log(`Supplement ${VERSION} already loaded`);
      return;
    }
    const counts = {};
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json.gz')).sort()) {
      // One table at a time keeps the heap small on the 512 MB instance.
      const { table, rows } = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, file))).toString('utf8'));
      const dataset = `supp_${table}`;
      const keys = recordKeys(rows);
      for (let i = 0; i < rows.length; i += 200) {
        await prisma.handoffRecord.createMany({
          data: rows.slice(i, i + 200).map((row, j) => ({ dataset, recordKey: storable(keys[i + j]), payload: storable(row) })),
          skipDuplicates: true,
        });
      }
      const stored = await prisma.handoffRecord.count({ where: { dataset } });
      if (stored !== rows.length) throw new Error(`${dataset}: ${stored} stored, ${rows.length} in the file`);
      counts[table] = rows.length;
    }
    await prisma.handoffLoad.upsert({
      where: { id: 'supplement' },
      update: { version: VERSION, loadedAt: new Date(), counts },
      create: { id: 'supplement', version: VERSION, counts },
    });
    console.log(`Supplement ${VERSION} loaded`, counts);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('Supplement load failed:', error.message);
  process.exitCode = 1;
});
