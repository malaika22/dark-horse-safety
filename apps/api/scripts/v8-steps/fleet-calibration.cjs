/**
 * Fleet calibration and customer-owned equipment, corrected from the client data already in the database:
 *  - calibration serial: most client forms put the asset number in the serial field; those rows take the serial on
 *    the client's asset register (supp_ref_register_asset_register), or none ("—") when the register has none;
 *  - the latest calibration's form name, submission number and customer (from the asset's calibration_history);
 *  - an asset recorded twice lists only its latest calibration; the older row stays as its previous record;
 *  - customer-owned rows an earlier load gave the invented site "Unknown site" take the work order's location (blank
 *    when the work order has none);
 *  - serials that differ only by letter case (MA218-010087 / Ma218-010087) were merged into one device: the other
 *    spelling gets its own row from its own latest inspection (client question whether they are the same device);
 *  - a failed inspection nobody reviewed is stored as NEEDS_REVIEW (the screens work the status out on read).
 * Changes only rows whose values differ, so a second run changes 0. Nothing is deleted or archived.
 */
const crypto = require('crypto');

const slug = (value) => crypto.createHash('sha1').update(String(value).toLowerCase()).digest('hex').slice(0, 12);
const text = (v) => (v === null || v === undefined ? '' : String(v).trim());
const DAY = 86400000;

/**
 * The customer-owned row code for a device serial. The first spelling of a serial keeps COE-H-<lowercase hash> (the
 * code every earlier load used); another letter case of it gets a case-sensitive code, so both client rows stay.
 */
function ownedCode(serial, firstCase) {
  const lower = serial.toLowerCase();
  if (!firstCase.has(lower)) firstCase.set(lower, serial);
  if (firstCase.get(lower) === serial) return `COE-H-${slug(serial)}`;
  return `COE-H-${crypto.createHash('sha1').update(`case|${serial}`).digest('hex').slice(0, 12)}`;
}

/** Stored status of a customer device, the same rule the screen applies on read (Texas today). */
function ownedStatus(result, next, now = new Date()) {
  if (/FAIL/i.test(result || '') || !next) return 'NEEDS_REVIEW';
  const today = now.toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  const due = next.toISOString().slice(0, 10);
  const soon = new Date(Date.parse(`${today}T12:00:00Z`) + 30 * DAY).toISOString().slice(0, 10);
  return due < today ? 'OVERDUE' : due <= soon ? 'EXPIRING' : 'CURRENT';
}

/** The row the loader makes for one device on one customer equipment service. */
function ownedRow({ code, serial, svc, dev, site, customerId, deviceCount }) {
  const date = svc.date ? new Date(`${text(svc.date).slice(0, 10)}T00:00:00.000Z`) : null;
  const valid = date && !Number.isNaN(date.getTime()) ? date : null;
  // No form gives an interval: 12 months from the inspection (client question).
  const next = valid ? new Date(valid.getTime() + 365 * DAY) : null;
  const result = text(dev.result) || null;
  return {
    code,
    description: `${text(svc.form) || 'Equipment'} · ${serial}`,
    customerId: customerId || null,
    customerName: text(svc.company_name),
    wellSite: text(site),
    lastInspectionResult: result,
    lastInspectionAt: valid,
    nextDueAt: next,
    status: ownedStatus(result, next),
    customerOwned: true,
    type: text(svc.form) || null,
    serial,
    formName: text(svc.form) || null,
    submissionNumber: text(svc.submission_number) || null,
    deviceCount,
  };
}

async function calibration(prisma, counts) {
  counts.calibrationSerialsFromRegister = await prisma.$executeRaw`
    UPDATE "FleetCalibration" c SET serial = r.serial, "updatedAt" = now()
    FROM (
      SELECT c2.id, (
        SELECT CASE WHEN upper(trim(g.payload->'fields'->>'Serial #')) = upper(c2."assetCode") THEN NULL
          ELSE NULLIF(trim(g.payload->'fields'->>'Serial #'), '') END
        FROM "HandoffRecord" g
        WHERE g.dataset = 'supp_ref_register_asset_register' AND upper(g.payload->'fields'->>'Asset #') = upper(c2."assetCode")
        LIMIT 1) AS serial
      FROM "FleetCalibration" c2
      WHERE c2.code LIKE 'CAL-H-%' AND (c2.serial IS NULL OR upper(trim(c2.serial)) = upper(c2."assetCode"))) r
    WHERE c.id = r.id AND c.serial IS DISTINCT FROM r.serial`;

  // jsonb ||: keys already stored (app edits) win; only rows missing one of the keys change.
  counts.calibrationFormRefsFilled = await prisma.$executeRaw`
    WITH latest AS (
      SELECT DISTINCT ON (p."assetCode") p."assetCode", h
      FROM "FleetAssetProfile" p, jsonb_array_elements(COALESCE(p.profile->'calibration_history', '[]'::jsonb)) WITH ORDINALITY AS x(h, n)
      WHERE COALESCE(h->>'date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
      ORDER BY p."assetCode", h->>'date' DESC, n),
    add AS (
      SELECT c.id, jsonb_strip_nulls(jsonb_build_object(
        'sourceForm', NULLIF(trim(h->>'source_form'), ''),
        'submissionNumber', NULLIF(trim(h->>'submission_number'), ''),
        'customer', NULLIF(upper(trim(h->>'customer_name')), ''))) AS a
      FROM latest JOIN "FleetCalibration" c ON c."assetCode" = latest."assetCode" AND c.code LIKE 'CAL-H-%')
    UPDATE "FleetCalibrationExtra" e SET extra = add.a || e.extra, "updatedAt" = now()
    FROM add
    WHERE e."calibrationId" = add.id AND EXISTS (SELECT 1 FROM jsonb_object_keys(add.a) k WHERE NOT e.extra ? k)`;

  counts.calibrationsSuperseded = await prisma.$executeRaw`
    UPDATE "FleetCalibration" c SET "supersededAt" = now()
    FROM (
      SELECT id, row_number() OVER (PARTITION BY "assetCode"
        ORDER BY "lastCalAt" DESC NULLS LAST, "createdAt" DESC, id DESC) AS rn
      FROM "FleetCalibration" WHERE "archivedAt" IS NULL) r
    WHERE c.id = r.id AND r.rn > 1 AND c."supersededAt" IS NULL`;
}

