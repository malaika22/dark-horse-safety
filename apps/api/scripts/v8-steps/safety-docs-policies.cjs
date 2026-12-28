/**
 * The client's documentation submittals (DEVON - DOCUMENTATION SUBMITTAL, PAPER DOCUMENTATION SUBMITTAL: 362 forms,
 * photos of the paper JSA / H2S / confined space plans for a work order). handoff-trim.cjs used to leave the table out,
 * so databases loaded before it have no supp_document_submittals rows and the Compliance Documents screen can't show
 * them. Loads data/supplement/document_submittals.json.gz into HandoffRecord with the supplement loader's keys
 * (<source_file>|<source_row>); writes only rows that are missing or differ, so a second run changes 0.
 * Nothing is deleted. `run(prisma)` returns counts.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { recordKeys } = require('../load-supplement.cjs');

const FILE = path.join(__dirname, '..', '..', 'data', 'supplement', 'document_submittals.json.gz');
const DATASET = 'supp_document_submittals';

async function run(prisma) {
  if (!fs.existsSync(FILE)) return { documentSubmittals: 0, documentSubmittalsWritten: 0 };
  const [enc] = await prisma.$queryRaw`SHOW server_encoding`;
  const latin1Only = !/UTF8/i.test(String(enc.server_encoding));
  // Same rule as the loaders: UTF8 keeps text as sent (minus NUL); WIN1252 drops what it can't store.
  const clean = (text) => (latin1Only ? text.replace(/[^\u0000-\u00ff]/g, '') : text).replace(/\u0000/g, '');
  const { table, rows } = JSON.parse(zlib.gunzipSync(fs.readFileSync(FILE)).toString('utf8'));
  if (table !== 'document_submittals') throw new Error(`${FILE} holds table ${table}`);
  const keys = recordKeys(rows).map(clean);
  let written = 0;
  for (let i = 0; i < rows.length; i += 200) {
    const batch = keys.slice(i, i + 200);
    const payloads = rows.slice(i, i + 200).map((row) => clean(JSON.stringify(row)));
    // jsonb compares by value, so an unchanged row is left as it is.
    written += await prisma.$executeRaw`
      INSERT INTO "HandoffRecord" (id, dataset, "recordKey", payload)
      SELECT gen_random_uuid()::text, ${DATASET}, v.k, v.p::jsonb FROM unnest(${batch}::text[], ${payloads}::text[]) AS v(k, p)
      ON CONFLICT (dataset, "recordKey") DO UPDATE SET payload = EXCLUDED.payload
      WHERE "HandoffRecord".payload IS DISTINCT FROM EXCLUDED.payload`;
  }
  return { documentSubmittals: rows.length, documentSubmittalsWritten: written };
}

module.exports = { run };
