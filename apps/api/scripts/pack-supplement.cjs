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

const CARD_FIELDS = {
  credit_card_expenses: { top: ['card_last4'], fields: ['LAST 4 DIGITS OF CARD'] },
  // v8 expenses carry the same card last 4 again; the restricted payment_details has it.
  expenses: { top: ['card_last4'], fields: [] },
};
// Tables too big to parse at once under the loader's 256 MB heap are written in parts of this many rows.
const PART_ROWS = { jsa_details: 4000 };
// Tables no screen reads yet (none at the moment); the mechanism stays for the next big one.
const SKIP_TABLES = new Set([]);

/**
 * jsa_details repeats the form's header (company, location, emergency numbers, checks, PPE...) on every sign-off and
 * job step row. The header stays on the submission's first row only when every row has the same value, so nothing is
 * lost; the JSA detail reader merges it back. Fields no screen reads (who the row matched, the customer contact,
 * the translator) are dropped.
 */
const JSA_ROW_FIELDS = new Set(['Section Name', 'NAME', 'SIGNATURE', 'TIME STAMP', 'COMPANY & POSITION', 'IS TRAINING VALID?',
  'TRAINING VERIFICATION', 'JOB STEP', 'HAZARD', 'MITIGATION', 'POTENTIAL HAZARDS & CONSEQUENCES',
  'MITIGATION / SAFEGUARDS / ACTIONS', 'HIGH POTENTIAL CONSEQUENCES TASK STEP']);
const JSA_DROP_FIELDS = ['CONTACT NAME & PHONE NUMBER', 'NAME OF CREW MEMBER TRANSLATING', 'SIGNATURE OF TRANSLATOR',
  'STOP - PLEASE EXPLAIN WHY YOU HAVE NOT COMPLETED AN EQUIPMENT INSPECTION'];
function trimJsa(rows) {
  const out = rows.map((row) => {
    const fields = { ...row.fields };
    for (const key of JSA_DROP_FIELDS) delete fields[key];
    const { submission_number, source_file, source_row, submission_date, wo_number } = row;
    return { submission_number, source_file, source_row, submission_date, wo_number, fields };
  });
  const bySubmission = new Map();
  for (const row of out) bySubmission.set(row.submission_number, [...(bySubmission.get(row.submission_number) || []), row]);
  for (const [, group] of bySubmission) {
    const keys = new Set(group.flatMap((row) => Object.keys(row.fields)).filter((key) => !JSA_ROW_FIELDS.has(key)));
    for (const key of keys) {
      const values = new Set(group.map((row) => (key in row.fields ? JSON.stringify(row.fields[key]) : undefined)));
      if (values.size !== 1) continue;
      for (const row of group.slice(1)) delete row.fields[key];
    }
  }
  return out;
}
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
    if (SKIP_TABLES.has(table)) continue;
    if (rows.some((row) => /^restricted$/.test(row.access_tier))) throw new Error(`${file} ${table} has restricted rows`);
    const strip = CARD_FIELDS[table];
    if (strip) {
      for (const row of rows) {
        for (const key of strip.top) delete row[key];
        for (const key of strip.fields) if (row.fields) delete row.fields[key];
      }
    }
    const size = PART_ROWS[table];
    if (!size) {
      const body = JSON.stringify({ dataset: doc.dataset, table, rows });
      fs.writeFileSync(path.join(out, `${table}.json.gz`), zlib.gzipSync(body, { level: 9 }));
      console.log(`${table.padEnd(34)} ${rows.length}`);
      continue;
    }
    // Parts: <table>.part01.json.gz, ... (load-supplement.cjs loads them one at a time as one dataset).
    for (const old of fs.readdirSync(out).filter((f) => f.startsWith(`${table}.part`))) fs.unlinkSync(path.join(out, old));
    const trimmed = table === 'jsa_details' ? trimJsa(rows) : rows;
    for (let i = 0; i < trimmed.length; i += size) {
      const part = String(i / size + 1).padStart(2, '0');
      const body = JSON.stringify({ dataset: doc.dataset, table, rows: trimmed.slice(i, i + size) });
      fs.writeFileSync(path.join(out, `${table}.part${part}.json.gz`), zlib.gzipSync(body, { level: 9 }));
    }
    console.log(`${table.padEnd(34)} ${rows.length} in ${Math.ceil(trimmed.length / size)} parts`);
  }
}
