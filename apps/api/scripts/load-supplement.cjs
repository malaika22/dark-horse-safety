/**
 * Load the client's standard supplement (data/supplement/*.json.gz, built by pack-supplement.cjs)
 * into HandoffRecord, one dataset per table: "supp_<table>", recordKey "<source_file>|<source_row>"
 * (or the row's position when a table has no source row). Payloads are the rows as sent, minus the datasets and
 * fields no code reads (handoff-trim.cjs).
 * Runs at startup after the handoff loaders; skips itself once this version is loaded.
 *
 *   node scripts/load-supplement.cjs
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { PrismaClient } = require('@prisma/client');
const { DROP_DATASETS, trimPayload } = require('./handoff-trim.cjs');

// v8.7.1: adds jsa_details (packed in parts). v8.7.2: keeps work_order_extras, extra_forms_v8, employee_pto_by_type,
// login_users, off_cycle_runs, expense receipts and the ticket PO again (handoff-trim.cjs).
// A new version reloads every table once, by key; only changed rows are written.
const VERSION = 'v8.7.2';
// The steps that match the raw records to app records. Bump when a step is added, so it also runs on a database
// that already has this supplement version loaded.
const LINK_STEPS = 'customers,quotes,employees,fleet';

/** Same rule as the handoff loaders: UTF8 keeps text as sent (minus NUL); WIN1252 drops what it can't store. */
let latin1Only = false;
async function checkEncoding(prisma) {
  const [enc] = await prisma.$queryRaw`SHOW server_encoding`;
  latin1Only = !/UTF8/i.test(String(enc.server_encoding));
}
function storable(value) {
  if (typeof value === 'string') return latin1Only ? value.replace(/[^\u0000-ÿ]/g, '') : value.replace(/\u0000/g, '');
  if (Array.isArray(value)) return value.map(storable);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[storable(key)] = storable(item);
    return out;
  }
  return value;
}

/** `seen` and `offset` carry across the parts of one table, so a part gives the same keys as one whole file. */
function recordKeys(rows, seen = new Map(), offset = 0) {
  return rows.map((row, index) => {
    const key = row.source_file != null && row.source_row != null ? `${row.source_file}|${row.source_row}` : `#${offset + index}`;
    const n = (seen.get(key) || 0) + 1;
    seen.set(key, n);
    return n === 1 ? key : `${key}|${n}`;
  });
}

