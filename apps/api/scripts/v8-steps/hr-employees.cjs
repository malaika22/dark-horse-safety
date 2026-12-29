/**
 * Employees: restricted data out of plain Employee columns, and no made-up roles. Idempotent, deletes no rows.
 * `run(prisma)` returns counts; logs counts only, never values.
 *
 *  - restricted: phone, homeAddress, dateOfBirth, emergencyContactPhone, cardLast4 and payRate are restricted data.
 *    Each plain value is copied into the employee's encrypted admin-edits row (RestrictedRecord dataset
 *    app.employee_edits, recordKey = employee code, AES-256-GCM with RESTRICTED_DATA_KEY, the scheme of
 *    src/hr/employees/restricted.service.ts). A value already set there (a later admin edit) is kept. The row is read
 *    back and compared; only then is the plain column nulled (and only while it still holds the copied value).
 *    The pay rate earlier loads worked out from a payroll person's latest check goes to `pay_rate_from_checks`; a rate
 *    typed in the app (it has a pay history entry, or the person was made in the app) goes to `pay_rate`.
 *    Pay history entries that hold amounts are copied as `pay_history_amounts`, then kept without the amounts.
 *    Without the key this part logs and changes nothing.
 *  - roles: earlier loads gave "Field Technician" to payroll people with no job title in the payroll file, and to the
 *    training file's listed staff (no title there), and the mobile app gave it to logins it made an employee row for
 *    (EMP- code, linked login, no dashboard audit entry). Those rows get an empty role (the screens show "—").
 */
const crypto = require('crypto');

const DATASET = 'app.employee_edits';
const COLUMNS = {
  phone: 'personal_phone',
  homeAddress: 'address',
  dateOfBirth: 'birth_date',
  emergencyContactPhone: 'emergency_contact_phone',
  cardLast4: 'card_last4',
};

function seal(key, recordKey, value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`${DATASET}|${recordKey}`));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return { iv, tag: cipher.getAuthTag(), data };
}

function open(key, row) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(row.iv));
  decipher.setAAD(Buffer.from(`${DATASET}|${row.recordKey}`));
  decipher.setAuthTag(Buffer.from(row.tag));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(row.data)), decipher.final()]).toString('utf8'));
}

const hasAmounts = (history) =>
  Array.isArray(history) && history.some((h) => h && (h.from != null || h.to != null || /\$\s*\d/.test(String(h.label ?? ''))));

/** The plain restricted values of one Employee row, as edits keys. */
function plainValues(row) {
  const out = {};
  for (const [column, field] of Object.entries(COLUMNS)) {
    const v = row[column];
    if (v != null && String(v).trim()) out[field] = String(v).trim();
  }
  if (row.payRate != null) {
    const typed = !row.code.startsWith('PAY-') || (Array.isArray(row.payHistory) && row.payHistory.length > 0);
    out[typed ? 'pay_rate' : 'pay_rate_from_checks'] = String(row.payRate);
  }
  if (hasAmounts(row.payHistory)) out.pay_history_amounts = JSON.stringify(row.payHistory);
  return out;
}

