/**
 * Handoff v8.7: fills the app tables from the v8 supplement rows (supp_*, loaded by load-supplement.cjs) and the
 * v8.7 seed fields in data/handoff/v8_fields.json.gz (scripts/extract-v8-fields.cjs). Runs at startup after load-supplement.cjs and skips itself once these steps are loaded.
 * Every step adds only missing rows, or changes only values the handoff owns, so running it again changes nothing.
 * Not loaded: sales_reps as logins (reps stay names: repName, accountOwnerName, ownerName), off_cycle_runs (kept as supp
 * rows), card numbers (restricted).
 *
 *   node scripts/load-handoff-v8.cjs
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { PrismaClient } = require('@prisma/client');

// Closed list: changing it runs all of these again on a loaded database. A new step is its own entry in
// run-data-steps.cjs, with its own marker.
const STEPS = 'customer_merges,contact_merges,expenses,sales_activity,eod,pay_cycles,purchase_orders,yards,extras,locations,emergency,calibration,invoiced_total,work_orders,time_entry_links,ticket_employees,activity_links,rep_owners,crm_backfills,customer_dupes,activity_core,primary_contacts,expense_receipts,dupes_resource,crm_contacts_tz,crm_qa_fixes,crm_recheck_fixes,hr_fixes,hr_recheck_fixes,fleet_fixes,ops_fixes,safety_fixes';
const SEEDS = path.join(__dirname, '..', 'data', 'handoff', 'seeds');

const readSeed = (name) => JSON.parse(fs.readFileSync(path.join(SEEDS, name), 'utf8'));
// The seed fields these steps need, from scripts/extract-v8-fields.cjs: parsing the full seeds here would need ~430 MB.
const FIELDS = path.join(SEEDS, '..', 'v8_fields.json.gz');
let fields;
const v8Fields = () => (fields ??= JSON.parse(zlib.gunzipSync(fs.readFileSync(FIELDS)).toString('utf8')));
const slug = (value) => crypto.createHash('sha1').update(String(value).toLowerCase()).digest('hex').slice(0, 12);
const text = (v) => (v === null || v === undefined ? '' : String(v).trim());

/** Same rule as the other loaders: UTF8 keeps text as sent (minus NUL); WIN1252 drops what it can't store. */
let latin1Only = false;
function storable(value) {
  if (typeof value === 'string') return latin1Only ? value.replace(/[^\u0000-\u00FF]/g, '') : value.replace(/\u0000/g, '');
  if (Array.isArray(value)) return value.map(storable);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, storable(item)]));
  }
  return value;
}

/** JSON with sorted keys, to compare a stored jsonb value with a new one. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value ?? null);
}

/** UPDATE many rows by id in batches: values go in as text arrays and are cast per column. */
async function updateById(prisma, table, rows, columns) {
  const names = Object.keys(columns);
  let changed = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const params = [chunk.map((r) => r.id), ...names.map((c) => chunk.map((r) => (r[c] == null ? null : String(r[c]))))];
    changed += await prisma.$executeRawUnsafe(
      `UPDATE "${table}" t SET ${names.map((c, n) => `"${c}" = v.c${n}::${columns[c]}`).join(', ')}, "updatedAt" = now()
       FROM unnest(${params.map((_, n) => `$${n + 1}::text[]`).join(', ')}) AS v(id, ${names.map((_, n) => `c${n}`).join(', ')})
       WHERE t.id = v.id`,
      ...params,
    );
  }
  return changed;
}

// SQL for "the customer with this NetSuite id": its code first (work orders use the internal id), then netsuiteId.
const customerOf = (expr) => `COALESCE((SELECT c.id FROM "Customer" c WHERE c.code = ${expr}),
  (SELECT min(c.id) FROM "Customer" c WHERE c."netsuiteId" = ${expr}))`;

async function foreignKeys(prisma, table) {
  return prisma.$queryRawUnsafe(`
    SELECT c.conrelid::regclass::text AS t, a.attname::text AS col
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
    WHERE c.contype = 'f' AND c.confrelid = '"${table}"'::regclass`);
}
async function refsTo(tx, refs, id) {
  let n = 0;
  for (const { t, col } of refs) {
    const [{ count }] = await tx.$queryRawUnsafe(`SELECT count(*)::int AS count FROM ${t} WHERE "${col}" = $1`, id);
    n += count;
  }
  return n;
}

/**
 * Points every row that references the source record at the target, fills the target's empty fields, then archives
 * the source. One transaction per merge; it rolls back unless nothing references the source afterwards. Contact /
 * customer links the target already has are dropped instead of duplicated. Returns the rows moved.
 */
async function merge(prisma, table, refs, srcId, dstId, fill, ...fillParams) {
  return prisma.$transaction(async (tx) => {
    const before = await refsTo(tx, refs, srcId);
    const other = table === 'Customer' ? 'contactId' : 'customerId';
    if (fill) await tx.$executeRawUnsafe(fill, srcId, dstId, ...fillParams);
    for (const { t, col } of refs) {
      if (t === '"ContactCustomer"') {
        await tx.$executeRawUnsafe(`UPDATE "ContactCustomer" l SET "${col}" = $2 WHERE l."${col}" = $1
          AND NOT EXISTS (SELECT 1 FROM "ContactCustomer" d WHERE d."${col}" = $2 AND d."${other}" = l."${other}")`, srcId, dstId);
        await tx.$executeRawUnsafe(`DELETE FROM "ContactCustomer" WHERE "${col}" = $1`, srcId);
      } else if (t === `"${table}"`) {
        await tx.$executeRawUnsafe(`UPDATE ${t} SET "${col}" = $2 WHERE "${col}" = $1 AND id <> $2`, srcId, dstId);
      } else {
        await tx.$executeRawUnsafe(`UPDATE ${t} SET "${col}" = $2 WHERE "${col}" = $1`, srcId, dstId);
      }
    }
    await tx.$executeRawUnsafe(`UPDATE "${table}" SET "archivedAt" = COALESCE("archivedAt", now()), status = 'ARCHIVED', "updatedAt" = now() WHERE id = $1`, srcId);
    if (await refsTo(tx, refs, srcId)) throw new Error(`${table} merge left rows on the source`);
    return before;
  }, { timeout: 60000 });
}

// keep_email_on_merge: the merged row's email wins (the client's choice); otherwise only empty fields are filled.
const CONTACT_FILL = (keepEmail) => `UPDATE "Contact" t SET email = ${keepEmail ? 'COALESCE($3, s.email, t.email)' : 'COALESCE(t.email, s.email)'},
  mobile = COALESCE(t.mobile, s.mobile), "officePhone" = COALESCE(t."officePhone", s."officePhone"), "updatedAt" = now()
  FROM "Contact" s WHERE s.id = $1 AND t.id = $2`;