/** NetSuite customer master (supp_customer_receivables) → CRM customers and the NetSuite directory. */
async function linkCustomers(prisma) {
  // One transaction keeps every statement on the connection that holds the temp table.
  return prisma.$transaction(async (tx) => {
    // Match each NetSuite customer to one CRM customer: by code (work orders use the NetSuite internal id),
    // then by NetSuite id, then by the handoff customer name the client matched it to (only when unique).
    await tx.$executeRawUnsafe(`
      CREATE TEMP TABLE ns ON COMMIT DROP AS
      SELECT h.payload->>'netsuite_id' AS ns_id, h.payload AS p,
        COALESCE(
          (SELECT c.id FROM "Customer" c WHERE c.code = h.payload->>'netsuite_id'),
          (SELECT min(c.id) FROM "Customer" c WHERE c."netsuiteId" = h.payload->>'netsuite_id'),
          (SELECT min(c.id) FROM "Customer" c WHERE lower(c.name) = lower(h.payload->>'seed_customer_name')
             HAVING count(*) = 1)
        ) AS customer_id
      FROM "HandoffRecord" h WHERE h.dataset = 'supp_customer_receivables'`);
    // NetSuite duplicates (same customer twice): link the record with sales, else the latest changed;
    // the other stays in the NetSuite directory only, so no duplicate CRM customer is made.
    await tx.$executeRawUnsafe(`ALTER TABLE ns ADD COLUMN dup boolean NOT NULL DEFAULT false`);
    await tx.$executeRawUnsafe(`
      UPDATE ns SET dup = true, customer_id = NULL FROM (
        SELECT ns_id, row_number() OVER (PARTITION BY customer_id
          ORDER BY COALESCE(p->>'date_of_first_sale', '') <> '' DESC, p->>'last_modified' DESC, ns_id) AS rn
        FROM ns WHERE customer_id IS NOT NULL) r
      WHERE r.ns_id = ns.ns_id AND r.rn > 1`);
    const created = await tx.$executeRawUnsafe(`
      INSERT INTO "Customer" (id, code, name, status, "createdAt", "updatedAt")
      SELECT gen_random_uuid()::text, ns_id, p->>'name', 'ACTIVE', NOW(), NOW() FROM ns WHERE customer_id IS NULL AND NOT dup
      ON CONFLICT (code) DO NOTHING`);
    await tx.$executeRawUnsafe(`UPDATE ns SET customer_id = c.id FROM "Customer" c WHERE ns.customer_id IS NULL AND NOT ns.dup AND c.code = ns.ns_id`);
    const updated = await tx.$executeRawUnsafe(`
      UPDATE "Customer" c SET
        "netsuiteId" = ns.ns_id,
        "legalEntityName" = COALESCE(NULLIF(ns.p->>'company_name', ''), c."legalEntityName"),
        phone = COALESCE(NULLIF(ns.p->'fields'->>'Phone', ''), c.phone),
        email = COALESCE(NULLIF(ns.p->'fields'->>'Email', ''), c.email),
        "billingAddress" = COALESCE(NULLIF(concat_ws(', ',
          NULLIF(ns.p->'fields'->>'Billing Address 1', ''), NULLIF(ns.p->'fields'->>'Billing Address 2', ''),
          NULLIF(concat_ws(' ', NULLIF(ns.p->'fields'->>'Billing City', ''), NULLIF(ns.p->'fields'->>'Billing State/Province', ''),
            NULLIF(ns.p->'fields'->>'Billing Zip', '')), '')), ''), c."billingAddress"),
        "paymentTerms" = COALESCE(NULLIF(ns.p->>'terms', ''), c."paymentTerms"),
        "taxExempt" = (ns.p->'fields'->>'Taxable') = 'No',
        "creditLimit" = COALESCE(CASE WHEN ns.p->>'credit_limit' ~ '^[0-9]+(\\.[0-9]+)?$' THEN (ns.p->>'credit_limit')::numeric END, c."creditLimit"),
        "updatedAt" = NOW()
      FROM ns WHERE c.id = ns.customer_id`);
    await tx.$executeRawUnsafe(`
      INSERT INTO "NetSuiteCustomerDirectory" (id, "netsuiteId", name, "legalName", "customerType", "createdAt", "updatedAt")
      SELECT 'nsdir_' || ns_id, ns_id, p->>'name', NULLIF(p->>'company_name', ''),
        CASE WHEN p->'fields'->>'Is Individual' = 'Yes' THEN 'INDIVIDUAL' ELSE 'CUSTOMER' END, NOW(), NOW() FROM ns
      ON CONFLICT ("netsuiteId") DO UPDATE SET name = EXCLUDED.name, "legalName" = EXCLUDED."legalName",
        "customerType" = EXCLUDED."customerType", "updatedAt" = NOW()`);
    // "Customer since": the earliest of NetSuite's created date, first sale and first job, not the import date.
    await tx.$executeRawUnsafe(`
      UPDATE "Customer" c SET "createdAt" = s.since FROM (
        SELECT c2.id, LEAST(
          MIN(CASE WHEN ns.p->>'date_created' ~ '^\\d{4}-\\d{2}-\\d{2}' THEN (ns.p->>'date_created')::date END),
          MIN(CASE WHEN ns.p->>'date_of_first_sale' ~ '^\\d{4}-\\d{2}-\\d{2}' THEN (ns.p->>'date_of_first_sale')::date END),
          (SELECT MIN(w."serviceDate")::date FROM "WorkOrder" w WHERE w."customerId" = c2.id)) AS since
        FROM "Customer" c2 LEFT JOIN ns ON ns.customer_id = c2.id GROUP BY c2.id) s
      WHERE c.id = s.id AND s.since IS NOT NULL AND s.since < c."createdAt"`);
    // The 8 sample directory rows (NS-000xxxx) are not NetSuite customers.
    await tx.$executeRawUnsafe(`DELETE FROM "NetSuiteCustomerDirectory" WHERE "netsuiteId" LIKE 'NS-000%' AND NOT EXISTS (SELECT 1 FROM "Customer" c WHERE c."netsuiteId" = "NetSuiteCustomerDirectory"."netsuiteId")`);
    return { customersAdded: created, customersFilled: updated };
  }, { timeout: 120000 });
}

