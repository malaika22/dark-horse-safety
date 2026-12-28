/**
 * Training records: the client's own result per certification (dhs_training_seed.json `status`) instead of
 * COMPLETE / VERIFIED on every row, the score where the client gives one (PASS / FAIL, SSE overall ratings) and the
 * client's submission number. Certificates take the verification of their records when those agree, and the
 * records' source form as issuer (not the instructor).
 * Records are found by the loader's topicCode (submission number | course | date); a roster that holds people with
 * different results is told apart by the person's name. Changes only rows whose values differ, so a second run
 * changes 0. Nothing is deleted.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SEED = path.join(__dirname, '..', '..', 'data', 'handoff', 'seeds', 'dhs_training_seed.json');
const slug = (value) => crypto.createHash('sha1').update(String(value).toLowerCase()).digest('hex').slice(0, 12);
const text = (v) => (v === null || v === undefined ? '' : String(v).trim());

/**
 * The client's `status` → record status, verification and score. ROSTERED is a sign-up, not a completion;
 * "OVERALL RATING n" is an SSE form's overall rating: out of 130 when the mentor rates the SSE (13 items),
 * out of 140 when the SSE rates the mentor (14 items).
 */
function clientResult(cert) {
  const status = text(cert.status).toUpperCase();
  const rating = /^OVERALL RATING (\d+)$/.exec(status);
  if (rating) {
    const max = /EVALUATION BY MENTOR/i.test(text(cert.cert_name)) ? 130 : 140;
    return { status: 'COMPLETE', verification: 'VERIFIED', score: `${rating[1]}/${max}` };
  }
  switch (status) {
    case 'PASS':
      return { status: 'COMPLETE', verification: 'VERIFIED', score: 'PASS' };
    case 'FAIL':
      return { status: 'FAILED', verification: 'REJECTED', score: 'FAIL' };
    case 'ROSTERED':
      return { status: 'PENDING', verification: 'PENDING', score: null };
    case 'REPORTED_CURRENT_AT_CHECK':
      return { status: 'CURRENT', verification: 'VERIFIED', score: null };
    case 'REPORTED_MISSING_OR_NOT_CURRENT_AT_CHECK':
      return { status: 'NEEDS_REVIEW', verification: 'REJECTED', score: null };
    case 'SUBMITTED':
      return { status: 'COMPLETE', verification: 'PENDING', score: null };
    case 'ATTENDED':
      return { status: 'COMPLETE', verification: 'VERIFIED', score: null };
    default:
      return cert.date_completed
        ? { status: 'COMPLETE', verification: 'VERIFIED', score: null }
        : { status: 'PENDING', verification: 'PENDING', score: null };
  }
}

/** The loader's topicCode for a certification (load-handoff-links.cjs). */
function topicCodeOf(cert) {
  const fileName = cert.submission_number ? String(cert.submission_number) : '';
  const rawLabel = cert.cert_name || cert.cert_type || 'Training';
  return `HO-${slug(`${fileName}|${rawLabel}|${cert.date_completed || ''}`)}`;
}

const AMBIGUOUS = 'ambiguous';
const keyOf = (r) => `${r.status}|${r.verification}|${r.score ?? ''}|${r.submissionNumber ?? ''}`;

/** topicCode → wanted values, and topicCode|name → wanted values for rosters with mixed results. */
function wantedFrom(people) {
  const byCode = new Map();
  const byName = new Map();
  const put = (map, key, want) => {
    const had = map.get(key);
    if (had === undefined) map.set(key, want);
    else if (had !== AMBIGUOUS && keyOf(had) !== keyOf(want)) map.set(key, AMBIGUOUS);
  };
  for (const person of people) {
    const names = [...new Set([text(person.payroll_name), text(person.employee_name)].filter(Boolean).map((n) => n.toLowerCase()))];
    for (const cert of person.certifications || []) {
      const code = topicCodeOf(cert);
      const want = { ...clientResult(cert), submissionNumber: cert.submission_number ? String(cert.submission_number) : null };
      put(byCode, code, want);
      for (const name of names) put(byName, `${code}|${name}`, want);
    }
  }
  return { byCode, byName };
}

/** The values a stored record should have, or null when the client file can't tell. */
function wantedFor(row, { byCode, byName }) {
  const code = byCode.get(row.topicCode);
  if (code && code !== AMBIGUOUS) return code;
  const named = byName.get(`${row.topicCode}|${text(row.displayName).toLowerCase()}`);
  return named && named !== AMBIGUOUS ? named : null;
}

