/**
 * Pay amounts at rest. Copies the pay fields (handoff-trim.cjs PAY_FIELDS) of the client's pay checks, pay cycles and
 * off-cycle runs from the repo files into encrypted RestrictedRecord rows: dataset app.pay_amounts, recordKey
 * "<handoff dataset>|<handoff recordKey>", AES-256-GCM with RESTRICTED_DATA_KEY (same scheme as
 * load-restricted-supplement.cjs, which keeps app.* rows). Every row is read back and compared; only then are those
 * fields removed from the plain HandoffRecord rows whose values match, and PayCycle.totalAmount nulled for the
 * verified cycles. The loaders and compact-handoff-records.cjs already leave these fields out (handoff-trim.cjs).
 *
 * Without the key it logs and changes nothing. Idempotent: a row sealed with this key and the same values is left
 * as it is, so a second run changes 0 rows. Deletes no rows. Logs counts only, never values.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { PAY_FIELDS, PAY_INSIDE } = require('../handoff-trim.cjs');
const handoff = require('../load-handoff.cjs');
const { recordKeys } = require('../load-supplement.cjs');

const DATASET = 'app.pay_amounts';
const SUPPLEMENT = path.join(__dirname, '..', '..', 'data', 'supplement');

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value ?? null);
}

const pick = (row, fields) => Object.fromEntries(fields.filter((f) => Object.prototype.hasOwnProperty.call(row, f)).map((f) => [f, row[f]]));

/** `dataset` is part of what is sealed: a row opens only under the dataset and record key it was sealed for. */
function seal(key, recordKey, value, dataset = DATASET) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`${dataset}|${recordKey}`));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return { iv, tag: cipher.getAuthTag(), data };
}

function open(key, row, dataset = DATASET) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(row.iv));
  decipher.setAAD(Buffer.from(`${dataset}|${row.recordKey}`));
  decipher.setAuthTag(Buffer.from(row.tag));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(row.data)), decipher.final()]).toString('utf8'));
}

/**
 * [{ dataset, key, personKey, code, value }] from the repo files, keyed as the loaders key the HandoffRecord rows.
 * `datasets` says which files are read: the work order file is large and only seal-pay.cjs asks for it.
 */
function sources(datasets = Object.keys(PAY_FIELDS)) {
  const out = [];
  const root = handoff.handoffDir();
  if (root && datasets.includes('payroll_check')) {
    const checks = handoff.RAW.payroll_check.rows(handoff.readJson(root, handoff.RAW.payroll_check.file));
    for (const { recordKey, payload } of checks) {
      out.push({ dataset: 'payroll_check', key: recordKey, personKey: payload.employee_name || null, value: pick(payload, PAY_FIELDS.payroll_check) });
    }
  }
  for (const [dataset, { object, fields }] of Object.entries(PAY_INSIDE)) {
    if (!root || !datasets.includes(dataset)) continue;
    for (const { recordKey, payload } of handoff.RAW[dataset].rows(handoff.readJson(root, handoff.RAW[dataset].file))) {
      out.push({ dataset, key: recordKey, personKey: null, value: pick(payload[object] || {}, fields) });
    }
  }
  for (const table of ['pay_cycles', 'off_cycle_runs']) {
    const dataset = `supp_${table}`;
    const file = path.join(SUPPLEMENT, `${table}.json.gz`);
    if (!datasets.includes(dataset) || !fs.existsSync(file)) continue;
    const { rows } = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
    recordKeys(rows).forEach((key, i) => {
      out.push({ dataset, key, personKey: null, code: rows[i].code, value: pick(rows[i], PAY_FIELDS[dataset]) });
    });
  }
  return out.filter((s) => Object.keys(s.value).length);
}

