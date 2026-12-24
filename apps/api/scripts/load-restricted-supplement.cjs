/**
 * Loads the client's restricted supplement into the RestrictedRecord table, encrypted. Run it from your own computer;
 * the restricted zip and the key never go in the repo or on Render's disk.
 *
 *   export DATABASE_URL='<Render external database URL>'
 *   export RESTRICTED_DATA_KEY='<the same base64 key set on Render>'   # make one with: openssl rand -base64 32
 *   node apps/api/scripts/load-restricted-supplement.cjs ~/Downloads/DHS_handoff_v8.7_restricted.zip
 *   node apps/api/scripts/load-restricted-supplement.cjs <zip> --apply --confirm=<database name>
 *
 * Without --apply it only checks the zip against its SHA-256 manifest and prints what it would load. The v7.11 zip
 * holds supplement/ with its manifest; the v8 zip holds handoff/supplement/ and no manifest, so the v8 package
 * manifest in the repo (data/handoff/MANIFEST_SHA256.txt, which lists the restricted files) is used.
 * --apply replaces the restricted rows one dataset at a time (each in its own transaction, retried if the connection
 * drops), so a rerun (or a new key) re-encrypts everything and a failed run can simply be run again.
 *
 * Kept to the last 4, as agreed for the screens: SSN, TIN, bank account. Dropped: bank routing numbers, full card
 * numbers and card expiry. Everything else is stored as delivered. Prints counts only, never values.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { PrismaClient } = require('@prisma/client');

const args = process.argv.slice(2);
const zip = args.find((arg) => !arg.startsWith('--'));
const apply = args.includes('--apply');
const confirm = (args.find((arg) => arg.startsWith('--confirm=')) || '').slice('--confirm='.length);

// Not loaded: review_employee_aliases_v81 (a review list for the client) and review_ssn_shaped_v82 (withdrawn in v8.3).
const TABLE_FILES = [
  'employee_pii.json', 'employee_ssn_bank.json', 'payment_details.json', 'restricted_forms.json',
  'eod_mileage_expenses.json', 'extra_forms_restricted.json', 'payroll_check_details.json', 'safety_incident_details.json',
  'timesheet_details.json', 'training_details.json', 'timesheet_gps_derived.json',
];
const LAST4 = { ssn_as_exported: 'ssn_last4', tin_as_exported: 'tin_last4', bank_account_number: 'bank_account_last4' };
const DROP = ['bank_routing_number', 'full_card_number', 'card_expiry'];

// Throws rather than exiting, so the unzipped files are always removed by main's finally.
function fail(message) {
  throw new Error(message);
}

function last4(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits ? digits.slice(-4) : '';
}

/** The row as stored: full numbers cut to the last 4, routing and card details removed. */
function minimize(row) {
  const out = { ...row };
  for (const [field, kept] of Object.entries(LAST4)) {
    if (field in out) {
      out[kept] = last4(out[field]);
      delete out[field];
    }
  }
  for (const field of DROP) delete out[field];
  // Some delivered "last 4" values were typed with more digits.
  for (const field of ['card_last4', 'ssn_last4']) if (field in out) out[field] = last4(out[field]);
  // Self-check: no removed number may survive anywhere in the stored row.
  const stored = JSON.stringify(out);
  for (const field of [...Object.keys(LAST4), ...DROP]) {
    const digits = String(row[field] ?? '').replace(/\D/g, '');
    if (digits.length > 4 && stored.replace(/\D/g, ' ').split(' ').includes(digits)) {
      throw new Error(`${field} survived minimizing`);
    }
  }
  return out;
}

