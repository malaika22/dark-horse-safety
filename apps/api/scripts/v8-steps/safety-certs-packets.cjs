/**
 * Safety / Certifications: the client's cert_type (training, safety_meeting, equipment_check, sse_evaluation, ...)
 * on each imported training record, so the screen can show what kind of record it is. Records are found by the
 * loader's topicCode (submission number | course | date, see training.cjs topicCodeOf); a code the file gives two
 * different types is left blank. Changes only rows whose value differs, so a second run changes 0. Nothing is deleted.
 */
const fs = require('fs');
const path = require('path');
const { topicCodeOf } = require('./training.cjs');

const SEED = path.join(__dirname, '..', '..', 'data', 'handoff', 'seeds', 'dhs_training_seed.json');
const AMBIGUOUS = '\u0000';

/** topicCode → the client's cert_type (AMBIGUOUS when the file disagrees with itself). */
function certTypes(people) {
  const out = new Map();
  for (const person of people) {
    for (const cert of person.certifications || []) {
      const type = cert.cert_type ? String(cert.cert_type).trim() : '';
      if (!type) continue;
      const code = topicCodeOf(cert);
      const had = out.get(code);
      out.set(code, had === undefined || had === type ? type : AMBIGUOUS);
    }
  }
  for (const [code, type] of out) if (type === AMBIGUOUS) out.delete(code);
  return out;
}

async function run(prisma) {
  const counts = { certTypesChecked: 0, certTypesUnmatched: 0, certTypesSet: 0 };
  if (!fs.existsSync(SEED)) return counts;
  let types = certTypes(JSON.parse(fs.readFileSync(SEED, 'utf8')));
  const rows = await prisma.$queryRaw`
    SELECT id, "topicCode", "certType" FROM "TrainingRecord" WHERE "topicCode" LIKE 'HO-%'`;
  counts.certTypesChecked = rows.length;
  const changes = [];
  for (const row of rows) {
    const want = types.get(row.topicCode);
    if (!want) counts.certTypesUnmatched += 1;
    else if (row.certType !== want) changes.push([row.id, want]);
  }
  types = null;
  for (let i = 0; i < changes.length; i += 1000) {
    const chunk = changes.slice(i, i + 1000);
    counts.certTypesSet += await prisma.$executeRawUnsafe(
      `UPDATE "TrainingRecord" t SET "certType" = v.type, "updatedAt" = now()
       FROM unnest($1::text[], $2::text[]) AS v(id, type) WHERE t.id = v.id AND t."certType" IS DISTINCT FROM v.type`,
      chunk.map((c) => c[0]),
      chunk.map((c) => c[1]),
    );
  }
  return counts;
}

module.exports = { run, certTypes };