/**
 * Typed-name (NM-) customers the client tied to a NetSuite customer (aliases, merged_into_v83): load-handoff-links.cjs
 * moves only their work orders; this moves everything else (tickets, contacts, locations, quotes...) and archives
 * the emptied NM- customer. A moved contact that the links loader has meanwhile created again under the target
 * (contacts are keyed by customer code + name) is merged into that one.
 */
async function mergeCustomers(prisma, counts) {
  const pairs = new Map();
  for (const a of readSeed('dhs_customer_name_aliases.json').applied || []) {
    if (text(a.raw_name) && text(a.customer_id)) pairs.set(`NM-${slug(text(a.raw_name))}`, text(a.customer_id));
  }
  const merged = await prisma.$queryRaw`
    SELECT payload->>'customer_code' AS src, payload->>'merged_into_v83' AS dst FROM "HandoffRecord"
    WHERE dataset = 'supp_customer_extras' AND COALESCE(payload->>'merged_into_v83', '') <> ''`;
  for (const { src, dst } of merged) pairs.set(src, dst);

  const customers = await prisma.customer.findMany({ select: { id: true, code: true, netsuiteId: true, archivedAt: true } });
  const byCode = new Map(customers.map((c) => [c.code, c.id]));
  const archived = new Set(customers.filter((c) => c.archivedAt).map((c) => c.id));
  const byNetsuite = new Map(customers.filter((c) => c.netsuiteId).map((c) => [c.netsuiteId, c.id]));
  const refs = await foreignKeys(prisma, 'Customer');
  const contactRefs = await foreignKeys(prisma, 'Contact');
  Object.assign(counts, { customersMerged: 0, customerRowsMoved: 0, contactsMergedAfterMove: 0 });
  for (const [srcCode, dstRef] of pairs) {
    const srcId = byCode.get(srcCode);
    const dstId = byCode.get(dstRef) || byNetsuite.get(dstRef);
    if (!srcId || !dstId || srcId === dstId || archived.has(srcId)) continue;
    const done = await mergeCustomer(prisma, refs, contactRefs, { id: srcId, code: srcCode }, { id: dstId, code: dstRef });
    counts.customerRowsMoved += done.rows;
    counts.customersMerged += 1;
    counts.contactsMergedAfterMove += done.contacts;
  }
}

const CUSTOMER_FILL = `UPDATE "Customer" t SET phone = COALESCE(t.phone, s.phone), email = COALESCE(t.email, s.email),
  "billingAddress" = COALESCE(t."billingAddress", s."billingAddress"), "updatedAt" = now()
  FROM "Customer" s WHERE s.id = $1 AND t.id = $2`;

/** Ids of the rows that reference `id`, per "Table.column": what a merge moves, kept so it can be undone. */
async function referencing(prisma, refs, id) {
  const out = {};
  for (const { t, col } of refs) {
    const rows = await prisma.$queryRawUnsafe(`SELECT id FROM ${t} WHERE "${col}" = $1`, id);
    if (rows.length) out[`${t.replace(/"/g, '')}.${col}`] = rows.map((r) => r.id);
  }
  return out;
}

/**
 * One customer into another (dst.code: its code or NetSuite id, as the links loader keys contacts). A moved contact
 * that the links loader has also created under the target is merged into that one. With `log`, every merge is
 * recorded there first: the rows it moves and the target's fields before the fill.
 */
async function mergeCustomer(prisma, refs, contactRefs, src, dst, log) {
  const record = async (table, tableRefs, srcId, dstId, columns) => {
    if (!log) return;
    const [before] = await prisma.$queryRawUnsafe(`SELECT ${columns} FROM "${table}" WHERE id = $1`, dstId);
    const [source] = await prisma.$queryRawUnsafe(`SELECT status FROM "${table}" WHERE id = $1`, srcId);
    log.push({ table, src: srcId, srcStatus: source?.status, dst: dstId, moved: await referencing(prisma, tableRefs, srcId),
      targetBefore: before, at: new Date() });
  };
  await record('Customer', refs, src.id, dst.id, 'phone, email, "billingAddress"');
  const rows = await merge(prisma, 'Customer', refs, src.id, dst.id, CUSTOMER_FILL);
  let contacts = 0;
  const moved = await prisma.contact.findMany({ where: { primaryCustomerId: dst.id, archivedAt: null, code: { startsWith: 'CON-H-' } }, select: { id: true, code: true, fullName: true } });
  for (const c of moved) {
    const name = c.fullName.toLowerCase();
    if (c.code !== `CON-H-${slug(`${src.code}|${name}`)}`) continue;
    const twin = await prisma.contact.findUnique({ where: { code: `CON-H-${slug(`${dst.code}|${name}`)}` }, select: { id: true, archivedAt: true } });
    if (!twin || twin.archivedAt || twin.id === c.id) continue;
    await record('Contact', contactRefs, c.id, twin.id, 'email, mobile, "officePhone"');
    await merge(prisma, 'Contact', contactRefs, c.id, twin.id, CONTACT_FILL(false));
    contacts += 1;
  }
  return { rows, contacts };
}

/**
 * Typed-name customers that are the same company as another live customer (v8-steps/customer-dupes.cjs says which):
 * merged like mergeCustomers, the typed one archived. Each merge is appended to HandoffLoad 'customer-dupe-merges'
 * (moved row ids, the target's fields before), which is enough to undo it; HandoffRecord is rebuilt from the files.
 */
async function mergeDuplicateCustomers(prisma, counts) {
  const [customers, workOrders] = await Promise.all([
    prisma.customer.findMany({ where: { archivedAt: null }, select: { id: true, code: true, name: true, netsuiteId: true } }),
    prisma.workOrder.groupBy({ by: ['customerId'], _count: { _all: true } }),
  ]);
  const woCount = new Map(workOrders.map((w) => [w.customerId, w._count._all]));
  const byId = new Map(customers.map((c) => [c.id, { ...c, workOrders: woCount.get(c.id) || 0 }]));
  const merges = require('./v8-steps/customer-dupes.cjs').pickMerges([...byId.values()]);
  const refs = await foreignKeys(prisma, 'Customer');
  const contactRefs = await foreignKeys(prisma, 'Contact');
  const log = [];
  Object.assign(counts, { customerDupesMerged: 0, customerDupeRowsMoved: 0 });
  for (const { src, dst, rule } of merges) {
    const s = byId.get(src);
    const d = byId.get(dst);
    const entries = [];
    const done = await mergeCustomer(prisma, refs, contactRefs, s, d, entries);
    log.push(...entries.map((e) => ({ ...e, rule })));
    counts.customerDupesMerged += 1;
    counts.customerDupeRowsMoved += done.rows;
  }
  if (!log.length) return;
  const prev = await prisma.handoffLoad.findUnique({ where: { id: 'customer-dupe-merges' } });
  const all = [...(prev?.counts?.merges || []), ...log];
  await prisma.handoffLoad.upsert({
    where: { id: 'customer-dupe-merges' },
    update: { version: String(all.length), loadedAt: new Date(), counts: { merges: all } },
    create: { id: 'customer-dupe-merges', version: String(all.length), counts: { merges: all } },
  });
}