async function run(prisma, env = process.env) {
  const key = Buffer.from(env.RESTRICTED_DATA_KEY || '', 'base64');
  if (key.length !== 32) {
    console.log('  pay amounts: RESTRICTED_DATA_KEY is not set, skipped (plain amounts left as they are)');
    return { skippedNoKey: 1 };
  }
  const keyId = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
  const items = sources();
  const want = new Map(items.map((s) => [`${s.dataset}|${s.key}`, s]));
  const counts = { sources: items.length, sealed: 0, verified: 0, readBackFailed: 0, plainStripped: 0, plainDiffers: 0, cycleTotalsCleared: 0 };

  // Seal what is missing, under another key, or different.
  const stored = new Map();
  for (const row of await prisma.restrictedRecord.findMany({ where: { dataset: DATASET }, select: { recordKey: true, keyId: true, personKey: true, iv: true, tag: true, data: true } })) {
    stored.set(row.recordKey, row);
  }
  const create = [];
  for (const [recordKey, s] of want) {
    const row = stored.get(recordKey);
    let same = false;
    if (row && row.keyId === keyId && row.personKey === s.personKey) {
      try { same = canonical(open(key, row)) === canonical(s.value); } catch { same = false; }
    }
    if (same) continue;
    const sealed = { keyId, personKey: s.personKey, ...seal(key, recordKey, s.value) };
    if (row) await prisma.restrictedRecord.update({ where: { dataset_recordKey: { dataset: DATASET, recordKey } }, data: sealed });
    else create.push({ dataset: DATASET, recordKey, ...sealed });
    counts.sealed += 1;
  }
  for (let i = 0; i < create.length; i += 500) {
    await prisma.restrictedRecord.createMany({ data: create.slice(i, i + 500), skipDuplicates: true });
  }

  // Read every row back before any plain value is removed.
  const verified = new Map();
  for (const row of await prisma.restrictedRecord.findMany({ where: { dataset: DATASET, keyId }, select: { recordKey: true, iv: true, tag: true, data: true } })) {
    const s = want.get(row.recordKey);
    if (!s) continue;
    let ok = false;
    try { ok = canonical(open(key, row)) === canonical(s.value); } catch { ok = false; }
    if (ok) verified.set(row.recordKey, s);
  }
  counts.verified = verified.size;
  counts.readBackFailed = want.size - verified.size;

  // Strip the plain fields only where they hold the same values as the verified sealed copy.
  for (const [dataset, fields] of Object.entries(PAY_FIELDS)) {
    const plain = await prisma.$queryRawUnsafe(
      `SELECT "recordKey", jsonb_strip_nulls(jsonb_build_object(${fields.map((f, i) => `$${i + 2}::text, payload->$${i + 2}::text`).join(', ')})) AS v
       FROM "HandoffRecord" WHERE dataset = $1 AND payload ?| $${fields.length + 2}::text[]`,
      dataset, ...fields, fields,
    );
    const strip = [];
    for (const row of plain) {
      const s = verified.get(`${dataset}|${row.recordKey}`);
      const sealedValue = s ? Object.fromEntries(Object.entries(s.value).filter(([, v]) => v != null)) : null;
      if (sealedValue && canonical(row.v) === canonical(sealedValue)) strip.push(row.recordKey);
      else counts.plainDiffers += 1;
    }
    for (let i = 0; i < strip.length; i += 500) {
      counts.plainStripped += await prisma.$executeRawUnsafe(
        `UPDATE "HandoffRecord" SET payload = payload - $2::text[] WHERE dataset = $1 AND "recordKey" = ANY($3::text[]) AND payload ?| $2::text[]`,
        dataset, fields, strip.slice(i, i + 500),
      );
    }
  }

  // Cycle totals: clear the plain column of the cycles whose total is sealed.
  const codes = [...verified.values()].filter((s) => s.dataset === 'supp_pay_cycles' && s.code && s.value.totalAmount != null).map((s) => s.code);
  if (codes.length) {
    counts.cycleTotalsCleared = await prisma.$executeRawUnsafe(
      `UPDATE "PayCycle" SET "totalAmount" = NULL, "updatedAt" = now() WHERE code = ANY($1::text[]) AND "totalAmount" IS NOT NULL`,
      codes,
    );
  }
  const [{ left }] = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS left FROM "PayCycle" WHERE "totalAmount" IS NOT NULL`);
  counts.cycleTotalsStillPlain = left;
  console.log('  pay amounts:', JSON.stringify(counts));
  return counts;
}

module.exports = { run, DATASET, seal, open, canonical, sources };