const money = (value) => {
  const n = Number(String(value ?? '').replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(n) && String(value ?? '').trim() !== '' ? n : null;
};

/** Past customer quotes (supp_customer_quotes, one row per line) → Quote + QuoteLineItem, sent on the form date. */
async function linkQuotes(prisma) {
  const rows = (await prisma.handoffRecord.findMany({ where: { dataset: 'supp_customer_quotes' }, select: { payload: true } }))
    .map((row) => row.payload)
    .sort((a, b) => a.source_row - b.source_row);
  const quotes = new Map();
  for (const row of rows) {
    const quote = quotes.get(row.submission_number) || { row, lines: [] };
    quote.lines.push(row);
    quotes.set(row.submission_number, quote);
  }
  const existing = new Set((await prisma.quote.findMany({ where: { quoteNumber: { in: [...quotes.keys()] } }, select: { quoteNumber: true } })).map((q) => q.quoteNumber));

  // Customer: the client's NetSuite match, then the client's matched name, then the typed name (when one customer
  // has it), else an NM-<hash> customer like the handoff loader makes for typed work order names, marked for review.
  const customers = await prisma.customer.findMany({ select: { id: true, code: true, name: true, netsuiteId: true } });
  const byNetsuite = new Map(customers.filter((c) => c.netsuiteId).map((c) => [c.netsuiteId, c.id]));
  const byCode = new Map(customers.map((c) => [c.code, c.id]));
  const nameCount = new Map();
  for (const c of customers) nameCount.set(c.name.trim().toLowerCase(), (nameCount.get(c.name.trim().toLowerCase()) || 0) + 1);
  const byName = new Map(customers.filter((c) => nameCount.get(c.name.trim().toLowerCase()) === 1).map((c) => [c.name.trim().toLowerCase(), c.id]));
  const users = await prisma.user.findMany({ select: { id: true, firstName: true, lastName: true } });
  const byUser = new Map(users.map((u) => [`${u.firstName ?? ''} ${u.lastName ?? ''}`.trim().toLowerCase(), u.id]));

  const newCustomers = new Map();
  const quoteRows = [];
  const lineRows = [];
  for (const [number, { row, lines }] of quotes) {
    if (existing.has(number)) continue;
    const typed = String(row.customer_raw || row.fields?.['CUSTOMER NAME'] || '').trim();
    let customerId = byNetsuite.get(String(row.customer_netsuite_id || ''))
      || byName.get(String(row.customer_name_matched || '').trim().toLowerCase())
      || byName.get(typed.toLowerCase());
    if (!customerId) {
      const code = typed ? `NM-${crypto.createHash('sha1').update(typed.toLowerCase()).digest('hex').slice(0, 12)}` : 'UNASSIGNED';
      customerId = byCode.get(code) || newCustomers.get(code)?.id;
      if (!customerId) {
        customerId = crypto.randomUUID();
        newCustomers.set(code, { id: customerId, code, name: typed || 'Unassigned', status: 'NEEDS_REVIEW' });
      }
    }
    const distinct = (key) => [...new Set(lines.map((l) => String(l.fields?.[key] ?? '').trim()).filter(Boolean))];
    const salesperson = String(row.fields?.SALESPERSON || '').trim();
    const notes = [
      salesperson && `Salesperson: ${salesperson}`,
      ...distinct('CONTACT NAME & PHONE NUMBER').map((v) => `Contact: ${v}`),
      ...distinct('EMAIL ADDRESS').map((v) => `Email: ${v}`),
      ...distinct('JOB INFORMATION (IF APPLICABLE)').map((v) => `Job: ${v}`),
      ...distinct('ADDITIONAL INFORMATION'),
      ...distinct('COMMENTS'),
    ].filter(Boolean).join('\n');
    const id = crypto.randomUUID();
    const date = row.submission_date ? new Date(`${row.submission_date}T12:00:00Z`) : new Date();
    quoteRows.push({
      id, quoteNumber: number, amount: money(row.fields?.['TOTAL.1']) ?? lines.reduce((s, l) => s + (money(l.fields?.TOTAL) ?? 0), 0),
      status: 'SENT', sentAt: date, createdAt: date, notes: notes || null, customerId,
      ownerId: byUser.get(salesperson.toLowerCase()) || null,
    });
    lines.forEach((l, i) => lineRows.push({
      quoteId: id, item: String(l.fields?.['PRODUCT OR SERVICE DESCRIPTION'] || '—'), sortOrder: i,
      quantity: money(l.fields?.QUANTITY) ?? 1, rate: money(l.fields?.PRICE) ?? 0, amount: money(l.fields?.TOTAL) ?? 0,
    }));
  }
  await prisma.customer.createMany({ data: storable([...newCustomers.values()]), skipDuplicates: true });
  for (let i = 0; i < quoteRows.length; i += 100) await prisma.quote.createMany({ data: storable(quoteRows.slice(i, i + 100)), skipDuplicates: true });
  for (let i = 0; i < lineRows.length; i += 200) await prisma.quoteLineItem.createMany({ data: storable(lineRows.slice(i, i + 200)) });
  return { quotesAdded: quoteRows.length, quoteLines: lineRows.length, quoteCustomersAdded: newCustomers.size };
}

/** Employee profile extras → the 88 payroll employees (PAY-*), matched on the payroll name (person_key). */
async function linkEmployees(prisma) {
  const pay = `e.code LIKE 'PAY-%' AND upper(e."displayName") = upper`;
  const email = await prisma.$executeRawUnsafe(`
    UPDATE "Employee" e SET email = h.payload->'login_emails'->>0, "updatedAt" = NOW()
    FROM "HandoffRecord" h
    WHERE h.dataset = 'supp_profile' AND ${pay}(h.payload->>'person_key')
      AND COALESCE(h.payload->'login_emails'->>0, '') <> ''`);
  // Supervisor: the one most often on the employee's timesheets; else the typed usual supervisor when the
  // handoff name map ties it to exactly one payroll employee.
  const supervisor = await prisma.$executeRawUnsafe(`
    WITH ts AS (
      SELECT DISTINCT ON (pk) pk, sk FROM (
        SELECT upper(payload->>'person_key') pk, upper(payload->>'supervisor_person_key') sk, count(*) n
        FROM "HandoffRecord" WHERE dataset = 'supp_supervisor_by_timesheet_row'
          AND COALESCE(payload->>'supervisor_person_key', '') <> ''
          AND upper(payload->>'person_key') <> upper(payload->>'supervisor_person_key')
        GROUP BY 1, 2) x
      ORDER BY pk, n DESC, sk),
    typed AS (
      SELECT upper(h.payload->>'person_key') pk, min(upper(m.payload->>'employee_key')) sk
      FROM "HandoffRecord" h JOIN "HandoffRecord" m ON m.dataset = 'person_name_map'
        AND upper(m.payload->>'raw_name') = upper(h.payload->>'usual_supervisor')
      WHERE h.dataset = 'supp_profile' AND COALESCE(h.payload->>'usual_supervisor', '') <> ''
      GROUP BY 1 HAVING count(DISTINCT upper(m.payload->>'employee_key')) = 1),
    pick AS (
      SELECT COALESCE(ts.pk, typed.pk) pk, COALESCE(ts.sk, typed.sk) sk FROM ts FULL JOIN typed ON typed.pk = ts.pk)
    UPDATE "Employee" e SET "supervisorId" = s.id, "updatedAt" = NOW()
    FROM pick JOIN "Employee" s ON s.code LIKE 'PAY-%' AND upper(s."displayName") = pick.sk
    WHERE ${pay}(pick.pk) AND s.id <> e.id`);
  await prisma.$executeRawUnsafe(`
    UPDATE "Employee" e SET "directReportsCount" = (SELECT count(*) FROM "Employee" r WHERE r."supervisorId" = e.id)
    WHERE e.code LIKE 'PAY-%'`);
  const trucks = await prisma.$executeRawUnsafe(`
    UPDATE "Employee" e SET "assignedTruck" = t.asset, "updatedAt" = NOW()
    FROM (SELECT DISTINCT ON (upper(payload->>'driver_person_key')) upper(payload->>'driver_person_key') pk, payload->>'asset_number' asset
          FROM "HandoffRecord" WHERE dataset = 'supp_truck_assignments' AND COALESCE(payload->>'driver_person_key', '') <> ''
            AND COALESCE(payload->>'asset_number', '') <> ''
          ORDER BY upper(payload->>'driver_person_key'), payload->>'date_added' DESC NULLS LAST) t
    WHERE ${pay}(t.pk)`);
  return { employeeEmails: email, employeeSupervisors: supervisor, employeeTrucks: trucks };
}

// Each truck's consumables from its latest truck inventory form: a "do you have X?" yes is 1 on hand, no is 0, minimum 1.
// Only trucks without a saved profile get one, so counts edited in the app are kept.
async function linkFleet(prisma) {
  const trucks = await prisma.$executeRawUnsafe(`
    WITH latest AS (
      SELECT DISTINCT ON (payload->>'truck_asset_number') payload->>'truck_asset_number' truck,
             payload->>'submission_number' sub, (payload->>'submission_date')::timestamp counted
      FROM "HandoffRecord"
      WHERE dataset = 'supp_truck_consumables' AND COALESCE(payload->>'truck_asset_number', '') <> ''
      ORDER BY payload->>'truck_asset_number', payload->>'submission_date' DESC, payload->>'submission_number' DESC),
    answers AS (
      SELECT DISTINCT ON (l.truck, k) l.truck, l.counted,
             regexp_replace(regexp_replace(k, '^DO YOU HAVE (AN? )?', ''), '\\?$', '') item, v
      FROM latest l
      JOIN "HandoffRecord" h ON h.dataset = 'supp_truck_consumables' AND h.payload->>'submission_number' = l.sub,
           jsonb_each_text(h.payload->'fields') f(k, v)
      WHERE k LIKE 'DO YOU HAVE %' AND k NOT LIKE '%BELONG TO DARK HORSE%' AND v IN ('YES', 'NO')
      ORDER BY l.truck, k, v DESC)
    INSERT INTO "FleetTruckProfile" (id, name, documents, inventory, audit, movements, "updatedAt")
    SELECT gen_random_uuid()::text, truck, '[]'::jsonb,
           jsonb_agg(jsonb_build_object('id', gen_random_uuid()::text, 'item', item, 'qty', CASE WHEN v = 'YES' THEN 1 ELSE 0 END,
                                        'minimum', 1, 'tracked', true, 'documents', '[]'::jsonb) ORDER BY item),
           '[]'::jsonb, '[]'::jsonb, counted
    FROM answers GROUP BY truck, counted
    ON CONFLICT (name) DO NOTHING`);
  return { truckInventories: trucks };
}

/**
 * Each table into its dataset. Only rows whose payload changed are written, and only keys the client removed are
 * deleted: a delete + insert of every row left the old copies as dead space Postgres keeps, so each version bump
 * grew the table by its whole size. compact-handoff-records.cjs reuses this on an emptied table.
 */
async function loadTables(prisma, dir, files) {
  const counts = {};
  // <table>.json.gz, or <table>.part01.json.gz, <table>.part02.json.gz, ... for a table packed in parts.
  const tables = new Map();
  for (const file of files) {
    const name = file.split('.')[0];
    tables.set(name, [...(tables.get(name) || []), file]);
  }
  for (const [name, parts] of tables) {
    const dataset = `supp_${name}`;
    if (DROP_DATASETS.has(dataset)) continue;
    const seen = new Map();
    const kept = new Set();
    let total = 0;
    let written = 0;
    for (const file of parts) {
      // One file at a time keeps the heap small on the 512 MB instance.
      const { table, rows } = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, file))).toString('utf8'));
      if (table !== name) throw new Error(`${file} holds table ${table}`);
      const keys = recordKeys(rows, seen, total).map(storable);
      for (let i = 0; i < rows.length; i += 200) {
        const batch = keys.slice(i, i + 200);
        const payloads = rows.slice(i, i + 200).map((row) => JSON.stringify(storable(trimPayload(dataset, row))));
        // jsonb compares by value, so an unchanged row is left as it is (no new row version).
        written += await prisma.$executeRaw`
          INSERT INTO "HandoffRecord" (id, dataset, "recordKey", payload)
          SELECT gen_random_uuid()::text, ${dataset}, v.k, v.p::jsonb FROM unnest(${batch}::text[], ${payloads}::text[]) AS v(k, p)
          ON CONFLICT (dataset, "recordKey") DO UPDATE SET payload = EXCLUDED.payload
          WHERE "HandoffRecord".payload IS DISTINCT FROM EXCLUDED.payload`;
      }
      for (const key of keys) kept.add(key);
      total += rows.length;
    }
    const stale = (await prisma.handoffRecord.findMany({ where: { dataset }, select: { recordKey: true } }))
      .map((row) => row.recordKey)
      .filter((key) => !kept.has(key));
    for (let i = 0; i < stale.length; i += 500) {
      await prisma.handoffRecord.deleteMany({ where: { dataset, recordKey: { in: stale.slice(i, i + 500) } } });
    }
    const stored = await prisma.handoffRecord.count({ where: { dataset } });
    if (stored !== total) throw new Error(`${dataset}: ${stored} stored, ${total} in the file`);
    counts[name] = total;
    if (written || stale.length) console.log(`${dataset}: ${written} written, ${stale.length} removed`);
  }
  if (files.length) {
    // Datasets handoff-trim.cjs leaves out (seed and supplement), from databases loaded before it.
    const dropped = await prisma.handoffRecord.deleteMany({ where: { dataset: { in: [...DROP_DATASETS] } } });
    if (dropped.count) console.log(`${dropped.count} rows of unread datasets removed`);
  }
  return counts;
}

