/**
 * Fill the tables the base handoff loader leaves empty or unlinked.
 *
 * load-handoff.cjs puts customers, locations, work orders, employees and fleet
 * profiles in, and keeps the rest as raw HandoffRecord payloads. The screens read
 * real tables, so this script adds:
 *   - work order line items (WorkOrder.lineItemsSnapshot)
 *   - customer pricing rules (dhs_customer_pricing.json)
 *   - contacts + contact/customer links (WO contact_name / contact_phone)
 *   - location -> customer links, GPS status, and WO -> location re-links
 *   - fleet histories: inspections, calibrations, repair requests (+ WO link by wo_number)
 *   - customer-owned equipment (customer_equipment_services devices)
 *   - employee cycle hours and pay history from the payroll checks
 *   - customer-name aliases, fleet assets that are not on the asset register,
 *     time-off and timesheet rows the base load could not match, and DHS
 *     training certificates whose payroll name was blank
 *
 * Idempotent: rows have deterministic codes and go in with skipDuplicates, updates only
 * set values. Nothing is deleted. Run after load-handoff.cjs:
 *   npm run db:load-handoff-links
 * Reads seeds from DHS_HANDOFF_DIR, apps/api/data/handoff, or the Downloads package.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { PrismaClient } = require('@prisma/client');
const { clientResult } = require('./v8-steps/training.cjs');
const { ownedCode, ownedRow } = require('./v8-steps/fleet-calibration.cjs');

function handoffDir() {
  const candidates = [
    process.env.DHS_HANDOFF_DIR,
    path.join(__dirname, '..', 'data', 'handoff'),
    'C:\\Users\\laiba.nadeem\\Downloads\\handoff_1761',
    'C:\\Users\\laiba.nadeem\\Downloads\\handoff',
  ].filter(Boolean);
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'seeds', 'dhs_seed.json')));
}
const readJson = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const slug = (value) => crypto.createHash('sha1').update(String(value).toLowerCase()).digest('hex').slice(0, 12);
const text = (v) => (v === null || v === undefined ? '' : String(v).trim());

function day(value) {
  if (!value) return null;
  // The day as written: "2023-08-31T00:00:00" or "8/31/2023" would parse in the machine's own zone.
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (ymd) return new Date(Date.UTC(+ymd[1], +ymd[2] - 1, +ymd[3]));
  const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(String(value));
  if (mdy) return new Date(Date.UTC(+mdy[3], +mdy[1] - 1, +mdy[2]));
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()));
}
function addDays(date, n) {
  return date ? new Date(date.getTime() + n * 86400000) : null;
}
function locKey(name, customer) {
  const compact = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (!compact) return '';
  if (/^rig\d+$/.test(compact)) return `${compact}|${String(customer || '').toLowerCase()}`;
  return compact;
}
function rigFallbackKey(rig, customer) {
  return `${rig}|${(String(customer).match(/[a-z0-9]+/) || [''])[0]}`;
}
/** A WIN1252 database (some local copies) can't store other characters, so they are dropped there.
 * UTF8 databases (Render) keep the text exactly as in the handoff, minus NUL, which Postgres rejects. */
let latin1Only = false;
async function checkEncoding(prisma) {
  const [row] = await prisma.$queryRaw`SHOW server_encoding`;
  latin1Only = !/UTF8/i.test(String(row.server_encoding));
}
function storable(value) {
  if (typeof value === 'string') return latin1Only ? value.replace(/[^\u0000-\u00FF]/g, '') : value.replace(/\u0000/g, '');
  if (Array.isArray(value)) return value.map(storable);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = storable(v);
    return out;
  }
  return value;
}
// Course names: keep dashes and quotes as ASCII instead of deleting them, so "FIT TEST — SCOTT" stays matchable.
/** Typographic dashes and quotes as ASCII, so storable() keeps them instead of dropping them. */
function plainPunctuation(value) {
  if (typeof value === 'string') return value.replace(/[\u2013\u2014\u2212]/g, '-').replace(/[\u2018\u2019\u02BC]/g, "'").replace(/[\u201C\u201D]/g, '"');
  if (Array.isArray(value)) return value.map(plainPunctuation);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plainPunctuation(item)]));
  }
  return value;
}
function courseLabel(value) {
  return storable(plainPunctuation(String(value)));
}

/** Renames course labels saved before courseLabel() existed (the dash was dropped, leaving two spaces). */
async function renameStrippedCourseLabels(prisma, people, counts) {
  const renames = new Map();
  for (const person of people) {
    for (const cert of person.certifications || []) {
      const raw = cert.cert_name || cert.cert_type || 'Training';
      const before = storable(raw);
      const after = courseLabel(raw);
      if (before === after) continue;
      // one old label read two ways would be a guess; leave those alone
      renames.set(before, renames.has(before) && renames.get(before) !== after ? null : after);
    }
  }
  const pairs = [...renames].filter(([, after]) => after);
  if (!pairs.length) return;
  const from = pairs.map(([before]) => before);
  const to = pairs.map(([, after]) => after);
  counts.trainingCertLabelsFixed = await prisma.$executeRaw`
    UPDATE "TrainingCertificate" t SET label = v.after
    FROM unnest(${from}::text[], ${to}::text[]) AS v(before, after) WHERE t.label = v.before`;
  counts.trainingRecordTopicsFixed = await prisma.$executeRaw`
    UPDATE "TrainingRecord" r SET topic = v.after
    FROM unnest(${from}::text[], ${to}::text[]) AS v(before, after) WHERE r.topic = v.before`;
}

/** Keeps the client's name and pricing reference files in the database so the app can use them. */
async function loadReferenceFiles(prisma, root, counts) {
  const seeds = path.join(root, 'seeds');
  const read = (file) => (fs.existsSync(path.join(seeds, file)) ? JSON.parse(fs.readFileSync(path.join(seeds, file), 'utf8')) : null);
  const rows = [];
  const add = (dataset, key, payload) => key && rows.push({ dataset, recordKey: storable(String(key)), payload: storable(payload) });
  for (const row of read('dhs_person_name_map.json')?.names || []) add('person_name_map', row.raw_name, row);
  for (const row of read('dhs_payroll_name_aliases.json') || []) add('payroll_name_alias', row.ticket_name, row);
  const customers = read('dhs_customer_name_aliases.json');
  for (const row of customers?.applied || []) add('customer_name_alias', row.raw_name, row);
  for (const row of customers?.ambiguous_not_applied || []) add('customer_name_ambiguous', row.raw_name, row);
  for (const row of read('dhs_customer_pricing.json') || []) add('customer_pricing', row.customer_internal_id || row.customer_name, row);
  let added = 0;
  for (let i = 0; i < rows.length; i += 500) {
    added += (await prisma.handoffRecord.createMany({ data: rows.slice(i, i + 500), skipDuplicates: true })).count;
  }
  counts.referenceRowsAdded = added;
}

/**
 * Fills new columns on rows an earlier run already created (createMany skips them).
 * Only empty columns are filled, so edits made in the app are kept.
 */
async function fillByCode(prisma, table, rows, columns, ints = []) {
  const list = rows.filter((row) => row.code && columns.some((column) => row[column] != null));
  let filled = 0;
  for (let i = 0; i < list.length; i += 2000) {
    const chunk = list.slice(i, i + 2000);
    const params = [chunk.map((row) => storable(String(row.code)))];
    for (const column of columns) params.push(chunk.map((row) => (row[column] == null ? null : storable(String(row[column])))));
    const cast = (column) => (ints.includes(column) ? '::int' : '');
    const sets = columns.map((column, n) => `"${column}" = COALESCE(t."${column}", v.c${n}${cast(column)})`).join(', ');
    const empty = columns.map((column, n) => `(t."${column}" IS NULL AND v.c${n} IS NOT NULL)`).join(' OR ');
    const unnest = params.map((_, n) => `$${n + 1}::text[]`).join(', ');
    const names = ['code', ...columns.map((_, n) => `c${n}`)].join(', ');
    filled += await prisma.$executeRawUnsafe(
      `UPDATE "${table}" t SET ${sets} FROM unnest(${unnest}) AS v(${names}) WHERE t.code = v.code AND (${empty})`,
      ...params,
    );
  }
  return filled;
}