async function restricted(prisma, env, counts) {
  const key = Buffer.from(env.RESTRICTED_DATA_KEY || '', 'base64');
  const rows = await prisma.$queryRaw`
    SELECT id, code, "displayName", phone, "homeAddress", to_char("dateOfBirth", 'YYYY-MM-DD') AS "dateOfBirth",
           "emergencyContactPhone", "cardLast4", "payRate"::text AS "payRate", "payHistory"
    FROM "Employee"
    WHERE phone IS NOT NULL OR "homeAddress" IS NOT NULL OR "dateOfBirth" IS NOT NULL OR "emergencyContactPhone" IS NOT NULL
       OR "cardLast4" IS NOT NULL OR "payRate" IS NOT NULL
       OR ("payHistory" IS NOT NULL AND jsonb_typeof("payHistory") = 'array' AND "payHistory"::text ~ '"(from|to)"|\\$ ?[0-9]')`;
  counts.restrictedPlainRows = rows.length;
  if (!rows.length) return;
  if (key.length !== 32) {
    console.log('  hr employees: RESTRICTED_DATA_KEY is not set, plain restricted columns left as they are');
    counts.restrictedSkippedNoKey = rows.length;
    return;
  }
  const keyId = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
  Object.assign(counts, { restrictedSealed: 0, restrictedVerified: 0, restrictedReadBackFailed: 0, restrictedOtherKey: 0, restrictedColumnsCleared: 0 });
  for (const row of rows) {
    const plain = plainValues(row);
    const stored = await prisma.restrictedRecord.findUnique({
      where: { dataset_recordKey: { dataset: DATASET, recordKey: row.code } },
      select: { recordKey: true, keyId: true, iv: true, tag: true, data: true },
    });
    if (stored && stored.keyId !== keyId) {
      counts.restrictedOtherKey += 1; // sealed with another key: cannot merge, leave the plain values
      continue;
    }
    const current = stored ? open(key, stored) : {};
    // A value already in the edits row is a later admin edit: it wins over the plain column.
    const merged = { ...plain, ...current };
    const missing = Object.keys(plain).filter((k) => !(k in current));
    if (missing.length) {
      const sealed = { keyId, personKey: row.displayName, ...seal(key, row.code, merged) };
      await prisma.restrictedRecord.upsert({
        where: { dataset_recordKey: { dataset: DATASET, recordKey: row.code } },
        create: { dataset: DATASET, recordKey: row.code, ...sealed },
        update: sealed,
      });
      counts.restrictedSealed += 1;
    }
    // Read back: every plain value must now be held (or overridden by an admin edit) in the sealed row.
    const back = await prisma.restrictedRecord.findUnique({
      where: { dataset_recordKey: { dataset: DATASET, recordKey: row.code } },
      select: { recordKey: true, keyId: true, iv: true, tag: true, data: true },
    });
    let ok = false;
    try {
      const value = back && back.keyId === keyId ? open(key, back) : null;
      ok = Boolean(value) && Object.keys(plain).every((k) => (k in current ? value[k] === current[k] : value[k] === plain[k]));
    } catch {
      ok = false;
    }
    if (!ok) {
      counts.restrictedReadBackFailed += 1;
      continue;
    }
    counts.restrictedVerified += 1;
    // Clear each column only while it still holds what was copied.
    counts.restrictedColumnsCleared += await prisma.$executeRaw`
      UPDATE "Employee" SET
        phone = CASE WHEN phone IS NOT DISTINCT FROM ${row.phone} THEN NULL ELSE phone END,
        "homeAddress" = CASE WHEN "homeAddress" IS NOT DISTINCT FROM ${row.homeAddress} THEN NULL ELSE "homeAddress" END,
        "dateOfBirth" = CASE WHEN to_char("dateOfBirth", 'YYYY-MM-DD') IS NOT DISTINCT FROM ${row.dateOfBirth} THEN NULL ELSE "dateOfBirth" END,
        "emergencyContactPhone" = CASE WHEN "emergencyContactPhone" IS NOT DISTINCT FROM ${row.emergencyContactPhone} THEN NULL ELSE "emergencyContactPhone" END,
        "cardLast4" = CASE WHEN "cardLast4" IS NOT DISTINCT FROM ${row.cardLast4} THEN NULL ELSE "cardLast4" END,
        "payRate" = CASE WHEN "payRate"::text IS NOT DISTINCT FROM ${row.payRate} THEN NULL ELSE "payRate" END,
        "payHistory" = CASE WHEN ${hasAmounts(row.payHistory)}
          THEN (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', h->'id', 'date', h->'date', 'by', h->'by', 'label', 'Pay rate changed')), '[]'::jsonb)
                FROM jsonb_array_elements("payHistory") h)
          ELSE "payHistory" END,
        "updatedAt" = now()
      WHERE id = ${row.id}`;
  }
}

async function roles(prisma, counts) {
  // Payroll people the payroll file gives no job title (any check), and the training file's listed staff.
  counts.inventedRolesCleared = await prisma.$executeRaw`
    UPDATE "Employee" e SET "roleTitle" = '', "updatedAt" = now()
    WHERE e."roleTitle" = 'Field Technician' AND (
      (e.code LIKE 'PAY-%' AND NOT EXISTS (
        SELECT 1 FROM "HandoffRecord" h
        WHERE h.dataset = 'payroll_check' AND h.payload->>'employee_name' = e."displayName"
          AND COALESCE(trim(h.payload->>'job_title'), '') <> ''))
      OR e.code LIKE 'TRN-%')`;
  counts.inventedJobTitlesCleared = await prisma.$executeRaw`
    UPDATE "Employee" SET "jobTitle" = NULL, "updatedAt" = now()
    WHERE code LIKE 'TRN-%' AND "jobTitle" = 'Field Technician'`;
  // Rows the mobile app made on a first sign-in (linked login, no dashboard audit entry) got the same default.
  counts.mobileRolesCleared = await prisma.$executeRaw`
    UPDATE "Employee" SET "roleTitle" = '', "updatedAt" = now()
    WHERE code LIKE 'EMP-%' AND "roleTitle" = 'Field Technician' AND "userId" IS NOT NULL
      AND ("auditHistory" IS NULL OR "auditHistory" = '[]'::jsonb)`;
}

async function run(prisma, env = process.env) {
  const counts = {};
  await restricted(prisma, env, counts);
  await roles(prisma, counts);
  console.log('  hr employees:', JSON.stringify(counts));
  return counts;
}

module.exports = { run, plainValues, DATASET, hasAmounts };