/** contact_extras merge_into_v85: the client's list of contacts the loader created twice. */
async function mergeContacts(prisma, counts) {
  const refs = await foreignKeys(prisma, 'Contact');
  const rows = await prisma.$queryRaw`
    SELECT s.id AS src, d.id AS dst, (h.payload->>'keep_email_on_merge')::boolean IS TRUE AS keep,
      NULLIF(h.payload->>'email', '') AS email
    FROM "HandoffRecord" h
    JOIN "Contact" s ON s.code = h.payload->>'contact_code_expected' AND s."archivedAt" IS NULL
    JOIN "Contact" d ON d.code = h.payload->>'merge_into_v85' AND d.id <> s.id AND d."archivedAt" IS NULL
    WHERE h.dataset = 'supp_contact_extras' AND COALESCE(h.payload->>'merge_into_v85', '') <> ''`;
  for (const row of rows) {
    await (row.keep ? merge(prisma, 'Contact', refs, row.src, row.dst, CONTACT_FILL(true), row.email) : merge(prisma, 'Contact', refs, row.src, row.dst, CONTACT_FILL(false)));
  }
  counts.contactsMerged = rows.length;
}

/** Typed supplement rows → their app tables. Existing codes are skipped, so app edits stay. */
async function loadTyped(prisma, counts) {
  const p = `h.payload`;
  const from = (table) => `FROM "HandoffRecord" h WHERE h.dataset = 'supp_${table}'`;
  const num = (field) => `CASE WHEN jsonb_typeof(${p}->'${field}') = 'number' THEN (${p}->>'${field}')::numeric END`;
  const customer = customerOf(`NULLIF(${p}->>'customer_netsuite_id', '')`);
  // The client's date-times have no zone: they are yard (Texas) time, stored as UTC like every other moment. Dates stay.
  const clientTime = (field) => `CASE WHEN ${p}->>'${field}' LIKE '%T%' THEN (${p}->>'${field}')::timestamp AT TIME ZONE 'America/Chicago' AT TIME ZONE 'UTC'
    ELSE (${p}->>'${field}')::timestamp END`;
  // Rows loaded before that still hold the time read as UTC: recomputed from the client row, once.
  const retime = (table, key, column, dataset, field) => prisma.$executeRawUnsafe(`
    UPDATE "${table}" t SET "${column}" = ${clientTime(field)}, "updatedAt" = now()
    FROM "HandoffRecord" h WHERE h.dataset = '${dataset}' AND t."${key}" = h.payload->>'${key}'
      AND t."${column}" = (h.payload->>'${field}')::timestamp AND t."${column}" IS DISTINCT FROM ${clientTime(field)}`);

  counts.expensesAdded = await prisma.$executeRawUnsafe(`
    INSERT INTO "Expense" (id, code, "expenseDate", merchant, category, "paymentMethod", amount, reimbursable, "noReceipt",
      notes, "customerId", "repName", "updatedAt")
    SELECT gen_random_uuid()::text, ${p}->>'code', (${p}->>'expenseDate')::timestamp,
      COALESCE(${p}->>'merchant', ''), COALESCE(${p}->>'category', ${p}->>'category_raw', ''), ${p}->>'paymentMethod',
      (${p}->>'amount')::numeric, COALESCE((${p}->>'reimbursable')::boolean, false), COALESCE((${p}->>'noReceipt')::boolean, false),
      ${p}->>'notes', ${customer}, ${p}->>'rep_name', now()
    ${from('expenses')}
    ON CONFLICT (code) DO NOTHING`);

  counts.salesActivitiesAdded = await prisma.$executeRawUnsafe(`
    INSERT INTO "SalesActivity" (id, "activityCode", type, subject, outcome, notes, "nextAction", "activityAt", "repName",
      "customerId", "createFollowUpTask", "logExpense", "updatedAt")
    SELECT gen_random_uuid()::text, ${p}->>'activityCode',
      (CASE WHEN ${p}->>'type' IN ('CALL', 'VISIT', 'MEETING', 'EMAIL', 'OTHER') THEN ${p}->>'type' ELSE 'CALL' END)::"SalesActivityType",
      ${p}->>'subject', ${p}->>'outcome', ${p}->>'notes', ${p}->>'nextAction', ${clientTime('activityAt')},
      ${p}->>'salesperson_name', ${customer},
      COALESCE((${p}->>'createFollowUpTask')::boolean, false), COALESCE((${p}->>'logExpense')::boolean, false), now()
    ${from('sales_activity')}
    ON CONFLICT ("activityCode") DO NOTHING`);
  counts.salesActivityTimesFixed = await retime('SalesActivity', 'activityCode', 'activityAt', 'supp_sales_activity', 'activityAt');

  counts.eodReportsAdded = await prisma.$executeRawUnsafe(`
    INSERT INTO "EodReport" (id, "reportCode", "reportDate", "submittedAt", "activitiesCount", "callsCount", "visitsCount",
      "meetingsCount", "quotesSent", "pipelineValue", notes, "repName", "updatedAt")
    SELECT gen_random_uuid()::text, ${p}->>'reportCode', (${p}->>'reportDate')::timestamp, ${clientTime('submittedAt')},
      COALESCE((${p}->>'activitiesCount')::int, 0), COALESCE((${p}->>'callsCount')::int, 0), COALESCE((${p}->>'visitsCount')::int, 0),
      COALESCE((${p}->>'meetingsCount')::int, 0), COALESCE((${p}->>'quotesSent')::int, 0), ${num('pipelineValue')},
      ${p}->>'notes', ${p}->>'rep_name', now()
    ${from('eod_reports')}
    ON CONFLICT ("reportCode") DO NOTHING`);
  counts.eodSubmitTimesFixed = await retime('EodReport', 'reportCode', 'submittedAt', 'supp_eod_reports', 'submittedAt');
  // Lines have no code: a report's lines go in only while it has none.
  counts.eodLinesAdded = await prisma.$executeRawUnsafe(`
    INSERT INTO "EodActivityLine" (id, "eodReportId", summary, "sortOrder")
    SELECT gen_random_uuid()::text, r.id, COALESCE(${p}->>'summary', ''), COALESCE((${p}->>'sortOrder')::int, 0)
    FROM "HandoffRecord" h JOIN "EodReport" r ON r."reportCode" = ${p}->>'eodReportCode'
    WHERE h.dataset = 'supp_eod_activity_lines' AND NOT EXISTS (SELECT 1 FROM "EodActivityLine" l WHERE l."eodReportId" = r.id)`);
  Object.assign(counts, await require('./v8-steps/eod.cjs').run(prisma));

  counts.payCyclesAdded = await prisma.$executeRawUnsafe(`
    INSERT INTO "PayCycle" (id, code, label, "cycleNumber", "startDate", "endDate", status, "totalHours", "totalAmount", "updatedAt")
    SELECT gen_random_uuid()::text, ${p}->>'code', ${p}->>'label', (${p}->>'cycleNumber')::int, (${p}->>'startDate')::date,
      (${p}->>'endDate')::date, (${p}->>'status')::"PayCycleStatus", ${num('totalHours')}, ${num('totalAmount')}, now()
    ${from('pay_cycles')}
    ON CONFLICT (code) DO NOTHING`);

  // code = the record key, "<source_file>|<source_row>".
  counts.purchaseOrdersAdded = await prisma.$executeRawUnsafe(`
    INSERT INTO "PurchaseOrder" (id, code, "poKind", "poNumber", "poDate", "vendorName", "purchaseType", "itemDescription",
      quantity, "unitPrice", "lineTotal", "invoiceOrSalesOrder", "approvedBy", "billedBackToCustomer", "salesTicketNumber",
      "assetNumber", "employeeName", "submissionNumber", "workOrderId", "customerId", "updatedAt")
    SELECT gen_random_uuid()::text, h."recordKey", ${p}->>'po_kind', ${p}->>'po_number', (NULLIF(${p}->>'po_date', ''))::timestamp,
      ${p}->>'vendor_name', ${p}->>'purchase_type', ${p}->>'item_description', ${num('quantity')}, ${num('unit_price')},
      ${num('line_total')}, ${p}->>'invoice_or_sales_order', ${p}->>'approved_by', ${p}->>'billed_back_to_customer',
      ${p}->>'sales_ticket_number_raw', ${p}->>'asset_number', ${p}->>'employee_name', ${p}->>'submission_number',
      (SELECT w.id FROM "WorkOrder" w WHERE w.code = NULLIF(${p}->>'wo_number', '')), ${customer}, now()
    ${from('purchase_orders_v8')}
    ON CONFLICT (code) DO NOTHING`);

  counts.yardsAdded = await prisma.$executeRawUnsafe(`
    INSERT INTO "FleetLocation" (id, name, type, address, city, state, latitude, longitude, "updatedAt")
    SELECT gen_random_uuid()::text, ${p}->>'name', COALESCE(${p}->>'type', 'YARD'), ${p}->>'address', ${p}->>'city', ${p}->>'state',
      ${num('latitude_derived')}, ${num('longitude_derived')}, now()
    ${from('yards')} AND NOT EXISTS (SELECT 1 FROM "FleetLocation" f WHERE lower(f.name) = lower(${p}->>'name'))`);
}