async function run(prisma) {
  const counts = { trainingRecordsChecked: 0, trainingRecordsUnmatched: 0, trainingRecordsUpdated: 0, trainingCertificatesUpdated: 0 };
  if (!fs.existsSync(SEED)) return counts;
  let wanted = wantedFrom(JSON.parse(fs.readFileSync(SEED, 'utf8')));
  const rows = await prisma.$queryRaw`
    SELECT r.id, r."topicCode", r.status::text AS status, r.verification::text AS verification, r.score,
      r."submissionNumber", e."displayName"
    FROM "TrainingRecord" r JOIN "Employee" e ON e.id = r."employeeId"
    WHERE r."topicCode" LIKE 'HO-%'`;
  counts.trainingRecordsChecked = rows.length;
  const changes = [];
  for (const row of rows) {
    const want = wantedFor(row, wanted);
    if (!want) {
      counts.trainingRecordsUnmatched += 1;
      continue;
    }
    if (keyOf(row) !== keyOf(want)) changes.push({ id: row.id, ...want });
  }
  wanted = null;
  for (let i = 0; i < changes.length; i += 500) {
    const chunk = changes.slice(i, i + 500);
    counts.trainingRecordsUpdated += await prisma.$executeRawUnsafe(
      `UPDATE "TrainingRecord" t SET status = v.status::"TrainingRecordStatus", verification = v.verification::"TrainingVerification",
         score = v.score, "submissionNumber" = v.sub, "updatedAt" = now()
       FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[]) AS v(id, status, verification, score, sub)
       WHERE t.id = v.id`,
      chunk.map((c) => c.id),
      chunk.map((c) => c.status),
      chunk.map((c) => c.verification),
      chunk.map((c) => c.score),
      chunk.map((c) => c.submissionNumber),
    );
  }
  // A certificate takes its records' verification when they all agree: by submission number where it has one,
  // else by person and course (the base load's certificates carry no submission number).
  counts.trainingCertificatesUpdated += await prisma.$executeRaw`
    UPDATE "TrainingCertificate" c SET verification = r.v::"TrainingVerification", "updatedAt" = now()
    FROM (SELECT "employeeId", topic, "submissionNumber", min(verification::text) AS v FROM "TrainingRecord"
          WHERE "topicCode" LIKE 'HO-%' AND "submissionNumber" IS NOT NULL
          GROUP BY 1, 2, 3 HAVING count(DISTINCT verification) = 1) r
    WHERE c."employeeId" = r."employeeId" AND c.label = r.topic AND c."fileName" = r."submissionNumber"
      AND c.verification::text <> r.v`;
  counts.trainingCertificatesUpdated += await prisma.$executeRaw`
    UPDATE "TrainingCertificate" c SET verification = r.v::"TrainingVerification", "updatedAt" = now()
    FROM (SELECT "employeeId", topic, min(verification::text) AS v FROM "TrainingRecord"
          WHERE "topicCode" LIKE 'HO-%' GROUP BY 1, 2 HAVING count(DISTINCT verification) = 1) r
    WHERE c."fileName" IS NULL AND c."employeeId" = r."employeeId" AND c.label = r.topic AND c.verification::text <> r.v`;
  // Certificates named the course instructor as their issuer: give them the client's source form (the roster or
  // form that certifies it), as their records have. The instructor stays on the record (Instructor column).
  counts.trainingCertificateIssuersFixed = await prisma.$executeRaw`
    UPDATE "TrainingCertificate" c SET "issuingBody" = r.form, "updatedAt" = now()
    FROM (SELECT "employeeId", topic, "submissionNumber", instructor, min("issuingBody") AS form FROM "TrainingRecord"
          WHERE "topicCode" LIKE 'HO-%' AND "submissionNumber" IS NOT NULL AND instructor IS NOT NULL AND "issuingBody" IS NOT NULL
          GROUP BY 1, 2, 3, 4 HAVING count(DISTINCT "issuingBody") = 1) r
    WHERE c."employeeId" = r."employeeId" AND c.label = r.topic AND c."fileName" = r."submissionNumber"
      AND c."issuingBody" = r.instructor AND c."issuingBody" <> r.form`;
  counts.trainingCertificateIssuersFixed += await prisma.$executeRaw`
    UPDATE "TrainingCertificate" c SET "issuingBody" = r.form, "updatedAt" = now()
    FROM (SELECT "employeeId", topic, instructor, min("issuingBody") AS form FROM "TrainingRecord"
          WHERE "topicCode" LIKE 'HO-%' AND instructor IS NOT NULL AND "issuingBody" IS NOT NULL
          GROUP BY 1, 2, 3 HAVING count(DISTINCT "issuingBody") = 1) r
    WHERE c."fileName" IS NULL AND c."fileUrl" IS NULL AND c."employeeId" = r."employeeId" AND c.label = r.topic
      AND c."issuingBody" = r.instructor AND c."issuingBody" <> r.form`;
  // Single-name trainees were saved with the made-up last name "Trainee"; keep the one name they have.
  // No backslash classes here: in a JS template '\s' arrives in SQL as a plain 's' (that left 44 names behind).
  counts.trainingTraineeNamesFixed = await prisma.$executeRaw`
    UPDATE "Employee" SET "lastName" = '', "updatedAt" = now()
    WHERE "lastName" = 'Trainee' AND (code LIKE 'TRN-%' OR code LIKE 'EXT-%') AND btrim("displayName") !~ '[[:space:]]'`;
  return counts;
}

module.exports = { run, clientResult, topicCodeOf, wantedFrom, wantedFor };