/** Work order links the client asked to have as real tables and columns, from the handoff already in the database. */
async function fillWorkOrderLinks(prisma, orders, workIds, counts) {
  const seen = new Set();
  const workOrders = [];
  const assets = [];
  const tickets = new Map();
  for (const o of orders) {
    const code = woCodeOf(o, seen);
    const workOrderId = workIds.get(code);
    if (!workOrderId) continue;
    workOrders.push({ code, revenueSource: text(o.revenue_source) || null, submissionNumber: text(o.submission_number) || null });
    for (const assetCode of new Set((o.fleet_assets || []).map(text).filter(Boolean))) assets.push({ workOrderId, assetCode });
    // load-handoff.cjs names the ticket after the plain work order number; the first order wins
    const ticketCode = `ST-${text(o.wo_number) || `SUB-${String(o.submission_number).replace(/\s+/g, '-')}`}`.slice(0, 80);
    if (o.total_revenue_amount && !tickets.has(ticketCode)) {
      const numbers = (o.sales_ticket_numbers || []).map(text).filter(Boolean);
      tickets.set(ticketCode, {
        code: ticketCode,
        formName: text(o.revenue_source).replace(/_/g, ' ').replace(/\+/g, ' + ').toUpperCase() || null,
        submissionNumber: numbers.join(', ') || text(o.submission_number) || null,
      });
    }
  }
  counts.workOrderRefsFilled = await fillByCode(prisma, 'WorkOrder', workOrders, ['revenueSource', 'submissionNumber']);
  counts.salesTicketFormRefsFilled = await fillByCode(prisma, 'SalesTicket', [...tickets.values()], ['formName', 'submissionNumber']);
  await create(prisma, 'workOrderAsset', assets, 1000);
  counts.workOrderAssetLinks = await prisma.workOrderAsset.count();
  counts.workOrderPhotosAdded = await prisma.$executeRaw`
    INSERT INTO "WorkOrderPhoto" (id, "workOrderId", "storageKey", "mediaId", kind, "formName", "columnName")
    SELECT gen_random_uuid()::text, w.id, p->>'storage_key', p->>'link_id', p->>'kind', p->>'form_name', p->>'column_name'
    FROM "HandoffRecord" h
    JOIN "WorkOrder" w ON w.code = h."recordKey"
    CROSS JOIN LATERAL jsonb_array_elements(h.payload) AS p
    WHERE h.dataset = 'media_wo' AND jsonb_typeof(h.payload) = 'array' AND COALESCE(p->>'storage_key', '') <> ''
    ON CONFLICT ("workOrderId", "storageKey") DO NOTHING`;
  counts.permitFormRefsFilled = await prisma.$executeRaw`
    UPDATE "SafetyFormSubmission" s
    SET "submissionNumber" = COALESCE(s."submissionNumber", s.values->>'submission_number'),
        "formName" = COALESCE(s."formName", s.values->>'source_form', f.title)
    FROM "SafetyForm" f
    WHERE f.id = s."formId" AND s.values ? 'submission_number'
      AND (s."submissionNumber" IS NULL OR s."formName" IS NULL)`;
}

async function batches(rows, size, write) {
  for (let i = 0; i < rows.length; i += size) await write(rows.slice(i, i + size));
}
async function pool(items, size, worker) {
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) await worker(items[next++]);
  }));
}
const create = (prisma, model, rows, size = 500) =>
  batches(rows, size, (chunk) => prisma[model].createMany({ data: chunk.map(storable), skipDuplicates: true }));

function customerCodeOf(order) {
  const named = text(order.customer_name);
  return order.customer_id ? String(order.customer_id) : named ? `NM-${slug(named)}` : 'UNASSIGNED';
}
function woCodeOf(order, seen) {
  let code = text(order.wo_number) || `SUB-${String(order.submission_number).replace(/\s+/g, '-')}`;
  if (seen.has(code)) code = `${code}-${slug(order.submission_number)}`;
  seen.add(code);
  return code;
}

// Fleet result mapping
function inspectionResult(raw) {
  const r = text(raw).toUpperCase();
  if (!r) return { result: 'NOT_DONE', status: 'MISSING' };
  if (r.includes('OUT OF SERVICE') || r.includes('REQUIRES')) return { result: 'FAILED', status: 'NEEDS_REVIEW' };
  if (r.startsWith('FLAGGED') || r === 'FAIR') return { result: 'PASS_WITH_FINDINGS', status: 'NEEDS_REVIEW' };
  return { result: 'PASS', status: 'COMPLETE' };
}
function calStatus(next) {
  if (!next) return 'CURRENT';
  const left = (next.getTime() - Date.now()) / 86400000;
  return left < 0 ? 'OVERDUE' : left <= 30 ? 'DUE_SOON' : 'CURRENT';
}

/**
 * First names on the Dec 2025 xlsx. Bill, Zeke, Colin, Danial and the two Carlos
 * rows match one payroll employee. Dez, Pete, Isaac and John are the same person
 * as the full name written beside them on those work orders (desmond haynes,
 * pedro martinez, isaac castillo, john warnock).
 */
const SHEET_FIRST_NAMES = {
  bill: 'WARD, WILLIAM',
  zeke: 'MORALES, EZEKIEL',
  colin: 'ARCHER-PAUCHET, MICHAEL',
  danial: 'MOSER, DANIAL',
  'carlos b': 'BERNAL, CARLOS',
  'carlos h': 'HERNANDEZ, CARLOS',
  dez: 'HAYNES, DESMOND',
  pete: 'MARTINEZ, PEDRO',
  isaac: 'CASTILLO, ISAAC',
  john: 'WARNOCK, JOHN',
};