/** customer_extras / contact_extras / employee_extras: only empty fields are filled, so app edits stay. */
async function fillExtras(prisma, counts) {
  const has = (field) => `COALESCE(h.payload->>'${field}', '') <> ''`;
  counts.customersFilled = await prisma.$executeRawUnsafe(`
    UPDATE "Customer" c SET phone = COALESCE(c.phone, NULLIF(h.payload->>'phone', '')),
      email = COALESCE(c.email, NULLIF(h.payload->>'email', '')),
      "billingAddress" = COALESCE(c."billingAddress", NULLIF(h.payload->>'billing_address', '')),
      "paymentTerms" = COALESCE(c."paymentTerms", NULLIF(h.payload->>'payment_terms', '')),
      "legalEntityName" = COALESCE(c."legalEntityName", NULLIF(h.payload->>'legal_entity_name', '')), "updatedAt" = now()
    FROM "HandoffRecord" h
    WHERE h.dataset = 'supp_customer_extras' AND c.code = h.payload->>'customer_code' AND c."archivedAt" IS NULL
      AND ((c.phone IS NULL AND ${has('phone')}) OR (c.email IS NULL AND ${has('email')})
        OR (c."billingAddress" IS NULL AND ${has('billing_address')}) OR (c."paymentTerms" IS NULL AND ${has('payment_terms')})
        OR (c."legalEntityName" IS NULL AND ${has('legal_entity_name')}))`);
  // The links loader keeps a work order contact's phone in mobile.
  counts.contactsFilled = await prisma.$executeRawUnsafe(`
    UPDATE "Contact" c SET mobile = COALESCE(c.mobile, NULLIF(h.payload->>'phone', '')),
      email = COALESCE(c.email, NULLIF(h.payload->>'email', '')), "updatedAt" = now()
    FROM "HandoffRecord" h
    WHERE h.dataset = 'supp_contact_extras' AND c.code = h.payload->>'contact_code_expected' AND c."archivedAt" IS NULL
      AND ((c.mobile IS NULL AND ${has('phone')}) OR (c.email IS NULL AND ${has('email')}))`);
  // Matched like load-supplement.cjs linkEmployees: the payroll employee (PAY-*) with that payroll name.
  const supervisor = `(SELECT s.id FROM "Employee" s WHERE s.code = h.payload->>'supervisor_code_expected' AND s.id <> e.id)`;
  counts.employeesFilled = await prisma.$executeRawUnsafe(`
    UPDATE "Employee" e SET email = COALESCE(e.email, NULLIF(h.payload->>'email', '')),
      "assignedTruck" = COALESCE(e."assignedTruck", NULLIF(h.payload->>'assigned_truck', '')),
      "hireDate" = COALESCE(e."hireDate", (NULLIF(h.payload->>'hire_date', ''))::timestamp),
      "supervisorId" = COALESCE(e."supervisorId", ${supervisor}), "updatedAt" = now()
    FROM "HandoffRecord" h
    WHERE h.dataset = 'supp_employee_extras' AND e.code LIKE 'PAY-%' AND upper(e."displayName") = upper(h.payload->>'payroll_name')
      AND ((e.email IS NULL AND ${has('email')}) OR (e."assignedTruck" IS NULL AND ${has('assigned_truck')})
        OR (e."hireDate" IS NULL AND ${has('hire_date')}) OR (e."supervisorId" IS NULL AND ${supervisor} IS NOT NULL))`);
  await prisma.$executeRaw`
    UPDATE "Employee" e SET "directReportsCount" = (SELECT count(*) FROM "Employee" r WHERE r."supervisorId" = e.id)
    WHERE e.code LIKE 'PAY-%'`;
}

