/**
 * Load the client's standard supplement (data/supplement/*.json.gz, built by pack-supplement.cjs)
 * into HandoffRecord, one dataset per table: "supp_<table>", recordKey "<source_file>|<source_row>"
 * (or the row's position when a table has no source row). Payloads are the rows exactly as sent.
 * Runs at startup after the handoff loaders; skips itself once this version is loaded.
 *
 *   node scripts/load-supplement.cjs
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { PrismaClient } = require('@prisma/client');

const VERSION = 'v7.11';

/** Same rule as the handoff loaders: UTF8 keeps text as sent (minus NUL); WIN1252 drops what it can't store. */
let latin1Only = false;
function storable(value) {
  if (typeof value === 'string') return latin1Only ? value.replace(/[^\u0000-ÿ]/g, '') : value.replace(/\u0000/g, '');
  if (Array.isArray(value)) return value.map(storable);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[storable(key)] = storable(item);
    return out;
  }
  return value;
}

function recordKeys(rows) {
  const seen = new Map();
  return rows.map((row, index) => {
    const key = row.source_file != null && row.source_row != null ? `${row.source_file}|${row.source_row}` : `#${index}`;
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

async function main() {
  const dir = path.join(__dirname, '..', 'data', 'supplement');
  if (!fs.existsSync(dir)) {
    console.log('No supplement folder, skipping');
    return;
  }
  const prisma = new PrismaClient();
  try {
    const [enc] = await prisma.$queryRaw`SHOW server_encoding`;
    latin1Only = !/UTF8/i.test(String(enc.server_encoding));
    const done = await prisma.handoffLoad.findUnique({ where: { id: 'supplement' } });
    if (done?.version === VERSION) {
      console.log(`Supplement ${VERSION} already loaded`);
      return;
    }
    const counts = {};
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json.gz')).sort()) {
      // One table at a time keeps the heap small on the 512 MB instance.
      const { table, rows } = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, file))).toString('utf8'));
      const dataset = `supp_${table}`;
      const keys = recordKeys(rows);
      for (let i = 0; i < rows.length; i += 200) {
        await prisma.handoffRecord.createMany({
          data: rows.slice(i, i + 200).map((row, j) => ({ dataset, recordKey: storable(keys[i + j]), payload: storable(row) })),
          skipDuplicates: true,
        });
      }
      const stored = await prisma.handoffRecord.count({ where: { dataset } });
      if (stored !== rows.length) throw new Error(`${dataset}: ${stored} stored, ${rows.length} in the file`);
      counts[table] = rows.length;
    }
    // Runs with the load, once per version, so later edits in the app are not overwritten.
    Object.assign(counts, await linkCustomers(prisma));
    await prisma.handoffLoad.upsert({
      where: { id: 'supplement' },
      update: { version: VERSION, loadedAt: new Date(), counts },
      create: { id: 'supplement', version: VERSION, counts },
    });
    console.log(`Supplement ${VERSION} loaded`, counts);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('Supplement load failed:', error.message);
  process.exitCode = 1;
});