async function customerOwned(prisma, counts) {
  const devices = await prisma.$queryRaw`
    SELECT r.payload->>'location_name' AS site, s.v - 'devices' AS svc, jsonb_array_length(s.v->'devices') AS n, d AS dev,
      w."customerId" AS "woCustomer",
      (SELECT c.id FROM "Customer" c WHERE lower(c.name) = lower(trim(s.v->>'company_name')) ORDER BY c.id LIMIT 1) AS "nameCustomer"
    FROM "HandoffRecord" r
    JOIN LATERAL jsonb_array_elements(COALESCE(r.payload->'customer_equipment_services', '[]'::jsonb)) WITH ORDINALITY AS s(v, ord) ON true
    JOIN LATERAL jsonb_array_elements(COALESCE(s.v->'devices', '[]'::jsonb)) AS d ON true
    LEFT JOIN "WorkOrder" w ON w.code = r.payload->>'wo_number'
    WHERE r.dataset = 'work_order' AND COALESCE(trim(d->>'serial_number'), '') <> ''
    ORDER BY r."recordKey", s.ord`;
  const existing = await prisma.customerOwnedEquipment.findMany({
    where: { code: { startsWith: 'COE-H-' } },
    select: { id: true, code: true, serial: true, wellSite: true, lastInspectionAt: true, submissionNumber: true, lastInspectionResult: true, reviewedAt: true, nextDueAt: true, status: true },
  });
  const byCode = new Map(existing.map((row) => [row.code, row]));
  const firstCase = new Map();
  // Existing rows decide which spelling keeps the old code.
  for (const row of existing) {
    if (row.serial && row.code === `COE-H-${slug(row.serial)}`) firstCase.set(row.serial.toLowerCase(), row.serial);
  }

  // Latest inspection per exact serial (the first wins a tie, like the loader).
  const latest = new Map();
  for (const item of devices) {
    const serial = text(item.dev.serial_number);
    const date = text(item.svc.date).slice(0, 10);
    const prev = latest.get(serial);
    if (prev && prev.date >= date) continue;
    latest.set(serial, { ...item, serial, date });
  }

  // Case spellings that never got a row of their own.
  const added = [];
  for (const item of latest.values()) {
    const code = ownedCode(item.serial, firstCase);
    if (byCode.has(code)) continue;
    added.push(ownedRow({
      code,
      serial: item.serial,
      svc: item.svc,
      dev: item.dev,
      site: item.site,
      customerId: item.nameCustomer || item.woCustomer,
      deviceCount: Number(item.n),
    }));
  }
  counts.customerEquipmentCaseSpellingsAdded = added.length
    ? (await prisma.customerOwnedEquipment.createMany({ data: added, skipDuplicates: true })).count
    : 0;

  // "Unknown site" was made up by an earlier load: the work order's location of that inspection, else blank.
  const sites = [];
  for (const row of existing) {
    if (row.wellSite !== 'Unknown site' || !row.serial) continue;
    const day = row.lastInspectionAt?.toISOString().slice(0, 10);
    const match = devices.filter((item) => text(item.dev.serial_number) === row.serial && text(item.svc.date).slice(0, 10) === day);
    const best = match.find((item) => text(item.svc.submission_number) === row.submissionNumber && text(item.site))
      || match.find((item) => text(item.site));
    sites.push([row.id, text(best?.site)]);
  }
  counts.customerEquipmentSitesFilled = 0;
  if (sites.length) {
    counts.customerEquipmentSitesFilled = await prisma.$executeRaw`
      UPDATE "CustomerOwnedEquipment" c SET "wellSite" = v.site, "updatedAt" = now()
      FROM unnest(${sites.map((s) => s[0])}::text[], ${sites.map((s) => s[1])}::text[]) AS v(id, site)
      WHERE c.id = v.id AND c."wellSite" = 'Unknown site'`;
  }

  // Stored status for screens that still read the column (a failed inspection nobody reviewed needs review).
  const statusFixes = [];
  for (const row of existing) {
    // A reviewed failure goes back to its due date.
    const status = ownedStatus(row.reviewedAt ? '' : row.lastInspectionResult, row.nextDueAt);
    if (status !== row.status) statusFixes.push([row.id, status]);
  }
  counts.customerEquipmentStatusRefreshed = 0;
  if (statusFixes.length) {
    counts.customerEquipmentStatusRefreshed = await prisma.$executeRaw`
      UPDATE "CustomerOwnedEquipment" c SET status = v.status::"CustomerOwnedStatus", "updatedAt" = now()
      FROM unnest(${statusFixes.map((s) => s[0])}::text[], ${statusFixes.map((s) => s[1])}::text[]) AS v(id, status)
      WHERE c.id = v.id AND c.status::text <> v.status`;
  }
}

async function run(prisma) {
  const counts = {};
  await calibration(prisma, counts);
  await customerOwned(prisma, counts);
  return counts;
}

module.exports = { run, ownedCode, ownedRow, ownedStatus };