const KINDS = { police: ['policeEmergency'], fire: ['fireEmergency'], ems: ['emsEmergency'], hospital: ['nearestHospital', 'hospitalPhone', 'hospitalAddress'] };
const COLUMNS = Object.values(KINDS).flat();
/** What an emergencySource says was imported into each column. */
function importedValues(source) {
  const out = {};
  for (const [kind, columns] of Object.entries(KINDS)) {
    const entry = source?.[kind];
    for (const column of columns) out[column] = entry ? (entry.columns ? entry.columns[column] : entry.value) ?? null : null;
  }
  return out;
}

/**
 * Locations (one per load-handoff.cjs location key; its first locations-seed row made it):
 *  - county / state / city (R12) and GPS, only where the location has none; trainee-name rows are not sites.
 *  - emergency numbers (DEV_ACTIONS v8.7): per kind the seed's JSA / permit value (verified or work_order), else an
 *    R18 county value whose detail label is "verify". emergencySource = { police|fire|ems|hospital: { value, source,
 *    label, detail } } records what was imported; a column is replaced (or cleared when withdrawn) only while it still
 *    holds the value imported before, so a value changed in the app is kept.
 */
async function loadLocations(prisma, counts) {
  const seed = v8Fields().locations;
  const firstRow = new Map();
  seed.forEach((row, index) => {
    if (row.code && !firstRow.has(row.code)) firstRow.set(row.code, index);
  });
  // R18 rows by seed position (one-based), only when the key and coordinates agree with that seed row.
  const county = new Map();
  counts.emergencyRowsMismatched = 0;
  for (const { payload: r } of await prisma.handoffRecord.findMany({ where: { dataset: 'supp_site_emergency_contacts' }, select: { payload: true } })) {
    const s = seed[r.location_position - 1];
    const same = s && s.key === r.location_key_v81
      && Math.abs(s.latitude - r.latitude) < 1e-6 && Math.abs(s.longitude - r.longitude) < 1e-6;
    if (same) county.set(r.location_position - 1, r);
    else counts.emergencyRowsMismatched += 1;
  }
  const firstOf = (i) => firstRow.get(seed[i].code) === i;
  // Same site name under another customer: load-handoff.cjs made one location per name, so these have none of their own.
  counts.emergencyRowsWithoutOwnLocation = [...county.keys()].filter((i) => !firstOf(i)).length;
  counts.seedEmergencyRowsWithoutOwnLocation = seed.filter((s, i) => s.emergency && !firstOf(i)).length;

  const wanted = (index) => {
    const s = seed[index];
    const r = county.get(index);
    const source = {};
    for (const kind of Object.keys(KINDS)) {
      const own = s.emergency?.[kind];
      if (own && text(own.value)) {
        const { value, label, ...detail } = own;
        const entry = { value: text(value), source: 'jsa_or_permit', label: label || null, detail };
        // A JSA / permit hospital entry is one typed field: a phone number or a name.
        if (kind === 'hospital') entry.columns = { nearestHospital: null, hospitalPhone: null, hospitalAddress: null, [/^[\d\s().+-]+$/.test(entry.value) ? 'hospitalPhone' : 'nearestHospital']: entry.value };
        source[kind] = entry;
      } else if (r && text(r[kind]) && r[`${kind}_detail`]?.label === 'verify' && r[`${kind}_source`] !== 'jsa_or_permit') {
        const detail = { ...r[`${kind}_detail`], fallback: r.label, rule_id: r.rule_id };
        const entry = { value: text(r[kind]), source: r[`${kind}_source`], label: 'verify', detail };
        if (kind === 'hospital') entry.columns = { nearestHospital: text(detail.name) || null, hospitalPhone: text(detail.phone) || null, hospitalAddress: text(detail.address) || null };
        source[kind] = entry;
      }
    }
    return source;
  };

  const locations = await prisma.location.findMany({
    where: { code: { startsWith: 'LOC-' } },
    select: { id: true, code: true, latitude: true, longitude: true, county: true, state: true, city: true, emergencySource: true, ...Object.fromEntries(COLUMNS.map((c) => [c, true])) },
  });
  const geo = [];
  const emergency = [];
  for (const loc of locations) {
    const index = firstRow.get(loc.code);
    const s = index === undefined || seed[index].kind === 'trainee_name_not_site' ? null : seed[index];
    if (s) {
      const noGps = loc.latitude == null && loc.longitude == null;
      const fill = {
        county: loc.county ?? s.county,
        state: loc.state ?? s.state,
        city: loc.city ?? s.city,
        latitude: noGps ? s.latitude ?? null : loc.latitude,
        longitude: noGps ? s.longitude ?? null : loc.longitude,
      };
      if (Object.keys(fill).some((k) => fill[k] !== loc[k])) geo.push({ id: loc.id, ...storable(fill) });
    }
    const found = s ? wanted(index) : {};
    const emergencySource = Object.keys(found).length ? storable(found) : null;
    const before = importedValues(loc.emergencySource);
    const after = importedValues(emergencySource);
    const next = {};
    for (const column of COLUMNS) next[column] = (loc[column] ?? null) === before[column] ? after[column] : loc[column];
    if (COLUMNS.some((c) => next[c] !== (loc[c] ?? null)) || canonical(emergencySource) !== canonical(loc.emergencySource)) {
      emergency.push({ id: loc.id, ...next, emergencySource: emergencySource && JSON.stringify(emergencySource) });
    }
  }
  counts.locationsGeoFilled = await updateById(prisma, 'Location', geo, { county: 'text', state: 'text', city: 'text', latitude: 'float8', longitude: 'float8' });
  counts.locationsEmergencyUpdated = await updateById(prisma, 'Location', emergency, { ...Object.fromEntries(COLUMNS.map((c) => [c, 'text'])), emergencySource: 'jsonb' });
}

async function loadCalibration(prisma, counts) {
  // R13 observed intervals; no interval means no due date. An interval an admin set (anything but the old invented
  // 365) is kept.
  counts.calibrationsUpdated = await prisma.$executeRaw`
    UPDATE "FleetCalibration" c SET "frequencyDays" = v.freq, "nextDueAt" = v.next,
      status = (CASE WHEN c.status::text NOT IN ('CURRENT', 'DUE_SOON', 'OVERDUE') THEN c.status::text
        WHEN v.next IS NULL THEN 'CURRENT' WHEN v.next < now() THEN 'OVERDUE'
        WHEN v.next <= now() + interval '30 days' THEN 'DUE_SOON' ELSE 'CURRENT' END)::"FleetCalibrationStatus",
      "updatedAt" = now()
    FROM (SELECT payload->>'asset_number' AS asset, (payload->>'calibration_interval_derived')::int AS freq,
            (NULLIF(payload->>'next_due_derived', ''))::timestamp AS next
          FROM "HandoffRecord" WHERE dataset = 'supp_calibration_next_due_v83') v
    WHERE c."assetCode" = v.asset AND c.code LIKE 'CAL-H-%' AND (c."frequencyDays" IS NULL OR c."frequencyDays" = 365)
      AND (c."frequencyDays" IS DISTINCT FROM v.freq OR c."nextDueAt" IS DISTINCT FROM v.next)`;
}

