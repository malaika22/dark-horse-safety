/**
 * Pack the client's standard supplement into data/supplement/ (one gzip file per table).
 *
 *   node scripts/pack-supplement.cjs <folder with the supplement's *.json files>
 *
 * Card last 4 digits are removed from credit_card_expenses: the client tiers them as
 * restricted, and the restricted supplement carries them for the same 2,442 rows.
 * Nothing from the restricted/ folder is packed here; it never goes in the repo.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const CARD_FIELDS = { credit_card_expenses: { top: ['card_last4'], fields: ['LAST 4 DIGITS OF CARD'] } };

const source = process.argv[2];
if (!source || !fs.existsSync(source)) {
  console.error('Usage: node scripts/pack-supplement.cjs <supplement folder>');
  process.exit(1);
}
const out = path.join(__dirname, '..', 'data', 'supplement');
fs.mkdirSync(out, { recursive: true });

for (const file of fs.readdirSync(source).filter((f) => f.endsWith('.json')).sort()) {
  const doc = JSON.parse(fs.readFileSync(path.join(source, file), 'utf8'));
  if (!doc.tables) continue;
  for (const [table, rows] of Object.entries(doc.tables)) {
    if (rows.some((row) => /^restricted$/.test(row.access_tier))) throw new Error(`${file} ${table} has restricted rows`);
    const strip = CARD_FIELDS[table];
    if (strip) {
      for (const row of rows) {
        for (const key of strip.top) delete row[key];
        for (const key of strip.fields) if (row.fields) delete row.fields[key];
      }
    }
    const body = JSON.stringify({ dataset: doc.dataset, table, rows });
    fs.writeFileSync(path.join(out, `${table}.json.gz`), zlib.gzipSync(body, { level: 9 }));
    console.log(`${table.padEnd(30)} ${rows.length}`);
  }
}