function payrollKey(raw) {
  const parts = String(raw || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return '';
  return `${parts[parts.length - 1]}, ${parts.slice(0, -1).join(' ')}`.toUpperCase();
}

// Same form fields as load-handoff.cjs ("NO_APPROVAL_FIELD" is not an approval).
const { formFields: timeOffForm } = require('./v8-steps/time-off.cjs');

function timeCategory(value) {
  const label = String(value || '').toUpperCase();
  if (label.includes('OVER') || label.includes('OT')) return 'OVERTIME';
  if (label.includes('NON')) return 'NON_BILLABLE';
  if (label.includes('TRAIN')) return 'ON_JOB_TRAINING';
  return 'REGULAR';
}

function trainingKind(cert) {
  const label = `${cert.cert_type || ''} ${cert.cert_name || ''}`.toUpperCase();
  if (label.includes('FIT')) return 'FIT_TEST';
  if (label.includes('SSE')) return 'SSE';
  if (label.includes('BBS') || label.includes('SAFETY MEETING')) return 'BBS';
  return 'GENERAL';
}

async function applyCustomerAliases(prisma, root, orders, customerIds) {
  const file = path.join(root, 'seeds', 'dhs_customer_name_aliases.json');
  if (!fs.existsSync(file)) return 0;
  const applied = new Map();
  for (const row of JSON.parse(fs.readFileSync(file, 'utf8')).applied || []) {
    if (row.raw_name && row.customer_id) applied.set(String(row.raw_name).toLowerCase(), row);
  }
  const needed = new Map();
  for (const order of orders) {
    if (order.customer_id) continue;
    const alias = applied.get(text(order.customer_name).toLowerCase());
    if (alias) needed.set(String(alias.customer_id), alias);
  }
  for (const [code, alias] of needed) {
    if (customerIds.has(code)) continue;
    const existing = await prisma.customer.findFirst({
      where: { name: { equals: alias.customer_name, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existing) {
      customerIds.set(code, existing.id);
      continue;
    }
    const created = await prisma.customer.create({
      data: storable({ code, name: alias.customer_name, status: 'ACTIVE' }),
      select: { id: true },
    });
    customerIds.set(code, created.id);
  }
  const seen = new Set();
  let updated = 0;
  for (const order of orders) {
    const code = woCodeOf(order, seen);
    if (order.customer_id) continue;
    const alias = applied.get(text(order.customer_name).toLowerCase());
    if (!alias) continue;
    const customerId = customerIds.get(String(alias.customer_id));
    order.customer_id = String(alias.customer_id);
    order.customer_name = alias.customer_name;
    if (!customerId) continue;
    const result = await prisma.workOrder.updateMany({ where: { code }, data: { customerId } });
    updated += result.count;
  }
  return updated;
}

async function fillPeopleGaps(prisma, root, counts) {
  const employees = await prisma.employee.findMany({
    where: { OR: [{ code: { startsWith: 'PAY-' } }, { code: { startsWith: 'TRN-' } }, { code: { startsWith: 'EXT-' } }] },
    select: { id: true, code: true, displayName: true },
  });
  const employeeIds = new Map();
  for (const row of employees) {
    if (row.code.startsWith('EXT-')) continue;
    if (row.displayName) employeeIds.set(row.displayName, row.id);
  }
  const payrollNames = new Set([...employeeIds.keys()]);
  const nameMap = new Map();
  const names = readJson(root, 'seeds/dhs_person_name_map.json');
  for (const row of names.names || []) {
    if (row.raw_name && row.employee_key && payrollNames.has(row.employee_key)) {
      nameMap.set(String(row.raw_name).toLowerCase(), row.employee_key);
    }
  }
  const aliasFile = path.join(root, 'seeds', 'dhs_payroll_name_aliases.json');
  if (fs.existsSync(aliasFile)) {
    for (const row of JSON.parse(fs.readFileSync(aliasFile, 'utf8'))) {
      if (!row.ticket_name || !row.adp_name || row.confidence === 'medium') continue;
      if (payrollNames.has(row.adp_name)) nameMap.set(String(row.ticket_name).toLowerCase(), row.adp_name);
    }
  }
  const resolveName = (raw) => {
    const key = String(raw || '').trim().toLowerCase();
    if (!key) return null;
    const mapped = nameMap.get(key) || payrollKey(key);
    return mapped && employeeIds.get(mapped) ? mapped : null;
  };
  const resolveSheet = (raw) => {
    const nick = SHEET_FIRST_NAMES[String(raw || '').trim().toLowerCase()];
    if (nick && employeeIds.get(nick)) return nick;
    return resolveName(raw);
  };

  const offRows = [];
  for (const row of readJson(root, 'seeds/dhs_timeoff_seed.json')) {
    const raw = String(row.employee_name || '').trim();
    if (resolveName(raw)) continue;
    const fixed = raw.replace(/a;varado/gi, 'alvarado');
    const pieces = fixed.toLowerCase() === 'ruby garcia candis ruiz' ? ['ruby garcia', 'candis ruiz'] : [fixed];
    const start = day(row.start_date);
    if (!start) continue;
    for (const piece of pieces) {
      const payroll = resolveName(piece);
      const employeeId = payroll ? employeeIds.get(payroll) : null;
      if (!employeeId) continue;
      offRows.push({
        employeeId,
        ...timeOffForm(row),
        startDate: start,
        startLabel: String(row.start_date || ''),
        dayCount: Number(row.days) || 1,
        requestedLabel: String(row.request_date || row.start_date || ''),
        adminNote: `HANDOFF-GAP|${row.submission_number || raw}|${row.start_date}|${employeeId}`,
      });
    }
  }
  const offNotes = new Set(offRows.map((row) => row.adminNote));
  if (offNotes.size) {
    const have = await prisma.timeOffRequest.findMany({
      where: { adminNote: { in: [...offNotes] } },
      select: { adminNote: true },
    });
    const seenNotes = new Set(have.map((row) => row.adminNote));
    const fresh = offRows.filter((row) => !seenNotes.has(row.adminNote));
    await batches(fresh, 200, (chunk) => prisma.timeOffRequest.createMany({ data: chunk.map(storable) }));
  }
  counts.timeOffGaps = offRows.length;

  const entryRows = [];
  for (const row of readJson(root, 'seeds/dhs_timesheet_entries_seed.json')) {
    if (row.employee_key) continue;
    const payroll = resolveSheet(row.employee_name_raw);
    const employeeId = payroll ? employeeIds.get(payroll) : null;
    const workDate = day(row.work_date || row.pay_week_start);
    if (!employeeId || !workDate) continue;
    entryRows.push({
      employeeId,
      workDate,
      cycleLabel: row.pay_week_start || 'HANDOFF',
      workOrderCode: row.wo_number || null,
      category: timeCategory(row.time_type),
      clockIn: row.clock_in || null,
      clockOut: row.clock_out || null,
      source: 'IMPORTED',
      hours: Number(row.total_hours) || 0,
      billable: !row.no_wo,
      status: 'APPROVED',
      customerName: null,
      jobSiteLabel: 'HANDOFF',
      importKey: row.entry_id,
    });
  }
  const entryKeys = entryRows.map((row) => row.importKey);
  if (entryKeys.length) {
    // Rows loaded before importKey existed carry the key in their admin note (v8-steps/time-entries.cjs moves it).
    const have = await prisma.timeEntry.findMany({
      where: { OR: [{ importKey: { in: entryKeys } }, { adminNote: { in: entryKeys.map((k) => `HANDOFF-GAP|${k}`) } }] },
      select: { importKey: true, adminNote: true },
    });
    const seenKeys = new Set(have.map((row) => row.importKey ?? row.adminNote.slice('HANDOFF-GAP|'.length)));
    const fresh = entryRows.filter((row) => !seenKeys.has(row.importKey));
    await batches(fresh, 200, (chunk) => prisma.timeEntry.createMany({ data: chunk.map(storable) }));
  }
  counts.timesheetGaps = entryRows.length;

  const training = readJson(root, 'seeds/dhs_training_seed.json');
  const extraPeople = [];
  const toCreate = [];
  for (const person of training) {
    if (person.payroll_name && employeeIds.has(person.payroll_name)) {
      // load-handoff.cjs already made their certificates but no dated training records
      extraPeople.push({ person, employeeId: employeeIds.get(person.payroll_name), recordsOnly: true });
      continue;
    }
    const external = person.person_category === 'external_trainee';
    if (!external) {
      const payroll = resolveName(person.employee_name);
      if (payroll) {
        extraPeople.push({ person, employeeId: employeeIds.get(payroll) });
        continue;
      }
      if (person.person_category !== 'dhs_listed_not_in_payroll') continue;
    }
    const displayName = text(person.employee_name);
    if (!displayName) continue;
    const identity = [displayName, ...(person.companies || []), person.latest_date || '', person.certification_count || ''].join('|');
    const code = `${external ? 'EXT' : 'TRN'}-${slug(identity)}`;
    const bits = displayName.split(/\s+/);
    extraPeople.push({ person, code });
    toCreate.push({
      code,
      firstName: bits[0] || 'Field',
      // single-name trainees keep their one name (no made-up last name)
      lastName: bits.slice(1).join(' '),
      displayName,
      // The training file gives no job title for listed staff: none is made up.
      roleTitle: external ? 'External trainee' : '',
      jobTitle: external ? 'External trainee' : null,
      employmentType: external ? 'EXTERNAL' : 'FULL-TIME',
      status: 'ACTIVE',
      mobileAppAccess: !external,
      sendInvite: false,
    });
  }
  await batches(toCreate, 200, (chunk) => prisma.employee.createMany({ data: chunk.map(storable), skipDuplicates: true }));
  const createdIds = new Map();
  const codes = toCreate.map((row) => row.code);
  for (let i = 0; i < codes.length; i += 500) {
    const rows = await prisma.employee.findMany({
      where: { code: { in: codes.slice(i, i + 500) } },
      select: { id: true, code: true },
    });
    for (const row of rows) createdIds.set(row.code, row.id);
  }
  for (const item of extraPeople) {
    if (!item.employeeId && item.code) item.employeeId = createdIds.get(item.code);
  }
  const linked = extraPeople.filter((item) => item.employeeId);
  await renameStrippedCourseLabels(prisma, training, counts);
  // Earlier runs re-added the same certificates; keep the first copy of each.
  counts.trainingCertDuplicatesRemoved = await prisma.$executeRaw`
    DELETE FROM "TrainingCertificate" t USING "TrainingCertificate" k
    WHERE t."employeeId" = k."employeeId" AND t.label = k.label AND t."fileName" = k."fileName"
      AND t."expiryAt" IS NOT DISTINCT FROM k."expiryAt" AND t."fileName" ~ '[0-9]{6,}-[A-Z]+$'
      AND (t."createdAt", t.id) > (k."createdAt", k.id)`;
  const extraIds = [...new Set(linked.map((row) => row.employeeId))];
  const haveCerts = new Set();
  const haveRecords = new Set();
  for (let i = 0; i < extraIds.length; i += 500) {
    const ids = extraIds.slice(i, i + 500);
    const [certs, records] = await Promise.all([
      prisma.trainingCertificate.findMany({
        where: { employeeId: { in: ids } },
        select: { employeeId: true, label: true, fileName: true },
      }),
      prisma.trainingRecord.findMany({
        where: { employeeId: { in: ids }, topicCode: { startsWith: 'HO-' } },
        select: { employeeId: true, topicCode: true },
      }),
    ]);
    for (const row of certs) haveCerts.add(`${row.employeeId}|${row.label}|${row.fileName || ''}`);
    for (const row of records) haveRecords.add(`${row.employeeId}|${row.topicCode}`);
  }
  const certs = [];
  const records = [];
  for (const { person, employeeId, recordsOnly } of linked) {
    const company = (person.companies || []).filter(Boolean).join(', ');
    for (const cert of person.certifications || []) {
      const rawLabel = cert.cert_name || cert.cert_type || 'Training';
      // the client's own result (FAIL, ROSTERED, ratings...), not VERIFIED/COMPLETE for every row
      const result = clientResult(cert);
      // compare on the stored label, never the raw name, or every run re-adds the certificate
      const label = courseLabel(rawLabel);
      const fileName = cert.submission_number ? String(cert.submission_number) : '';
      const certKey = `${employeeId}|${label}|${fileName}`;
      if (!recordsOnly && !haveCerts.has(certKey)) {
        haveCerts.add(certKey);
        certs.push({
          employeeId,
          label,
          expiryAt: day(cert.expiration_date),
          verification: result.verification,
          // the roster / form that certifies it, as on the record; the instructor stays on the record
          issuingBody: cert.source_form || null,
          fileName: fileName || null,
        });
      }
      const topicCode = `HO-${slug(`${fileName}|${rawLabel}|${cert.date_completed || ''}`)}`;
      const recordKey = `${employeeId}|${topicCode}`;
      if (haveRecords.has(recordKey)) continue;
      haveRecords.add(recordKey);
      records.push({
        employeeId,
        topic: label,
        topicCode,
        kind: trainingKind(cert),
        completedAt: day(cert.date_completed),
        expiryAt: day(cert.expiration_date),
        instructor: cert.instructor || null,
        issuingBody: cert.source_form || null,
        verification: result.verification,
        status: result.status,
        score: result.score,
        submissionNumber: fileName || null,
        certType: cert.cert_type ? String(cert.cert_type).trim() : null,
        notes: company || null,
      });
    }
  }
  await batches(certs, 200, (chunk) => prisma.trainingCertificate.createMany({ data: chunk.map(storable) }));
  await batches(records, 200, (chunk) => prisma.trainingRecord.createMany({ data: chunk.map(storable) }));
  counts.trainingPeopleAdded = linked.filter((item) => !item.recordsOnly).length;
  counts.trainingCertsAdded = certs.length;
  counts.trainingRecordsAdded = records.length;
}

/** Hours on a sales ticket line: the per-hour items (tech / rescue / site safety time). */
const HOURLY_ITEM = /PER HOUR|TECH TIME/i;

/**
 * Close the work order cycle the base load leaves open:
 *   - every technician on a WO gets a dispatch assignment, not only single-name WOs
 *     ("carlos bernal, desmond haynes" used to link nobody)
 *   - timesheet rows point at the WO code the screens use (the sheet types 46005143-WO)
 *   - the WO's sales ticket carries the hours, rate and technician from its line items
 */
async function linkWorkOrderCycle(prisma, root, orders, workIds, counts) {
  const employeeIds = new Map();
  for (const row of await prisma.employee.findMany({
    where: { OR: [{ code: { startsWith: 'PAY-' } }, { code: { startsWith: 'TRN-' } }] },
    select: { id: true, displayName: true },
  })) if (row.displayName) employeeIds.set(row.displayName, row.id);
  const nameMap = new Map();
  for (const row of readJson(root, 'seeds/dhs_person_name_map.json').names || []) {
    // medium-confidence aliases and ambiguous names wait for the client
    if (!row.raw_name || !row.employee_key || ['alias_medium', 'ambiguous'].includes(row.match_method)) continue;
    nameMap.set(String(row.raw_name).toLowerCase(), row.employee_key);
  }
  const resolve = (raw) => {
    const key = text(raw).toLowerCase();
    const payroll = SHEET_FIRST_NAMES[key] || nameMap.get(key) || payrollKey(key);
    return employeeIds.get(payroll) || null;
  };
  const techIds = (raw) => {
    const whole = text(raw).toLowerCase();
    if (!whole) return [];
    const parts = whole === 'ruby garcia candis ruiz' ? ['ruby garcia', 'candis ruiz'] : whole.split(/\s*(?:,|&|\/|;|\band\b)\s*/);
    const ids = resolve(whole) ? [resolve(whole)] : parts.map(resolve);
    return [...new Set(ids.filter(Boolean))];
  };

  const have = new Set((await prisma.dispatchAssignment.findMany({ select: { workOrderId: true, employeeId: true } }))
    .map((row) => `${row.workOrderId}|${row.employeeId}`));
  const seen = new Set();
  const assignments = [];
  const tickets = [];
  const ticketTechs = [];
  for (const o of orders) {
    const code = woCodeOf(o, seen);
    const workOrderId = workIds.get(code);
    if (!workOrderId) continue;
    const techs = techIds(o.tech_name);
    const scheduled = day(o.job_date || o.wo_date);
    for (const employeeId of techs) {
      if (!scheduled || have.has(`${workOrderId}|${employeeId}`)) continue;
      have.add(`${workOrderId}|${employeeId}`);
      assignments.push({ workOrderId, employeeId, scheduledDate: scheduled, jobType: 'VISIT', status: 'ACCEPTED', acceptedAt: scheduled, notes: o.tech_name || null });
    }
    const hourly = (o.sales_line_items || []).filter((line) => HOURLY_ITEM.test(line.item || ''));
    const hours = hourly.reduce((sum, line) => sum + (Number(line.quantity) || 0), 0);
    // the WO's technician is the ticket's, with or without an hourly line (mileage-only and rental tickets too)
    if (techs[0]) ticketTechs.push([`ST-${code}`.slice(0, 80), techs[0]]);
    if (hours <= 0) continue;
    tickets.push({
      code: `ST-${code}`.slice(0, 80),
      data: {
        submittedHours: Math.round(hours * 10) / 10,
        billedHours: Math.round(hours * 10) / 10,
        submittedRate: Number(hourly[0]?.unit_price) || 0,
        employeeId: techs[0] || null,
        locationLabel: text(o.location_name) || null,
        jobDateLabel: text(o.job_date || o.wo_date).slice(0, 10) || null,
      },
    });
  }
  await create(prisma, 'dispatchAssignment', assignments, 200);
  counts.technicianAssignmentsAdded = assignments.length;
  await pool(tickets, 20, ({ code, data }) => prisma.salesTicket.updateMany({ where: { code, submittedHours: 0 }, data: storable(data) }).catch(() => {}));
  // only tickets still at 0 hours are filled: this runs on every API start and must not undo edits
  counts.salesTicketsChecked = tickets.length;
  counts.salesTicketTechsFilled = await prisma.$executeRaw`
    UPDATE "SalesTicket" st SET "employeeId" = v.emp, "updatedAt" = now()
    FROM unnest(${ticketTechs.map((t) => t[0])}::text[], ${ticketTechs.map((t) => t[1])}::text[]) AS v(code, emp)
    WHERE st.code = v.code AND st."employeeId" IS NULL`;

  // Timesheet WO field → the WO code, through the WO submission the parser matched.
  const codeBySubmission = new Map();
  const seen2 = new Set();
  for (const o of orders) codeBySubmission.set(String(o.submission_number), woCodeOf(o, seen2));
  const fixes = new Map();
  for (const row of readJson(root, 'seeds/dhs_timesheet_entries_seed.json')) {
    const raw = text(row.wo_number);
    const code = codeBySubmission.get(text(row.wo_submission_number));
    if (!raw || !code || raw === code) continue;
    // a typed value that the parser tied to two different WOs is left alone
    fixes.set(raw, fixes.has(raw) && fixes.get(raw) !== code ? null : code);
  }
  let relinked = 0;
  await pool([...fixes].filter(([, code]) => code), 20, async ([raw, code]) => {
    const result = await prisma.timeEntry.updateMany({ where: { jobSiteLabel: 'HANDOFF', workOrderCode: raw }, data: { workOrderCode: code } });
    relinked += result.count;
  });
  counts.timesheetRowsLinkedToWorkOrder = relinked;
}

// GoCanvas forms behind the handoff records, for Settings > Forms archived (replaces the sample list).
const SAMPLE_ARCHIVED = {
  'WORK ORDER (LEGACY)': 186, 'WEEKLY TIMESHEET & REPORT': 312, 'TIME OFF REQUEST': 88, 'REPAIR / REPLACE REQUEST': 41,
  'TRUCK INSPECTION': 220, 'TRUCK INVENTORY': 96, 'TRAINING ROSTER': 64, 'FIT TESTING FORM': 120, 'SSE / TRAINING PACKET': 47,
};
const FORM_DATE_KEYS = ['date', 'inspection_date', 'incident_date', 'observation_date', 'date_completed', 'rental_date', 'start_date', 'submission_date', 'job_date'];
async function archivedForms(prisma, root, counts) {
  const forms = new Map();
  const add = (name, category, row) => {
    const key = text(name).toUpperCase();
    if (!key) return;
    const form = forms.get(key) || { category, subs: 0, last: '' };
    form.subs += 1;
    const when = FORM_DATE_KEYS.map((k) => text(row && row[k]).slice(0, 10)).find((v) => /^\d{4}-\d{2}-\d{2}$/.test(v)) || '';
    if (when > form.last) form.last = when;
    forms.set(key, form);
  };
  for (const o of readJson(root, 'seeds/dhs_seed.json')) {
    for (const f of o.ptw_forms || []) add(f.source_form, 'SAFETY', f);
    for (const f of o.customer_equipment_services || []) add(f.form, 'OPERATIONS', f);
    for (const f of o.other_revenue_documents || []) add(f.form, 'OPERATIONS', f);
  }
  for (const a of readJson(root, 'seeds/dhs_fleet_seed.json')) {
    for (const k of ['calibration_history', 'inspection_history', 'maintenance_history', 'rental_usage', 'repair_requests']) {
      for (const r of a[k] || []) add(r.source_form, 'FLEET', r);
    }
  }
  const site = readJson(root, 'seeds/dhs_jobsite_compliance_seed.json');
  for (const k of ['air_quality_readings', 'site_equipment_inspections']) for (const r of site[k] || []) add(r.source_form, 'COMPLIANCE', r);
  const safety = readJson(root, 'seeds/dhs_safety_seed.json');
  for (const k of ['incidents', 'bbs_observations', 'audits']) for (const r of safety[k] || []) add(r.source_form, 'SAFETY', r);
  for (const person of readJson(root, 'seeds/dhs_training_seed.json')) for (const r of person.certifications || []) add(r.source_form, 'TRAINING', r);

  // Drop the sample rows only while they still hold their sample counts (an edited row is kept).
  const existing = await prisma.archivedCanvas.findMany({ select: { id: true, name: true, subs: true } });
  const samples = existing.filter((row) => SAMPLE_ARCHIVED[row.name] === row.subs).map((row) => row.id);
  if (samples.length) await prisma.archivedCanvas.deleteMany({ where: { id: { in: samples } } });
  const kept = new Map(existing.filter((row) => !samples.includes(row.id)).map((row) => [row.name, row.id]));
  const ordered = [...forms.entries()].sort((a, b) => b[1].subs - a[1].subs);
  let added = 0;
  for (const [i, [name, form]] of ordered.entries()) {
    const data = { category: form.category, subs: form.subs, lastLabel: form.last || '—' };
    if (kept.has(name)) {
      await prisma.archivedCanvas.update({ where: { id: kept.get(name) }, data });
    } else {
      await prisma.archivedCanvas.create({ data: { name, version: 'GOCANVAS', reason: 'IMPORTED FROM THE GOCANVAS HANDOFF', window: 'CURRENT', sortOrder: i + 1, ...data } });
      added += 1;
    }
  }
  counts.archivedFormSamplesRemoved = samples.length;
  counts.archivedFormsFromHandoff = forms.size;
  counts.archivedFormsAdded = added;
}

async function main() {
  const root = handoffDir();
  if (!root) {
    console.error('Handoff folder not found. Set DHS_HANDOFF_DIR.');
    process.exitCode = 1;
    return;
  }
  const prisma = new PrismaClient();
  const counts = {};
  try {
    await checkEncoding(prisma);
    console.log(`Linking handoff data from ${root}`);
    // First, so its file reads are freed before the work orders are held for the rest of the run.
    await archivedForms(prisma, root, counts);
    const orders = readJson(root, 'seeds/dhs_seed.json');

    // ---- id maps ----------------------------------------------------------
    const customerIds = new Map();
    for (const row of await prisma.customer.findMany({ select: { id: true, code: true } })) customerIds.set(row.code, row.id);
    if (!customerIds.size) {
      console.error('No customers in the database. Run npm run db:load-handoff first.');
      process.exitCode = 1;
      return;
    }
    const aliasUpdates = await applyCustomerAliases(prisma, root, orders, customerIds);
    counts.customerAliasWorkOrders = aliasUpdates;
    // WO customer_id is the NetSuite internal id (it matches customer_internal_id in the pricing file).
    // The code stays as-is because the loaders find customers by code.
    counts.customerNetsuiteIdsFilled = await prisma.$executeRaw`
      UPDATE "Customer" c SET "netsuiteId" = c.code
      WHERE c.code ~ '^[0-9]+$' AND COALESCE(c."netsuiteId", '') = ''
        AND NOT EXISTS (SELECT 1 FROM "Customer" o WHERE lower(o."netsuiteId") = lower(c.code))`;
    const unassigned = customerIds.get('UNASSIGNED');
    const workIds = new Map();
    for (const row of await prisma.workOrder.findMany({ select: { id: true, code: true } })) workIds.set(row.code, row.id);

    // name -> customer code, from the work orders (customer_id wins over a typed name)
    const customerByName = new Map();
    for (const o of orders) {
      const name = text(o.customer_name).toLowerCase();
      if (!name) continue;
      const code = customerCodeOf(o);
      const have = customerByName.get(name);
      if (!have || (have.startsWith('NM-') && !code.startsWith('NM-'))) customerByName.set(name, code);
    }
    const idByName = (name) => {
      const code = customerByName.get(text(name).toLowerCase());
      return code ? customerIds.get(code) || null : null;
    };

    // ---- 1. work order line items + locations -----------------------------
    console.log('Work order line items');
    const seen = new Set();
    const woItems = [];
    for (const o of orders) {
      const code = woCodeOf(o, seen);
      const lines = [...(o.sales_line_items || []), ...(o.other_revenue_line_items || [])];
      if (lines.length) woItems.push({ code, lines });
    }
    await pool(woItems, 20, async ({ code, lines }) => {
      await prisma.workOrder.updateMany({ where: { code }, data: { lineItemsSnapshot: storable(plainPunctuation(lines)) } }).catch(() => {});
    });
    counts.workOrderLineItems = woItems.length;

    console.log('Locations: customer links and GPS');
    const locations = readJson(root, 'seeds/dhs_locations_seed.json');
    const locByCode = new Map();
    for (const row of await prisma.location.findMany({ where: { code: { startsWith: 'LOC-' } }, select: { id: true, code: true, customerId: true } })) locByCode.set(row.code, row);
    let relinked = 0;
    const seenLoc = new Set();
    await pool(locations, 20, async (row) => {
      const key = locKey(row.location_name, row.customer_name);
      if (!key || seenLoc.has(key)) return;
      seenLoc.add(key);
      const loc = locByCode.get(`LOC-${slug(key)}`);
      if (!loc) return;
      const data = {};
      const customerId = idByName(row.customer_name);
      if (customerId && loc.customerId !== customerId && (loc.customerId === unassigned || !loc.customerId)) {
        data.customerId = customerId;
        relinked++;
      }
      if (row.gps_status) data.gpsStatus = String(row.gps_status);
      if (Object.keys(data).length) await prisma.location.update({ where: { id: loc.id }, data }).catch(() => {});
    });
    counts.locationsRelinkedToCustomer = relinked;

    // WOs without a location: match on the location key
    const locsByKey = new Map();
    for (const row of locations) {
      const key = locKey(row.location_name, row.customer_name);
      if (key && !locsByKey.has(key)) locsByKey.set(key, `LOC-${slug(key)}`);
    }
    // Rig keys embed the customer's spelling ("Brigade Odessa" vs "BRIGADE ENERGY - ODESSA"): fall back to the
    // same rig number under a customer with the same first word. Several fits are spellings of one customer
    // (SKY ENTERPRISES / Sky / SKY ENTERPRISE), so the first wins.
    const rigByFirstWord = new Map();
    for (const [key, locCode] of locsByKey) {
      const [rig, customer] = key.split('|');
      if (customer === undefined) continue;
      const k = rigFallbackKey(rig, customer);
      if (!rigByFirstWord.has(k)) rigByFirstWord.set(k, locCode);
    }
    const locCodeFor = (name, customer) => {
      const key = locKey(name, customer);
      if (locsByKey.has(key)) return locsByKey.get(key);
      const [rig, rest] = key.split('|');
      return rest === undefined ? undefined : rigByFirstWord.get(rigFallbackKey(rig, rest)) || undefined;
    };
    const noLoc = new Set((await prisma.workOrder.findMany({ where: { locationId: null }, select: { code: true } })).map((r) => r.code));
    const seen2 = new Set();
    const relink = [];
    for (const o of orders) {
      const code = woCodeOf(o, seen2);
      if (!noLoc.has(code)) continue;
      const loc = locByCode.get(locCodeFor(o.location_name, o.customer_name));
      if (loc) relink.push({ code, locationId: loc.id });
    }
    await pool(relink, 20, ({ code, locationId }) => prisma.workOrder.updateMany({ where: { code }, data: { locationId } }).catch(() => {}));
    counts.workOrdersRelinkedToLocation = relink.length;

    // ---- 2. customer pricing ---------------------------------------------
    console.log('Customer pricing');
    const pricing = readJson(root, 'seeds/dhs_customer_pricing.json');
    const rules = [];
    for (const block of pricing) {
      const customerId = customerIds.get(String(block.customer_internal_id)) || idByName(block.customer_name);
      if (!customerId) continue;
      for (const item of block.items || []) {
        rules.push({
          code: `PR-H-${block.customer_internal_id}-${item.item_internal_id}`,
          serviceItem: item.item_name,
          rateType: 'PER UNIT',
          rate: item.customer_specific_price ?? item.base_price ?? 0,
          unit: /PER DAY/i.test(item.item_name) ? 'DAY' : /HOUR/i.test(item.item_name) ? 'HOUR' : null,
          netsuiteItem: String(item.item_internal_id),
          appliesTo: 'ALL',
          notes: `Base price ${item.base_price ?? 'n/a'} · price column ${block.price_column}`,
          approvalStatus: 'APPROVED',
          status: 'ACTIVE',
          customerId,
        });
      }
    }
    await create(prisma, 'pricingRule', rules, 200);
    counts.pricingRules = rules.length;

    // ---- 3. contacts ------------------------------------------------------
    console.log('Contacts');
    const contacts = new Map();
    for (const o of orders) {
      const name = text(o.contact_name);
      if (!name || name.length < 3) continue;
      const customerCode = customerCodeOf(o);
      const key = `${customerCode}|${name.toLowerCase()}`;
      if (contacts.has(key)) {
        // The phone is often on a later work order than the first one naming the contact.
        const seenContact = contacts.get(key);
        if (!seenContact.mobile) seenContact.mobile = text(o.contact_phone) || null;
        continue;
      }
      contacts.set(key, {
        code: `CON-H-${slug(key)}`,
        fullName: name,
        mobile: text(o.contact_phone) || null,
        email: null,
        status: 'ACTIVE',
        primaryCustomerId: customerIds.get(customerCode) || null,
        notes: 'From work order contact',
      });
    }
    const contactRows = [...contacts.values()];
    await create(prisma, 'contact', contactRows, 300);
    await pool(contactRows.filter((c) => c.mobile), 20, (c) =>
      prisma.contact.updateMany({ where: { code: c.code, mobile: null }, data: { mobile: c.mobile } }));
    const contactIds = new Map();
    for (const row of await prisma.contact.findMany({ where: { code: { startsWith: 'CON-H-' } }, select: { id: true, code: true, primaryCustomerId: true } })) contactIds.set(row.code, row);
    const links = [];
    for (const c of contactRows) {
      const row = contactIds.get(c.code);
      if (row && row.primaryCustomerId) links.push({ contactId: row.id, customerId: row.primaryCustomerId, isPrimary: true });
    }
    await create(prisma, 'contactCustomer', links, 500);
    counts.contacts = contactRows.length;

    // ---- 4. fleet histories ----------------------------------------------
    console.log('Fleet inspections, calibrations, repairs');
    const fleet = readJson(root, 'seeds/dhs_fleet_seed.json').filter((r) => r.asset_number && r.asset_number !== 'DHS-4055');
    const haveAssets = new Set((await prisma.fleetAssetProfile.findMany({ select: { assetCode: true } })).map((row) => row.assetCode));
    const missingAssets = fleet.filter((row) => !haveAssets.has(row.asset_number));
    await create(prisma, 'fleetAssetProfile', missingAssets.map((row) => ({ assetCode: row.asset_number, profile: row })), 100);
    await batches(missingAssets, 50, (chunk) => prisma.handoffRecord.createMany({
      data: chunk.map((row) => ({ dataset: 'fleet_asset', recordKey: storable(row.asset_number), payload: storable(row) })),
      skipDuplicates: true,
    }));
    counts.fleetAssetsAdded = missingAssets.length;
    const inspections = [];
    const calibrations = [];
    const repairs = [];
    const owned = [];
    const nowIso = Date.now();
    // Asset register serials (supplement; empty until load-supplement.cjs ran, v8-steps/fleet-calibration.cjs fills them then).
    const registerSerials = new Map((await prisma.$queryRaw`
      SELECT upper(payload->'fields'->>'Asset #') AS asset, trim(payload->'fields'->>'Serial #') AS serial FROM "HandoffRecord"
      WHERE dataset = 'supp_ref_register_asset_register' AND COALESCE(trim(payload->'fields'->>'Serial #'), '') <> ''`)
      .filter((row) => row.serial.toUpperCase() !== row.asset).map((row) => [row.asset, row.serial]));
    for (const a of fleet) {
      const label = [a.asset_type, a.model].filter(Boolean).join(' · ') || a.asset_number;
      for (const h of a.inspection_history || []) {
        const { result, status } = inspectionResult(h.result);
        const at = day(h.date);
        const wo = text(h.wo_number);
        inspections.push({
          code: `INS-H-${slug(`${a.asset_number}|${h.submission_number}|${h.date}`)}`,
          assetCode: a.asset_number,
          assetLabel: label,
          // The truck the form names at inspection time, else the asset's current truck.
          parentTruck: text(h.on_truck) || text(a.current_truck) || null,
          inspectorName: text(h.inspector) || 'UNKNOWN',
          // scripts/v8-steps/fleet-inspections.cjs backfills these flags on older loads.
          // The client's own result text (OUT OF SERVICE, FAIR ...), mileage, and an OUT OF SERVICE result taking the asset out of service.
          flags: {
            clientResult: text(h.result) || null,
            ...(Number(h.mileage) > 0 ? { mileage: Number(h.mileage) } : {}),
            ...(text(h.result).toUpperCase().includes('OUT OF SERVICE') ? { outOfService: true } : {}),
          },
          inspectedAt: at,
          dueAt: null,
          result,
          status,
          type: text(h.source_form) || null,
          workOrderCode: wo || null,
          workOrderId: wo ? workIds.get(wo) || null : null,
          serial: text(a.serial_number) || null,
          source: 'HANDOFF',
          findingsSummary: text(h.result).startsWith('FLAGGED') ? text(h.result) : null,
          payrollBlocking: false,
          formName: text(h.source_form) || null,
          submissionNumber: text(h.submission_number) || null,
        });
      }
      const cals = (a.calibration_history || []).filter((c) => day(c.date)).sort((x, y) => (x.date < y.date ? 1 : -1));
      if (cals.length) {
        const c = cals[0];
        const last = day(c.date);
        // No form gives the interval (cal_gas_expiry_date is the gas cylinder's expiry): the due date stays empty
        // until the client or an admin sets one. load-handoff-v8.cjs fills the observed intervals (R13).
        calibrations.push({
          code: `CAL-H-${slug(a.asset_number)}`,
          assetCode: a.asset_number,
          assetLabel: label,
          model: text(a.model) || text(a.asset_type) || 'Gas detector',
          parentTruck: text(a.current_truck) || null,
          lastCalAt: last,
          nextDueAt: null,
          result: text(c.result).toUpperCase().startsWith('FAIL') ? 'FAILED' : 'PASS',
          status: calStatus(null),
          // Most forms put the asset number in the serial field: then the client register's serial, else none.
          serial: (text(c.serial_number) && text(c.serial_number).toUpperCase() !== a.asset_number.toUpperCase()
            ? text(c.serial_number) : registerSerials.get(a.asset_number.toUpperCase())) || null,
          frequencyDays: null,
        });
      }
      for (const r of a.repair_requests || []) {
        repairs.push({
          code: `REP-H-${slug(`${a.asset_number}|${r.submission_number}|${r.date}`)}`,
          assetCode: a.asset_number,
          assetLabel: label,
          issue: text(r.description) || 'Repair request',
          priority: 'MEDIUM',
          status: text(r.status).includes('RECORDED') ? 'CLOSED' : 'OPEN',
          parentTruck: text(r.truck) || text(a.current_truck) || null,
          reportedAt: day(r.date) || new Date(nowIso),
          vendorName: null,
        });
      }
    }
    await create(prisma, 'fleetInspection', inspections, 400);
    counts.fleetInspectionFormRefsFilled = await fillByCode(prisma, 'FleetInspection', inspections, ['formName', 'submissionNumber']);
    await create(prisma, 'fleetCalibration', calibrations, 400);
    // Rows loaded before used the gas expiry as the due date. Same rule as Adjust frequency; rerun on each start keeps the status current.
    counts.calibrationDueDatesFixed = await prisma.$executeRaw`
      UPDATE "FleetCalibration" SET
        "nextDueAt" = "lastCalAt" + make_interval(days => "frequencyDays"),
        status = (CASE WHEN "lastCalAt" + make_interval(days => "frequencyDays") < now() THEN 'OVERDUE'
          WHEN "lastCalAt" + make_interval(days => "frequencyDays") <= now() + interval '30 days' THEN 'DUE_SOON'
          ELSE 'CURRENT' END)::"FleetCalibrationStatus"
      WHERE code LIKE 'CAL-H-%' AND "lastCalAt" IS NOT NULL AND "frequencyDays" IS NOT NULL AND status IN ('CURRENT', 'DUE_SOON', 'OVERDUE')`;
    await create(prisma, 'fleetRepairRequest', repairs, 200);
    counts.fleetInspections = inspections.length;
    counts.fleetCalibrations = calibrations.length;
    counts.fleetRepairs = repairs.length;

    // ---- 5. customer-owned equipment (devices serviced for customers) -----
    console.log('Customer-owned equipment');
    const seen3 = new Set();
    const ownedBySerial = new Map();
    const gasExpiryByCode = new Map();
    const firstCase = new Map();
    for (const o of orders) {
      const code = woCodeOf(o, seen3);
      for (const svc of o.customer_equipment_services || []) {
        const customerId = idByName(svc.company_name) || customerIds.get(customerCodeOf(o)) || null;
        for (const dev of svc.devices || []) {
          const serial = text(dev.serial_number);
          if (!serial) continue;
          const date = day(svc.date);
          const prev = ownedBySerial.get(serial);
          if (prev && prev.lastInspectionAt >= date) continue;
          // Serials that differ only by letter case stay separate client rows (client question); no made-up site or owner.
          const row = ownedRow({ code: ownedCode(serial, firstCase), serial, svc, dev, site: o.location_name, customerId, deviceCount: (svc.devices || []).length });
          // cal_gas_expiry_date is the calibration gas cylinder's expiry, not the device's due date.
          gasExpiryByCode.set(row.code, day(dev.cal_gas_expiry_date));
          ownedBySerial.set(serial, row);
        }
      }
    }
    await create(prisma, 'customerOwnedEquipment', [...ownedBySerial.values()], 300);
    counts.customerEquipmentFormRefsFilled = await fillByCode(prisma, 'CustomerOwnedEquipment', [...ownedBySerial.values()], ['formName', 'submissionNumber', 'deviceCount'], ['deviceCount']);
    counts.customerOwnedEquipment = ownedBySerial.size;
    // Rows loaded before got the gas expiry as their due date. Move only rows that still hold it and nobody reviewed.
    const dueFixes = [...ownedBySerial.values()].filter((row) => row.nextDueAt && gasExpiryByCode.get(row.code));
    counts.customerEquipmentDueDatesFixed = 0;
    for (let i = 0; i < dueFixes.length; i += 500) {
      const batch = dueFixes.slice(i, i + 500);
      const params = [];
      const values = batch.map((row) => {
        // Dates as YYYY-MM-DD text: a Date parameter is shifted by the session time zone when cast.
        params.push(row.code, gasExpiryByCode.get(row.code).toISOString().slice(0, 10), row.nextDueAt.toISOString().slice(0, 10), row.status);
        const n = params.length;
        return `($${n - 3}, $${n - 2}::date, $${n - 1}::date, $${n})`;
      });
      counts.customerEquipmentDueDatesFixed += await prisma.$executeRawUnsafe(
        `UPDATE "CustomerOwnedEquipment" c SET "nextDueAt" = v.next::timestamp(3), status = v.status::"CustomerOwnedStatus"
         FROM (VALUES ${values.join(', ')}) AS v(code, gas, next, status)
         WHERE c.code = v.code AND c."nextDueAt"::date = v.gas AND c."reviewedAt" IS NULL`,
        ...params,
      );
    }

    // ---- 6. employee cycle hours + pay history ----------------------------
    console.log('Employee pay data');
    const payroll = readJson(root, 'seeds/dhs_employee_payroll_seed.json');
    const byName = new Map();
    for (const row of payroll) {
      if (!byName.has(row.employee_name)) byName.set(row.employee_name, []);
      byName.get(row.employee_name).push(row);
    }
    const emps = new Map();
    for (const e of await prisma.employee.findMany({ where: { code: { startsWith: 'PAY-' } }, select: { id: true, displayName: true } })) emps.set(e.displayName, e.id);
    const names = [...byName.keys()].filter((n) => emps.has(n));
    await pool(names, 20, async (name) => {
      const checks = byName.get(name).sort((a, b) => (a.check_date < b.check_date ? 1 : -1));
      const latest = checks[0];
      const rt = Number(latest.regular_hours) || 0;
      const ot = Number(latest.overtime_hours) || 0;
      const pto = Number(latest.pto_hours) || 0;
      const unclassified = Number(latest.unclassified_hours) || 0;
      // No pay rate here: pay rates are restricted data and live only encrypted (RestrictedRecord).
      await prisma.employee.update({
        where: { id: emps.get(name) },
        data: {
          cycleRt: rt || unclassified,
          cycleOt: ot,
          cyclePto: pto,
          hoursThisCycle: rt + ot + pto + unclassified,
        },
      }).catch(() => {});
    });
    counts.employeesWithPay = names.length;
    // payHistory is the pay-rate change log; earlier loads put pay checks there, which the edit page showed as blank rows.
    // The checks are read from the payroll_check handoff rows instead.
    counts.payHistoryCleared = await prisma.$executeRaw`
      UPDATE "Employee" SET "payHistory" = '[]'::jsonb
      WHERE jsonb_typeof("payHistory") = 'array' AND "payHistory"->0 ? 'checkDate'`;

    // ---- 7. JSA + permit forms linked to their work orders ----------------
    console.log('JSA and permit forms');
    const formIds = new Map();
    for (const [code, title] of [['SF-HANDOFF-JSA', 'Job Safety Analysis (GoCanvas)'], ['SF-HANDOFF-PTW', 'Work Permit (GoCanvas)']]) {
      const form = await prisma.safetyForm.upsert({
        where: { code },
        update: {},
        create: { code, title, version: 'V1.0', status: 'ARCHIVED', definition: [] },
      });
      formIds.set(code, form.id);
    }
    const seen4 = new Set();
    const subs = [];
    for (const o of orders) {
      const woCode = woCodeOf(o, seen4);
      const base = {
        workOrderId: workIds.get(woCode) || null,
        workOrderCode: woCode,
        customerName: text(o.customer_name) || null,
        locationLabel: text(o.location_name) || null,
        status: 'LOCKED',
      };
      for (const j of o.jsa_forms || []) {
        subs.push({
          ...base,
          code: `JSA-H-${slug(`${j.submission_number}|${woCode}`)}`,
          formId: formIds.get('SF-HANDOFF-JSA'),
          values: j,
          meta: { source: 'GoCanvas handoff', kind: 'JSA' },
          submittedByName: text(j.technician) || null,
          submittedAt: day(j.date),
          lockedAt: day(j.date),
        });
      }
      for (const p of o.ptw_forms || []) {
        subs.push({
          ...base,
          code: `PTW-H-${slug(`${p.submission_number}|${woCode}`)}`,
          formId: formIds.get('SF-HANDOFF-PTW'),
          values: p,
          meta: { source: 'GoCanvas handoff', kind: 'PERMIT', permitType: p.permit_type || null },
          submittedByName: text(p.technician) || null,
          submittedAt: day(p.date),
          lockedAt: day(p.date),
        });
      }
    }
    await create(prisma, 'safetyFormSubmission', subs, 200);
    counts.jsaAndPermitSubmissions = subs.length;
    // createMany skips rows an earlier load made: give those the location they were loaded without.
    counts.submissionLocationsFilled = 0;
    const located = subs.filter((s) => s.locationLabel);
    for (let i = 0; i < located.length; i += 1000) {
      const chunk = located.slice(i, i + 1000);
      counts.submissionLocationsFilled += await prisma.$executeRaw`
        UPDATE "SafetyFormSubmission" s SET "locationLabel" = v.loc, "updatedAt" = now()
        FROM unnest(${chunk.map((r) => r.code)}::text[], ${chunk.map((r) => storable(r.locationLabel))}::text[]) AS v(code, loc)
        WHERE s.code = v.code AND s."locationLabel" IS NULL`;
    }

    // ---- 8. PTO / sick / holiday usage from the loaded time-off requests ----
    console.log('Time-off usage');
    const yearStart = new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1));
    const requests = await prisma.timeOffRequest.findMany({
      where: { adminNote: 'HANDOFF', status: 'APPROVED', startDate: { gte: yearStart } },
      select: { employeeId: true, type: true, startDate: true, dayCount: true },
    });
    const usage = new Map();
    const today = Date.now();
    for (const r of requests) {
      const u = usage.get(r.employeeId) || { ptoUsed: 0, ptoScheduled: 0, sickUsed: 0, holidayTaken: 0 };
      const days = Number(r.dayCount) || 0;
      const past = r.startDate.getTime() <= today;
      if (r.type === 'PTO') u[past ? 'ptoUsed' : 'ptoScheduled'] += days;
      else if (r.type === 'SICK') u.sickUsed += days;
      else if (r.type === 'HOLIDAY') u.holidayTaken += days;
      usage.set(r.employeeId, u);
    }
    await pool([...usage.entries()], 20, ([id, u]) =>
      prisma.employee.update({ where: { id }, data: u }).catch(() => {}));
    counts.employeesWithTimeOffUsage = usage.size;

    // ---- 9. details the screens keep beside the main rows --------------------
    // Only fills what is empty: values saved in the app win over the handoff.
    console.log('Contact sites, repair and calibration details');
    const contactName = new Map(contactRows.map((c) => [c.code, c.fullName]));
    const sitesOfContact = new Map(); // contact code -> Map(location code -> { name, n })
    for (const o of orders) {
      const name = text(o.contact_name);
      const site = text(o.location_name);
      const key = site && locKey(site, o.customer_name);
      if (!name || name.length < 3 || !key) continue;
      const contact = `CON-H-${slug(`${customerCodeOf(o)}|${name.toLowerCase()}`)}`;
      const sites = sitesOfContact.get(contact) || new Map();
      const hit = sites.get(`LOC-${slug(key)}`) || { name: site, n: 0 };
      hit.n++;
      sites.set(`LOC-${slug(key)}`, hit);
      sitesOfContact.set(contact, sites);
    }
    const bestContactOfSite = new Map(); // location code -> { contact, n }
    const contactLabels = [];
    for (const [contact, sites] of sitesOfContact) {
      const row = contactIds.get(contact);
      if (!row) continue;
      const ranked = [...sites.entries()].filter(([code]) => locByCode.has(code)).sort((a, b) => b[1].n - a[1].n);
      if (!ranked.length) continue;
      const more = ranked.length - 1;
      contactLabels.push({ id: row.id, label: `${ranked[0][1].name}${more ? ` +${more} more` : ''}`.toUpperCase() });
      for (const [code, { n }] of ranked) {
        const best = bestContactOfSite.get(code);
        if (!best || n > best.n) bestContactOfSite.set(code, { contact, n });
      }
    }
    await pool(contactLabels, 20, ({ id, label }) =>
      prisma.contact.updateMany({ where: { id, locationLabel: null }, data: { locationLabel: label } }));
    await pool([...bestContactOfSite], 20, ([code, { contact }]) =>
      prisma.location.updateMany({
        where: { id: locByCode.get(code).id, siteContact: null, siteContactId: null },
        data: { siteContact: contactName.get(contact) || null, siteContactId: contactIds.get(contact).id },
      }));
    counts.contactsWithSite = contactLabels.length;
    counts.sitesWithContact = bestContactOfSite.size;

    // Same tables and DDL the repair and calibration services create on first use.
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "FleetRepairDetail" ("repairId" TEXT PRIMARY KEY, detail JSONB NOT NULL DEFAULT '{}', "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "FleetCalibrationExtra" ("calibrationId" TEXT PRIMARY KEY, extra JSONB NOT NULL, "updatedAt" TIMESTAMP NOT NULL DEFAULT NOW())`);
    const repairIds = new Map((await prisma.fleetRepairRequest.findMany({ where: { code: { startsWith: 'REP-H-' } }, select: { id: true, code: true } })).map((r) => [r.code, r.id]));
    const calIds = new Map((await prisma.fleetCalibration.findMany({ where: { code: { startsWith: 'CAL-H-' } }, select: { id: true, code: true } })).map((r) => [r.code, r.id]));
    const repairDetails = [];
    const calExtras = [];
    for (const a of fleet) {
      for (const r of a.repair_requests || []) {
        const id = repairIds.get(`REP-H-${slug(`${a.asset_number}|${r.submission_number}|${r.date}`)}`);
        if (!id) continue;
        const cost = Number(r.cost);
        repairDetails.push([id, {
          ...(text(r.repair_type) && { category: text(r.repair_type).toUpperCase() }),
          ...(text(r.repairs_made) && { resolution: text(r.repairs_made) }),
          ...(Number.isFinite(cost) && r.cost !== null && r.cost !== '' && { actualCost: cost }),
        }]);
      }
      const cals = (a.calibration_history || []).filter((c) => day(c.date)).sort((x, y) => (x.date < y.date ? 1 : -1));
      const id = cals.length && calIds.get(`CAL-H-${slug(a.asset_number)}`);
      if (!id) continue;
      calExtras.push([id, {
        ...(text(cals[0].technician) && { technician: text(cals[0].technician).toUpperCase() }),
        ...(text(cals[0].cal_gas_expiry_date) && { lotExpiry: text(cals[0].cal_gas_expiry_date) }),
        history: cals.slice(1).map((c) => ({
          date: text(c.date),
          result: text(c.result).toUpperCase(),
          technician: text(c.technician).toUpperCase(),
          customer: text(c.customer_name).toUpperCase(),
        })),
      }]);
    }
    // jsonb ||: keys already stored (app edits) override the handoff values.
    await pool(repairDetails, 20, ([id, detail]) => prisma.$executeRawUnsafe(
      `INSERT INTO "FleetRepairDetail" ("repairId", detail) VALUES ($1, $2::jsonb)
       ON CONFLICT ("repairId") DO UPDATE SET detail = EXCLUDED.detail || "FleetRepairDetail".detail`,
      id, JSON.stringify(storable(detail))));
    await pool(calExtras, 20, ([id, extra]) => prisma.$executeRawUnsafe(
      `INSERT INTO "FleetCalibrationExtra" ("calibrationId", extra) VALUES ($1, $2::jsonb)
       ON CONFLICT ("calibrationId") DO UPDATE SET extra = EXCLUDED.extra || "FleetCalibrationExtra".extra`,
      id, JSON.stringify(storable(extra))));
    counts.repairDetails = repairDetails.length;
    counts.calibrationDetails = calExtras.length;

    await loadReferenceFiles(prisma, root, counts);
    await fillPeopleGaps(prisma, root, counts);
    console.log('Work order technicians, timesheets and sales ticket hours');
    await linkWorkOrderCycle(prisma, root, orders, workIds, counts);
    console.log('Work order links: fleet assets, photos, revenue source and form numbers');
    await fillWorkOrderLinks(prisma, orders, workIds, counts);
    // Handoff tickets kept the job's revenue only in submittedValue; fill the amount column from it.
    counts.salesTicketAmountsFilled = await prisma.$executeRaw`
      UPDATE "SalesTicket" st SET amount = st."submittedValue"
      FROM "WorkOrder" w
      WHERE w.id = st."workOrderId" AND st.code = 'ST-' || w.code AND st.amount IS NULL AND st."submittedValue" <> 0`;
    console.log('Training courses');
    // One course per training topic (the handoff has no course list), most common kind wins; then link the records.
    counts.trainingCoursesAdded = await prisma.$executeRaw`
      INSERT INTO "TrainingCourse" (id, name, kind, "updatedAt")
      SELECT gen_random_uuid()::text, topic, mode() WITHIN GROUP (ORDER BY kind), now()
      FROM (SELECT trim(topic) AS topic, kind FROM "TrainingRecord" WHERE trim(topic) <> '') r
      GROUP BY topic
      ON CONFLICT (name) DO NOTHING`;
    counts.trainingRecordsLinked = await prisma.$executeRaw`
      UPDATE "TrainingRecord" r SET "courseId" = c.id FROM "TrainingCourse" c
      WHERE r."courseId" IS NULL AND c.name = trim(r.topic)`;
    console.log('Handoff links filled', counts);
  } catch (error) {
    console.error('Handoff link load failed', error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) main();

module.exports = { checkEncoding, loadReferenceFiles };