async function loadInvoicedTotals(prisma, counts) {
  // A ticket row is one per WO and holds its ticket numbers ("n1, n2"); its total needs an R15 total for every number.
  counts.salesTicketsInvoiced = await prisma.$executeRaw`
    WITH t AS (
      SELECT st.id, unnest(string_to_array(st."submissionNumber", ', ')) AS n FROM "SalesTicket" st WHERE st."submissionNumber" IS NOT NULL),
    s AS (
      SELECT t.id, CASE WHEN count(h.payload->>'invoiced_total_derived') = count(*)
        THEN sum((h.payload->>'invoiced_total_derived')::numeric) END AS total
      FROM t LEFT JOIN "HandoffRecord" h ON h.dataset = 'supp_sales_ticket_derived' AND h.payload->>'sales_ticket' = t.n
      GROUP BY t.id)
    UPDATE "SalesTicket" st SET "invoicedTotal" = s.total, "updatedAt" = now()
    FROM s WHERE st.id = s.id AND s.total IS NOT NULL AND st."invoicedTotal" IS DISTINCT FROM s.total`;
  const [row] = await prisma.$queryRaw`
    WITH t AS (SELECT unnest(string_to_array("submissionNumber", ', ')) AS n FROM "SalesTicket")
    SELECT count(*)::int AS matched FROM "HandoffRecord" h
    WHERE h.dataset = 'supp_sales_ticket_derived' AND h.payload->>'sales_ticket' IN (SELECT n FROM t)`;
  counts.ticketNumbersMatched = row.matched;
}

/** job_type / record_kind / is_test on work orders, and the title no longer falls back to the submission number. */
async function loadWorkOrders(prisma, counts) {
  const rows = v8Fields().workOrders.map(storable);
  counts.workOrdersUpdated = 0;
  for (let i = 0; i < rows.length; i += 1000) {
    const chunk = rows.slice(i, i + 1000);
    counts.workOrdersUpdated += await prisma.$executeRawUnsafe(`
      UPDATE "WorkOrder" w SET "jobType" = v.jt, "recordKind" = v.rk, "isTest" = v.test,
        title = CASE WHEN w.title = v.sub THEN v.title ELSE w.title END, "updatedAt" = now()
      FROM unnest($1::text[], $2::text[], $3::text[], $4::boolean[], $5::text[], $6::text[]) AS v(code, jt, rk, test, sub, title)
      WHERE w.code = v.code AND (w."jobType" IS DISTINCT FROM v.jt OR w."recordKind" IS DISTINCT FROM v.rk
        OR w."isTest" <> v.test OR (w.title = v.sub AND w.title IS DISTINCT FROM v.title))`,
      ...['code', 'jobType', 'recordKind', 'isTest', 'submission', 'title'].map((k) => chunk.map((r) => r[k])));
  }
}

/**
 * Handoff time entries → their work order (the typed WO number, or "2026 46006514-WO" read as 46006514): job type,
 * customer and location names from the WO, and the WO's sales ticket when it has exactly one (else the one of this
 * employee, when exactly one). Only empty fields are filled.
 */
async function linkTimeEntries(prisma, counts) {
  counts.timeEntriesLinked = await prisma.$executeRaw`
    WITH m AS (
      SELECT te.id, w."jobType" AS jt, c.name AS customer, l.name AS location, COALESCE(t.only, t.mine) AS ticket
      FROM "TimeEntry" te
      JOIN "WorkOrder" w ON w.code = te."workOrderCode" OR w.code = substring(te."workOrderCode" from '^20[0-9]{2} ?([0-9]{8})-WO$')
      LEFT JOIN "Customer" c ON c.id = w."customerId"
      LEFT JOIN "Location" l ON l.id = w."locationId"
      CROSS JOIN LATERAL (
        SELECT CASE WHEN count(*) = 1 THEN min(s.id) END AS only,
          CASE WHEN count(*) FILTER (WHERE s."employeeId" = te."employeeId") = 1
            THEN min(s.id) FILTER (WHERE s."employeeId" = te."employeeId") END AS mine
        FROM "SalesTicket" s WHERE s."workOrderId" = w.id AND s."archivedAt" IS NULL) t
      WHERE te."jobSiteLabel" = 'HANDOFF')
    UPDATE "TimeEntry" te SET "jobType" = COALESCE(te."jobType", m.jt), "salesTicketId" = COALESCE(te."salesTicketId", m.ticket),
      "customerName" = COALESCE(te."customerName", m.customer), "jobLocation" = COALESCE(te."jobLocation", m.location),
      "updatedAt" = now()
    FROM m WHERE te.id = m.id
      AND ((te."jobType" IS NULL AND m.jt IS NOT NULL) OR (te."salesTicketId" IS NULL AND m.ticket IS NOT NULL)
        OR (te."customerName" IS NULL AND m.customer IS NOT NULL) OR (te."jobLocation" IS NULL AND m.location IS NOT NULL))`;
}

/**
 * Sales ticket technician from sales_ticket_extras (one row per ticket line; submission_number "2023 38002710-ST"):
 * every ticket number on the row must name the same payroll / training employee, matched the way the links loader
 * matches people (person_key = the payroll name; medium-confidence aliases and unmatched names wait for the client).
 */
async function linkTicketEmployees(prisma, counts) {
  counts.salesTicketEmployeesFilled = await prisma.$executeRaw`
    WITH t AS (
      SELECT st.id, unnest(string_to_array(st."submissionNumber", ', ')) AS n
      FROM "SalesTicket" st WHERE st."employeeId" IS NULL AND st."submissionNumber" IS NOT NULL),
    v AS (
      SELECT t.id, min(e.id) AS emp FROM t
      LEFT JOIN "HandoffRecord" h ON h.dataset = 'supp_sales_ticket_extras'
        AND substring(h.payload->>'submission_number' from '([0-9]+)-ST$') = t.n
      LEFT JOIN "Employee" e ON e."displayName" = h.payload->>'person_key' AND (e.code LIKE 'PAY-%' OR e.code LIKE 'TRN-%')
        AND h.payload->>'person_match' IN ('name_order', 'alias_confirmed', 'alias_high')
      GROUP BY t.id HAVING count(DISTINCT e.id) = 1 AND count(*) FILTER (WHERE e.id IS NULL) = 0)
    UPDATE "SalesTicket" st SET "employeeId" = v.emp, "updatedAt" = now() FROM v WHERE st.id = v.id`;
}