function recordKeys(rows) {
  const seen = new Map();
  return rows.map((row, index) => {
    const base = [row.source_file, row.source_sheet, row.source_row].filter((part) => part != null && part !== '').join('|')
      || (row.entry_id != null ? `entry|${row.entry_id}` : `#${index}`);
    const count = (seen.get(base) || 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base}|${count}`;
  });
}

function encrypt(key, aad, value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return { iv, tag: cipher.getAuthTag(), data };
}

function decrypt(key, aad, row) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, row.iv);
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(row.tag);
  return JSON.parse(Buffer.concat([decipher.update(row.data), decipher.final()]).toString('utf8'));
}

/**
 * Every restricted file the manifest lists must be in the zip and match, and every file loaded must be listed, so a
 * damaged or edited zip is never loaded. The manifest's other (standard) files are not in this zip.
 */
function verifyManifest(root) {
  const own = fs.readdirSync(path.join(root, 'supplement')).find((name) => /_SHA256\.txt$/.test(name));
  const manifest = own ? path.join(root, 'supplement', own) : path.join(__dirname, '..', 'data', 'handoff', 'MANIFEST_SHA256.txt');
  if (!fs.existsSync(manifest)) fail('No SHA-256 manifest in the zip or the repo');
  const listed = new Set();
  for (const lineText of fs.readFileSync(manifest, 'utf8').split(/\r?\n/)) {
    const match = lineText.match(/^([0-9a-f]{64})\s+\*?(.+)$/);
    if (!match || !match[2].trim().startsWith('supplement/restricted/')) continue;
    const file = path.join(root, match[2].trim());
    if (!fs.existsSync(file)) fail(`Missing from the zip: ${match[2].trim()}`);
    const sum = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    if (sum !== match[1]) fail(`Checksum mismatch: ${match[2].trim()}`);
    listed.add(match[2].trim());
  }
  const unlisted = TABLE_FILES.filter((name) => !listed.has(`supplement/restricted/${name}`));
  if (unlisted.length) fail(`Not in the SHA-256 manifest: ${unlisted.join(', ')}`);
  return { checked: listed.size, manifest: own ? `zip ${own}` : 'repo data/handoff/MANIFEST_SHA256.txt' };
}

async function main() {
  if (!zip || !fs.existsSync(zip)) fail('Usage: node scripts/load-restricted-supplement.cjs <restricted zip> [--apply --confirm=<database name>]');
  if (!process.env.DATABASE_URL) fail('Set DATABASE_URL to the database to load into');
  const key = Buffer.from(process.env.RESTRICTED_DATA_KEY || '', 'base64');
  if (key.length !== 32) fail('Set RESTRICTED_DATA_KEY to a base64 32-byte key (openssl rand -base64 32), the same one set on Render');
  const keyId = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);

  // Unzip into a private temp folder that is removed however the run ends.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dhs-restricted-'));
  fs.chmodSync(tmp, 0o700);
  const prisma = new PrismaClient();
  try {
    execFileSync('unzip', ['-q', zip, '-d', tmp]);
    const root = [tmp, path.join(tmp, 'handoff')].find((dir) => fs.existsSync(path.join(dir, 'supplement', 'restricted')));
    if (!root) fail('No supplement/restricted folder in the zip');
    const { checked, manifest } = verifyManifest(root);
    const folder = path.join(root, 'supplement', 'restricted');

    const records = [];
    const counts = {};
    for (const file of TABLE_FILES) {
      const { tables } = JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8'));
      for (const [table, rows] of Object.entries(tables)) {
        const dataset = `${file.replace(/\.json$/, '')}.${table}`;
        const keys = recordKeys(rows);
        rows.forEach((row, index) => {
          const value = minimize(row);
          const recordKey = keys[index];
          records.push({
            dataset,
            recordKey,
            // timesheet_gps_derived names the person by employee_key, the same payroll name.
            personKey: row.person_key || row.subject_person_key || row.employee_key || null,
            keyId,
            ...encrypt(key, `${dataset}|${recordKey}`, value),
            check: value,
          });
        });
        counts[dataset] = rows.length;
      }
    }

    const [{ db }] = await prisma.$queryRaw`SELECT current_database() AS db`;
    const [{ existing }] = await prisma.$queryRaw`SELECT count(*)::int AS existing FROM "RestrictedRecord"`;
    console.log(`Database: ${db}`);
    console.log(`Manifest (${manifest}): ${checked} restricted files match their SHA-256`);
    console.log(`Key id: ${keyId} (compare with the key set on Render)`);
    console.log(`Rows now in RestrictedRecord: ${existing}`);
    console.log('Rows to load:', counts);
    if (!apply) {
      console.log(`Dry run. To load: add --apply --confirm=${db}`);
      return;
    }
    if (confirm !== db) fail(`--confirm must name the database (${db})`);

    // One transaction per dataset, retried on a dropped connection: a single transaction for all ~65k rows kept
    // losing the connection to Render part-way and rolling everything back. Admin edits (app.* datasets) are kept.
    for (const dataset of Object.keys(counts)) {
      const rows = records.filter((row) => row.dataset === dataset).map(({ check, ...row }) => row);
      for (let attempt = 1; ; attempt += 1) {
        try {
          await prisma.$transaction(
            async (tx) => {
              await tx.restrictedRecord.deleteMany({ where: { dataset } });
              for (let i = 0; i < rows.length; i += 500) await tx.restrictedRecord.createMany({ data: rows.slice(i, i + 500) });
            },
            { timeout: 300000, maxWait: 60000 },
          );
          console.log(`  ${dataset}: ${rows.length}`);
          break;
        } catch (err) {
          if (attempt >= 3) throw err;
          console.log(`  ${dataset}: attempt ${attempt} failed (${err.message.split('\n').pop().trim()}), retrying`);
          await new Promise((resolve) => setTimeout(resolve, 5000 * attempt));
        }
      }
    }
    // Datasets from an older package that this one no longer has.
    const removed = await prisma.restrictedRecord.deleteMany({
      where: { NOT: [{ dataset: { startsWith: 'app.' } }, { dataset: { in: Object.keys(counts) } }] },
    });
    if (removed.count) console.log(`  removed ${removed.count} rows of datasets not in this package`);

    // Read back and decrypt one row per dataset, and check the totals.
    for (const dataset of Object.keys(counts)) {
      const stored = await prisma.restrictedRecord.count({ where: { dataset } });
      if (stored !== counts[dataset]) throw new Error(`${dataset}: ${stored} stored, ${counts[dataset]} in the zip`);
      const sample = records.find((row) => row.dataset === dataset);
      const row = await prisma.restrictedRecord.findUnique({ where: { dataset_recordKey: { dataset, recordKey: sample.recordKey } } });
      if (JSON.stringify(decrypt(key, `${dataset}|${sample.recordKey}`, row)) !== JSON.stringify(sample.check)) {
        throw new Error(`${dataset}: read-back does not match`);
      }
    }
    console.log(`Loaded ${records.length} restricted rows into ${db}, encrypted with key ${keyId}`);
  } finally {
    await prisma.$disconnect();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