async function main() {
  const dir = path.join(__dirname, '..', 'data', 'supplement');
  if (!fs.existsSync(dir)) {
    console.log('No supplement folder, skipping');
    return;
  }
  const prisma = new PrismaClient();
  try {
    await checkEncoding(prisma);
    const done = await prisma.handoffLoad.findUnique({ where: { id: 'supplement' } });
    const linked = await prisma.handoffLoad.findUnique({ where: { id: 'supplement-links' } });
    if (done?.version === VERSION && linked?.version === LINK_STEPS) {
      console.log(`Supplement ${VERSION} already loaded`);
      return;
    }
    // When this version's raw records are already in, only the link steps below run.
    const files = done?.version === VERSION ? [] : fs.readdirSync(dir).filter((f) => f.endsWith('.json.gz')).sort();
    const counts = await loadTables(prisma, dir, files);
    // Runs once per version and set of steps, so later edits in the app are not overwritten. Each step skips or
    // fills only what is missing, so running it on an already loaded database is safe.
    const linkCounts = {};
    Object.assign(linkCounts, await linkCustomers(prisma));
    Object.assign(linkCounts, await linkQuotes(prisma));
    Object.assign(linkCounts, await linkEmployees(prisma));
    Object.assign(linkCounts, await linkFleet(prisma));
    Object.assign(counts, linkCounts);
    if (files.length) {
      await prisma.handoffLoad.upsert({
        where: { id: 'supplement' },
        update: { version: VERSION, loadedAt: new Date(), counts },
        create: { id: 'supplement', version: VERSION, counts },
      });
    }
    await prisma.handoffLoad.upsert({
      where: { id: 'supplement-links' },
      update: { version: LINK_STEPS, loadedAt: new Date(), counts: linkCounts },
      create: { id: 'supplement-links', version: LINK_STEPS, counts: linkCounts },
    });
    console.log(`Supplement ${VERSION} loaded`, counts);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Supplement load failed:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { VERSION, checkEncoding, loadTables, recordKeys };