/** key → value, with a key that maps to two different values left out. */
function uniqueMap(pairs) {
  const map = new Map();
  for (const [key, value] of pairs) if (key) map.set(key, map.has(key) && map.get(key) !== value ? null : value);
  for (const [key, value] of map) if (value === null) map.delete(key);
  return map;
}

// A name with case, spacing and punctuation ignored ("A&B Oil, LLC" = "a and b oil llc").
const normSql = (expr) => `regexp_replace(replace(lower(${expr}), '&', ' and '), '[^a-z0-9]+', '', 'g')`;
// The client's alias rule (dhs_customer_name_aliases.json `rule`): the name without company suffixes; same as coreKey.
const coreSql = (expr) => `regexp_replace(regexp_replace(lower(${expr}),
  '\\y(llc|inc|lp|ltd|co|corp|company|operating|energy|resources|services?|production|oil|gas|e ?& ?p|usa|holdings?|partners)\\y', ' ', 'g'),
  '[^a-z0-9]+', '', 'g')`;

/**
 * Sales activity customer / contact from the typed form fields (activities with a NetSuite match got theirs on insert):
 * the one live customer with the same normalized name, else the client's name alias (customer_name_aliases), else the
 * one NetSuite customer with the same core name (the aliases' own rule, 5+ characters), else the one live customer with
 * that core name; location_raw is where the rep
 * logged the call (GPS), not a site, so no location is linked. The contact only when one contact of that customer has the typed email, else the typed name. Only empty links are
 * filled. Done in SQL: loading the contacts here would add ~25 MB to the 256 MB loader.
 */
async function linkSalesActivities(prisma, counts) {
  const aliases = (readSeed('dhs_customer_name_aliases.json').applied || []).filter((a) => text(a.raw_name) && text(a.customer_id));
  const typed = (field) => `(SELECT h.payload->>'${field}' FROM "HandoffRecord" h WHERE h.dataset = 'supp_sales_activity' AND h.payload->>'activityCode' = a."activityCode")`;
  counts.salesActivityCustomersLinked = await prisma.$executeRawUnsafe(`
    WITH named AS (
      SELECT ${normSql('name')} AS k, min(id) AS id FROM "Customer" WHERE "archivedAt" IS NULL GROUP BY 1 HAVING count(*) = 1),
    alias AS (
      SELECT ${normSql('v.raw')} AS k, min(c.id) AS id FROM unnest($1::text[], $2::text[]) AS v(raw, ref)
      JOIN "Customer" c ON c."archivedAt" IS NULL AND (c.code = v.ref OR c."netsuiteId" = v.ref) GROUP BY 1 HAVING count(DISTINCT c.id) = 1),
    core AS (
      SELECT ${coreSql('name')} AS k, COALESCE(
        CASE WHEN count(*) FILTER (WHERE "netsuiteId" IS NOT NULL) = 1 THEN min(id) FILTER (WHERE "netsuiteId" IS NOT NULL) END,
        CASE WHEN count(*) = 1 THEN min(id) END) AS id
      FROM "Customer" WHERE "archivedAt" IS NULL GROUP BY 1 HAVING length(${coreSql('name')}) >= 5),
    m AS (
      SELECT a.id, ${normSql(typed('customer_raw'))} AS k, ${coreSql(typed('customer_raw'))} AS ck
      FROM "SalesActivity" a WHERE a."customerId" IS NULL)
    UPDATE "SalesActivity" a SET "customerId" = COALESCE(n.id, al.id, co.id), "updatedAt" = now()
    FROM m LEFT JOIN named n ON n.k = m.k LEFT JOIN alias al ON al.k = m.k LEFT JOIN core co ON co.k = m.ck
    WHERE a.id = m.id AND m.k <> '' AND COALESCE(n.id, al.id, co.id) IS NOT NULL`,
    aliases.map((a) => text(a.raw_name)), aliases.map((a) => text(a.customer_id)));
  counts.salesActivityContactsLinked = await prisma.$executeRawUnsafe(`
    WITH c AS (
      SELECT DISTINCT ct.id, x.customer, lower(trim(ct.email)) AS email, ${normSql('ct."fullName"')} AS name
      FROM "Contact" ct
      CROSS JOIN LATERAL (SELECT ct."primaryCustomerId" AS customer UNION SELECT l."customerId" FROM "ContactCustomer" l WHERE l."contactId" = ct.id) x
      WHERE ct."archivedAt" IS NULL AND x.customer IS NOT NULL),
    m AS (
      SELECT a.id, a."customerId" AS customer, lower(trim(${typed('contact_email_raw')})) AS email, ${normSql(typed('contact_name_raw'))} AS name
      FROM "SalesActivity" a WHERE a."contactId" IS NULL AND a."customerId" IS NOT NULL),
    pick AS (
      SELECT m.id, COALESCE(
        (SELECT CASE WHEN count(*) = 1 THEN min(c.id) END FROM c WHERE c.customer = m.customer AND m.email <> '' AND c.email = m.email),
        (SELECT CASE WHEN count(*) = 1 THEN min(c.id) END FROM c WHERE c.customer = m.customer AND m.name <> '' AND c.name = m.name)) AS contact
      FROM m)
    UPDATE "SalesActivity" a SET "contactId" = pick.contact, "updatedAt" = now()
    FROM pick WHERE a.id = pick.id AND pick.contact IS NOT NULL`);
}

/**
 * Sales reps stay names (no logins). Account owner (customer_extras R10, a typed variant) → the rep whose R16 variant
 * list holds it; quote owner → the rep of the quote's sales_rep_key_v83. Only filled while there is no user and no name.
 */
async function loadRepOwners(prisma, counts) {
  const reps = (await prisma.handoffRecord.findMany({ where: { dataset: 'supp_sales_reps' }, select: { payload: true } })).map((r) => r.payload);
  const byVariant = uniqueMap(reps.flatMap((r) => [r.rep, ...text(r.variants).split(';')].map((v) => [text(v).toLowerCase(), text(r.rep)])));
  const owners = [];
  for (const { payload: c } of await prisma.handoffRecord.findMany({ where: { dataset: 'supp_customer_extras' }, select: { payload: true } })) {
    const rep = byVariant.get(text(c.account_owner_derived).toLowerCase());
    if (rep && text(c.customer_code)) owners.push([text(c.customer_code), rep]);
  }
  counts.accountOwnersFilled = await prisma.$executeRaw`
    UPDATE "Customer" c SET "accountOwnerName" = v.rep, "updatedAt" = now()
    FROM unnest(${owners.map((o) => o[0])}::text[], ${owners.map((o) => o[1])}::text[]) AS v(code, rep)
    WHERE c.code = v.code AND c."archivedAt" IS NULL AND c."assignedRepId" IS NULL AND c."accountOwnerName" IS NULL`;
  counts.quoteOwnersFilled = await prisma.$executeRaw`
    WITH k AS (
      SELECT payload->>'submission_number' AS n, min(payload->>'sales_rep_key_v83') AS k FROM "HandoffRecord"
      WHERE dataset = 'supp_customer_quotes' GROUP BY 1 HAVING count(DISTINCT payload->>'sales_rep_key_v83') = 1)
    UPDATE "Quote" q SET "ownerName" = r.payload->>'rep', "updatedAt" = now()
    FROM k JOIN "HandoffRecord" r ON r.dataset = 'supp_sales_reps' AND r.payload->>'rep_key' = k.k
    WHERE q."quoteNumber" = k.n AND q."ownerId" IS NULL AND q."ownerName" IS NULL`;
}

async function main() {
  if (!fs.existsSync(FIELDS)) {
    console.log('No data/handoff/v8_fields.json.gz, skipping v8');
    return;
  }
  const prisma = new PrismaClient();
  try {
    const [enc] = await prisma.$queryRaw`SHOW server_encoding`;
    latin1Only = !/UTF8/i.test(String(enc.server_encoding));
    const done = await prisma.handoffLoad.findUnique({ where: { id: 'handoff-v8' } });
    if (done?.version === STEPS) {
      console.log('Handoff v8.7 steps already loaded');
      return;
    }
    if (!(await prisma.handoffRecord.count({ where: { dataset: 'supp_expenses' } }))) {
      console.log('Supplement v8 rows not loaded yet, skipping v8');
      return;
    }
    const counts = {};
    // The steps that read many rows run before locations, which holds the large seed fields; time entry links need the
    // work orders' job types.
    for (const [name, step] of [['customer merges', mergeCustomers], ['duplicate customers', mergeDuplicateCustomers], ['contact merges', mergeContacts], ['typed tables', loadTyped],
      ['listed contacts', async (db, counts) => { counts.contactsCreatedFromList = await require('./v8-steps/crm.cjs').listedContacts(db); }],
      ['extras', fillExtras], ['sales activity links', linkSalesActivities], ['rep owners', loadRepOwners],
      ['crm backfills', async (db, counts) => { counts.crm = await require('./v8-steps/crm.cjs').run(db); }],
      ['people places', async (db, counts) => { counts.peoplePlaces = await require('./v8-steps/people-places.cjs').run(db); }],
      ['sales activity fields', async (db, counts) => { counts.sales = await require('./v8-steps/sales.cjs').run(db); }],
      ['pricing rule values', async (db, counts) => { counts.pricing = await require('./v8-steps/pricing.cjs').run(db); }],
      ['demo form rules', async (db, counts) => { counts.demoFormRules = await require('./v8-steps/demo-form-rules.cjs').run(db); }],
      ['calendar not connected', async (db, counts) => { counts.calendar = await require('./v8-steps/calendar.cjs').run(db); }],
      ['time off forms', async (db, counts) => { counts.timeOff = await require('./v8-steps/time-off.cjs').run(db); }],
      ['netsuite ids from picklist', async (db, counts) => { counts.netsuiteRd = await require('./v8-steps/netsuite-rd-customers.cjs').run(db); }],
      ['training results', async (db, counts) => { counts.training = await require('./v8-steps/training.cjs').run(db); }],
      ['training record types', async (db, counts) => { counts.safetyCertsPackets = await require('./v8-steps/safety-certs-packets.cjs').run(db); }],
      // Again for the contacts the CRM step made from sales-call emails.
      ['sales activity links', async (db, counts) => { const again = {}; await linkSalesActivities(db, again); counts.salesActivityContactsLinkedAfterCrm = again.salesActivityContactsLinked; }],
      ['pay amounts encrypted', async (db, counts) => { counts.payAmounts = await require('./v8-steps/pay-amounts.cjs').run(db); }],
      ['hr employees', async (db, counts) => { counts.hrEmployees = await require('./v8-steps/hr-employees.cjs').run(db); }],
      ['fleet assets', async (db, counts) => { counts.fleetAssets = await require('./v8-steps/fleet-assets.cjs').run(db); }],
      ['fleet truck inventory', async (db, counts) => { counts.fleetYard = await require('./v8-steps/fleet-yard.cjs').run(db); }],
      ['fleet unaccounted register', async (db, counts) => { counts.fleetRules = await require('./v8-steps/fleet-rules.cjs').run(db); }],
      ['fleet inspections', async (db, counts) => { counts.fleetInspections = await require('./v8-steps/fleet-inspections.cjs').run(db); }],
      ['fleet calibration and customer equipment', async (db, counts) => { counts.fleetCalibration = await require('./v8-steps/fleet-calibration.cjs').run(db); }],
      ['purchase order section lines', async (db, counts) => { counts.opsPurchaseOrders = await require('./v8-steps/ops-po.cjs').run(db); }],
      ['work order dates', async (db, counts) => { counts.opsWorkOrders = await require('./v8-steps/ops-workorders.cjs').run(db); }],
      ['safety form locations', async (db, counts) => { counts.safetyForms = await require('./v8-steps/safety-forms.cjs').run(db); }],
      ['document submittals', async (db, counts) => { counts.safetyDocsPolicies = await require('./v8-steps/safety-docs-policies.cjs').run(db); }],
      ['ticket employees', linkTicketEmployees], ['locations', loadLocations], ['calibration', loadCalibration],
      ['invoiced totals', loadInvoicedTotals], ['work orders', loadWorkOrders], ['time entry links', linkTimeEntries],
      ['time entries from the seed', async (db, counts) => { counts.timeEntries = await require('./v8-steps/time-entries.cjs').run(db); }],
      // after work orders: PRE_PLATFORM goes on the tickets of client work orders (recordKind)
      ['billing hours and netsuite status', async (db, counts) => { counts.opsBilling = await require('./v8-steps/ops-billing.cjs').run(db); }]]) {
      console.log(`Handoff v8: ${name}`);
      await step(prisma, counts);
    }
    await prisma.handoffLoad.upsert({
      where: { id: 'handoff-v8' },
      update: { version: STEPS, loadedAt: new Date(), counts },
      create: { id: 'handoff-v8', version: STEPS, counts },
    });
    console.log('Handoff v8.7 loaded', counts);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Handoff v8 load failed:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { STEPS };
