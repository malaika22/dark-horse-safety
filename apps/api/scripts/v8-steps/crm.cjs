/**
 * Handoff v8.7 CRM backfills. Idempotent: only adds rows or fills NULLs (plus the primary-link flag and an earlier
 * "customer since", see there). `run(prisma)` returns counts.
 *  - accountOwnersFromMerged: a typed-name (NM-) customer merged into a NetSuite customer carries its account owner
 *    (customer_extras account_owner_derived → supp_sales_reps) to the target, when the target has none and every
 *    merged source agrees on the rep.
 *  - contactEmailsFilled: contact email from contact_extras, customer_extras primary contact, sales-activity raw emails
 *    and customer quote emails, only
 *    on an exact (case/space-insensitive) name match with exactly one contact of the same customer, and only when the
 *    sources agree on one email.
 *  - activity*: see activityContacts. listedContacts (its own step, earlier): see createListedContacts.
 *  - primaryContactsMarked / primaryLinksAligned: see primaryContacts. expenseReceiptsNoted: see expenseReceipts.
 *  - customerSinceMovedEarlier: see customerSince.
 *  - item mappings: see itemMappings.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SEEDS = path.join(__dirname, '..', '..', 'data', 'handoff', 'seeds');
const slug = (value) => crypto.createHash('sha1').update(String(value).toLowerCase()).digest('hex').slice(0, 12);
const text = (v) => (v === null || v === undefined ? '' : String(v).trim());
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

function uniqueMap(pairs) {
  const map = new Map();
  for (const [key, value] of pairs) if (key) map.set(key, map.has(key) && map.get(key) !== value ? null : value);
  for (const [key, value] of map) if (value === null) map.delete(key);
  return map;
}

/** "JANE DOE C-432-555-0100" → { name: 'JANE DOE', email }. Same rule as splitQuoteContact in the quotes API. */
function splitContact(raw) {
  const v = text(raw);
  const email = v.match(/[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+/)?.[0] ?? null;
  const rest = email ? v.replace(email, ' ') : v;
  const i = rest.search(/(\s[A-Za-z]-\s*)?[+(]?\d/);
  const name = (i < 0 ? rest : rest.slice(0, i)).replace(/[\s\-'(/:,]+$/, '').trim();
  return { name: /[A-Za-z]/.test(name) ? name : '', email };
}

/** NM- customer code → the customer it was merged into (same pairs as mergeCustomers in load-handoff-v8.cjs). */
async function mergeTargets(prisma) {
  const pairs = new Map();
  const file = path.join(SEEDS, 'dhs_customer_name_aliases.json');
  if (fs.existsSync(file)) {
    for (const a of JSON.parse(fs.readFileSync(file, 'utf8')).applied || []) {
      if (text(a.raw_name) && text(a.customer_id)) pairs.set(`NM-${slug(text(a.raw_name))}`, text(a.customer_id));
    }
  }
  const merged = await prisma.$queryRaw`
    SELECT payload->>'customer_code' AS src, payload->>'merged_into_v83' AS dst FROM "HandoffRecord"
    WHERE dataset = 'supp_customer_extras' AND COALESCE(payload->>'merged_into_v83', '') <> ''`;
  for (const { src, dst } of merged) pairs.set(src, dst);
  return pairs;
}

async function accountOwnersFromMerged(prisma, customers, pairs) {
  const reps = (await prisma.handoffRecord.findMany({ where: { dataset: 'supp_sales_reps' }, select: { payload: true } })).map((r) => r.payload);
  const byVariant = uniqueMap(reps.flatMap((r) => [r.rep, ...text(r.variants).split(';')].map((v) => [text(v).toLowerCase(), text(r.rep)])));
  const live = customers.filter((c) => !c.archivedAt);
  const byCode = new Map(live.map((c) => [c.code, c.id]));
  const byNetsuite = new Map(live.filter((c) => c.netsuiteId).map((c) => [c.netsuiteId, c.id]));
  const ids = [];
  const names = [];
  for (const { payload: c } of await prisma.handoffRecord.findMany({ where: { dataset: 'supp_customer_extras' }, select: { payload: true } })) {
    const dstRef = pairs.get(text(c.customer_code));
    const dst = dstRef && (byCode.get(dstRef) || byNetsuite.get(dstRef));
    const rep = byVariant.get(text(c.account_owner_derived).toLowerCase());
    if (dst && rep) {
      ids.push(dst);
      names.push(rep);
    }
  }
  if (!ids.length) return 0;
  return prisma.$executeRaw`
    UPDATE "Customer" c SET "accountOwnerName" = v.rep, "updatedAt" = now()
    FROM (SELECT id, min(rep) AS rep FROM unnest(${ids}::text[], ${names}::text[]) AS u(id, rep) GROUP BY id HAVING count(DISTINCT rep) = 1) v
    WHERE c.id = v.id AND c."archivedAt" IS NULL AND c."assignedRepId" IS NULL AND c."accountOwnerName" IS NULL`;
}

/** Customer code or NetSuite id → the live customer's id: itself, or the customer it was merged into. */
function liveCustomer(customers, pairs) {
  const byCode = new Map(customers.map((c) => [c.code, c]));
  const byNetsuite = new Map(customers.filter((c) => c.netsuiteId && !c.archivedAt).map((c) => [c.netsuiteId, c]));
  return (ref) => {
    const c = byCode.get(ref) || byNetsuite.get(ref);
    if (!c) return null;
    if (!c.archivedAt) return c.id;
    const dst = pairs.get(c.code);
    const t = dst && (byCode.get(dst) || byNetsuite.get(dst));
    return t && !t.archivedAt ? t.id : null;
  };
}

// A contact of each live customer: the customer it is filed under and every customer it is linked to.
const CONTACTS_BY_CUSTOMER = (norm) => `c AS (
      SELECT DISTINCT ct.id, x.customer, ${norm('ct."fullName"')} AS name
      FROM "Contact" ct
      CROSS JOIN LATERAL (SELECT ct."primaryCustomerId" AS customer UNION SELECT l."customerId" FROM "ContactCustomer" l WHERE l."contactId" = ct.id) x
      WHERE ct."archivedAt" IS NULL AND x.customer IS NOT NULL),
    one AS (SELECT customer, name, min(id) AS id FROM c GROUP BY 1, 2 HAVING count(DISTINCT id) = 1)`;
const normName = (sql) => `lower(regexp_replace(trim(${sql}), '\\s+', ' ', 'g'))`;

/**
 * customer_extras primary_contact_name_derived (the client's pick) → Contact.isPrimary, on an exact
 * (case/space-insensitive) name match with a contact of the live customer, only for a customer that has no primary
 * contact yet (one set in the app stays). The customer's own row wins over the rows of customers merged into it
 * (those count only when they agree on one name). Two contacts with that name: the one with an email or phone, else
 * the oldest.
 * Then ContactCustomer.isPrimary (the customer's primary contact, as set-primary in the app writes it; the links loader
 * set it on every link) follows Contact.isPrimary on handoff contacts.
 */
async function primaryContacts(prisma, customers, pairs) {
  const live = liveCustomer(customers, pairs);
  const own = new Set(customers.filter((c) => !c.archivedAt).map((c) => c.code));
  const v = { customer: [], name: [], rank: [] };
  for (const { payload: x } of await prisma.handoffRecord.findMany({ where: { dataset: 'supp_customer_extras' }, select: { payload: true } })) {
    const id = live(text(x.customer_code));
    if (id && text(x.primary_contact_name_derived)) {
      v.customer.push(id);
      v.name.push(text(x.primary_contact_name_derived));
      v.rank.push(own.has(text(x.customer_code)) ? 0 : 1);
    }
  }
  const marked = !v.customer.length ? 0 : await prisma.$executeRawUnsafe(`
    WITH ${CONTACTS_BY_CUSTOMER(normName)},
    v AS (SELECT customer, rank, min(${normName('name')}) AS name FROM unnest($1::text[], $2::text[], $3::int[]) AS u(customer, name, rank)
      GROUP BY 1, 2 HAVING count(DISTINCT ${normName('name')}) = 1),
    ranked AS (
      SELECT c.id, v.customer, row_number() OVER (PARTITION BY v.customer ORDER BY v.rank,
        (COALESCE(p.email, '') = '' AND COALESCE(p.mobile, '') = '' AND COALESCE(p."officePhone", '') = ''), p."createdAt", p.id) AS n
      FROM v JOIN c ON c.customer = v.customer AND c.name = v.name JOIN "Contact" p ON p.id = c.id),
    pick AS (SELECT ranked.id FROM ranked WHERE n = 1
      AND NOT EXISTS (SELECT 1 FROM c JOIN "Contact" p ON p.id = c.id WHERE c.customer = ranked.customer AND p."isPrimary"))
    UPDATE "Contact" ct SET "isPrimary" = true, "updatedAt" = now()
    FROM pick WHERE ct.id = pick.id AND NOT ct."isPrimary"`, v.customer, v.name, v.rank);
  // shortcut: only the link to the contact's own customer follows; every handoff contact has that one link today.
  const linksAligned = await prisma.$executeRaw`
    UPDATE "ContactCustomer" l SET "isPrimary" = ct."isPrimary"
    FROM "Contact" ct WHERE ct.id = l."contactId" AND ct.code LIKE 'CON-H-%' AND l."customerId" = ct."primaryCustomerId"
      AND l."isPrimary" <> ct."isPrimary"`;
  return { primaryContactsMarked: marked, primaryLinksAligned: linksAligned };
}

/**
 * New contacts (code, name, live customer id, phone, email) with their customer link, unless that customer already has
 * a contact with the name, or a live contact has the email. Codes that exist are skipped. Returns the rows added.
 */
async function insertContacts(prisma, rows, note) {
  if (!rows.length) return 0;
  const col = (k) => rows.map((r) => r[k] ?? null);
  const added = await prisma.$executeRawUnsafe(`
    WITH ${CONTACTS_BY_CUSTOMER(normName)}
    INSERT INTO "Contact" (id, code, "fullName", mobile, email, "primaryCustomerId", status, notes, "updatedAt")
    SELECT gen_random_uuid()::text, v.code, v.name, v.phone, v.email, v.customer, 'ACTIVE', $6, now()
    FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[]) AS v(code, customer, name, phone, email)
    WHERE NOT EXISTS (SELECT 1 FROM c WHERE c.customer = v.customer AND c.name = ${normName('v.name')})
      AND NOT EXISTS (SELECT 1 FROM "Contact" e WHERE e."archivedAt" IS NULL AND v.email IS NOT NULL AND lower(trim(e.email)) = lower(v.email))
    ON CONFLICT (code) DO NOTHING`, col('code'), col('customer'), col('name'), col('phone'), col('email'), note);
  await prisma.$executeRaw`
    INSERT INTO "ContactCustomer" (id, "contactId", "customerId", "isPrimary")
    SELECT gen_random_uuid()::text, ct.id, ct."primaryCustomerId", false FROM "Contact" ct
    WHERE ct.code = ANY(${col('code')}::text[]) AND ct."primaryCustomerId" IS NOT NULL
    ON CONFLICT ("contactId", "customerId") DO NOTHING`;
  return added;
}

const nameKey = (name) => text(name).toLowerCase().replace(/\s+/g, ' ');

/**
 * contact_extras rows the links loader never made (it makes contacts from work orders only): created under the live
 * customer (itself, or the one it was merged into) with the client's code, name, phone and email. Rows the client
 * merged into another contact (merge_into_v85) stay out.
 */
async function createListedContacts(prisma, customers, pairs) {
  const live = liveCustomer(customers, pairs);
  const seen = new Set();
  const rows = [];
  for (const { payload: x } of await prisma.handoffRecord.findMany({ where: { dataset: 'supp_contact_extras' }, select: { payload: true } })) {
    const customer = live(text(x.customer_code));
    const key = `${customer}|${nameKey(x.contact_name)}`;
    if (!customer || !text(x.contact_name) || !text(x.contact_code_expected) || text(x.merge_into_v85) || seen.has(key)) continue;
    seen.add(key);
    rows.push({ code: text(x.contact_code_expected), customer, name: text(x.contact_name), phone: text(x.phone) || null,
      email: EMAIL.test(text(x.email)) ? text(x.email) : null });
  }
  return insertContacts(prisma, rows, 'From client contact list');
}

/**
 * Sales-call emails with no contact yet (rows: { email, name, customer } with email lower-cased, customer the live
 * customer id or null): one new contact per email whose rows agree on one typed name and one customer, keyed like the
 * links loader keys contacts. The rest are counted, not guessed.
 */
function contactsFromActivityEmails(rows, codeOf) {
  const byEmail = new Map();
  for (const r of rows) byEmail.set(r.email, [...(byEmail.get(r.email) || []), r]);
  const create = [];
  let noNameOrCustomer = 0;
  let ambiguous = 0;
  for (const [email, list] of byEmail) {
    const names = new Map(list.map((r) => splitContact(r.name).name).filter(Boolean).map((n) => [nameKey(n), n]));
    const custs = new Set(list.map((r) => r.customer).filter(Boolean));
    if (!names.size || !custs.size) noNameOrCustomer += 1;
    else if (names.size > 1 || custs.size > 1) ambiguous += 1;
    else {
      const [customer] = custs;
      const [[key, name]] = names;
      create.push({ code: `CON-H-${slug(`${codeOf.get(customer)}|${key}`)}`, customer, name, phone: null, email });
    }
  }
  return { create, noNameOrCustomer, ambiguous };
}

/**
 * Sales activities → contact by the typed contact email (contact_email_raw): the one live contact with that email.
 * Emails no contact has get one first when contactsFromActivityEmails can tell who and where.
 */
async function activityContacts(prisma, customers, pairs) {
  const live = liveCustomer(customers, pairs);
  const rows = (await prisma.$queryRaw`
    SELECT a.id, a."customerId" AS customer, h.payload->>'customer_netsuite_id' AS ns, h.payload->>'contact_name_raw' AS name,
      lower(trim(h.payload->>'contact_email_raw')) AS email
    FROM "HandoffRecord" h JOIN "SalesActivity" a ON a."activityCode" = h.payload->>'activityCode'
    WHERE h.dataset = 'supp_sales_activity' AND COALESCE(h.payload->>'contact_email_raw', '') LIKE '%@%'`)
    .filter((r) => EMAIL.test(r.email))
    .map((r) => ({ ...r, customer: r.customer || live(text(r.ns)) }));
  const known = new Set((await prisma.$queryRaw`
    SELECT DISTINCT lower(trim(email)) AS email FROM "Contact" WHERE "archivedAt" IS NULL AND email IS NOT NULL`).map((r) => r.email));
  const { create, noNameOrCustomer, ambiguous } = contactsFromActivityEmails(rows.filter((r) => !known.has(r.email)),
    new Map(customers.map((c) => [c.id, c.code])));
  const created = await insertContacts(prisma, create, 'From sales call contact email');
  const linked = await prisma.$executeRaw`
    UPDATE "SalesActivity" a SET "contactId" = m.contact, "updatedAt" = now()
    FROM (SELECT v.id, min(ct.id) AS contact FROM unnest(${rows.map((r) => r.id)}::text[], ${rows.map((r) => r.email)}::text[]) AS v(id, email)
      JOIN "Contact" ct ON ct."archivedAt" IS NULL AND lower(trim(ct.email)) = v.email GROUP BY v.id HAVING count(*) = 1) m
    WHERE a.id = m.id AND a."contactId" IS NULL`;
  const [left] = await prisma.$queryRaw`
    SELECT count(DISTINCT v.email)::int AS n FROM unnest(${rows.map((r) => r.email)}::text[]) AS v(email)
    WHERE NOT EXISTS (SELECT 1 FROM "Contact" ct WHERE ct."archivedAt" IS NULL AND lower(trim(ct.email)) = v.email)`;
  return {
    activityEmails: new Set(rows.map((r) => r.email)).size,
    activityContactsCreated: created,
    activityEmailsNoNameOrCustomer: noNameOrCustomer,
    activityEmailsAmbiguous: ambiguous,
    activityEmailsWithoutContact: left.n,
    activitiesLinkedByEmail: linked,
  };
}

/**
 * "Customer since" no later than the customer's first work order. load-supplement.cjs linkCustomers sets it once per
 * LINK_STEPS, before the merges here move work orders onto the surviving customer.
 */
async function customerSince(prisma) {
  return prisma.$executeRaw`
    UPDATE "Customer" c SET "createdAt" = w.since
    FROM (SELECT "customerId", min("serviceDate")::date AS since FROM "WorkOrder" GROUP BY 1) w
    WHERE c.id = w."customerId" AND w.since < c."createdAt"`;
}

/**
 * Card expenses: the statement form's receipt pictures are restricted media (media-restricted/), which the app never
 * links. The expense says how many the statement has instead of showing no receipt. Only while it has none from the app.
 */
async function expenseReceipts(prisma) {
  return prisma.$executeRaw`
    UPDATE "Expense" e SET "receiptCaptureMethod" = 'CARD STATEMENT FORM HAS ' || h.n || ' RECEIPT IMAGES (RESTRICTED)', "updatedAt" = now()
    FROM (SELECT payload->>'code' AS code, jsonb_array_length(payload->'receipt_storage_keys') AS n FROM "HandoffRecord"
      WHERE dataset = 'supp_expenses' AND jsonb_typeof(payload->'receipt_storage_keys') = 'array') h
    WHERE e.code = h.code AND h.n > 0 AND e."receiptUrl" IS NULL AND e."receiptCaptureMethod" IS NULL`;
}

async function contactEmails(prisma, customers, pairs) {
  const live = liveCustomer(customers, pairs);
  const cand = { customer: [], name: [], email: [] };
  const add = (customer, name, email) => {
    const e = text(email);
    if (customer && text(name) && EMAIL.test(e)) {
      cand.customer.push(customer);
      cand.name.push(text(name));
      cand.email.push(e);
    }
  };
  for (const { payload: x } of await prisma.handoffRecord.findMany({ where: { dataset: 'supp_contact_extras' }, select: { payload: true } })) {
    add(live(text(x.customer_code)), x.contact_name, x.email);
  }
  for (const { payload: x } of await prisma.handoffRecord.findMany({ where: { dataset: 'supp_customer_extras' }, select: { payload: true } })) {
    add(live(text(x.customer_code)), x.primary_contact_name_derived, x.primary_contact_email_derived);
  }
  const activities = await prisma.$queryRaw`
    SELECT a."customerId" AS customer, h.payload->>'customer_netsuite_id' AS ns, h.payload->>'contact_name_raw' AS name,
      h.payload->>'contact_email_raw' AS email
    FROM "HandoffRecord" h LEFT JOIN "SalesActivity" a ON a."activityCode" = h.payload->>'activityCode'
    WHERE h.dataset = 'supp_sales_activity' AND COALESCE(h.payload->>'contact_email_raw', '') LIKE '%@%'`;
  for (const a of activities) add(a.customer || live(text(a.ns)), splitContact(a.name).name, a.email);
  const quotes = await prisma.$queryRaw`
    SELECT q."customerId" AS customer, h.payload->'fields'->>'CONTACT NAME & PHONE NUMBER' AS name,
      h.payload->'fields'->>'EMAIL ADDRESS' AS email
    FROM "HandoffRecord" h JOIN "Quote" q ON q."quoteNumber" = h.payload->>'submission_number'
    WHERE h.dataset = 'supp_customer_quotes' AND COALESCE(h.payload->'fields'->>'EMAIL ADDRESS', '') LIKE '%@%'`;
  for (const q of quotes) add(q.customer, splitContact(q.name).name, q.email);
  if (!cand.email.length) return 0;
  return prisma.$executeRawUnsafe(`
    WITH ${CONTACTS_BY_CUSTOMER(normName)},
    m AS (
      SELECT one.id, min(v.email) AS email FROM unnest($1::text[], $2::text[], $3::text[]) AS v(customer, name, email)
      JOIN one ON one.customer = v.customer AND one.name = ${normName('v.name')}
      GROUP BY one.id HAVING count(DISTINCT lower(v.email)) = 1)
    UPDATE "Contact" ct SET email = m.email, "updatedAt" = now()
    FROM m WHERE ct.id = m.id AND ct.email IS NULL`, cand.customer, cand.name, cand.email);
}

/**
 * Item catalog → NetSuite item directory (Items918, then catalog-only IDs), NetSuite item mapping (every catalog item;
 * its NetSuite internal ID when it has one) and item rate mapping (catalog items with a list price: DHS rate = v8.3
 * list price, NetSuite rate = NetSuite base price). New rows only (ON CONFLICT DO NOTHING), never synced, auto-sync off.
 */
async function itemMappings(prisma) {
  const h = (dataset) => `FROM "HandoffRecord" WHERE dataset = '${dataset}'`;
  // A leading minus is kept: 614 SUBCONTRACTOR DISCOUNT has Base Price -20.
  const num = (sql) => `CASE WHEN ${sql} ~ '^\\s*-?\\$?[0-9,]*\\.?[0-9]+\\s*$' THEN replace(replace(${sql}, '$', ''), ',', '')::numeric END`;
  const cat = `cat AS (
    SELECT DISTINCT ON (payload->>'item_key') payload->>'item_key' AS k, COALESCE(NULLIF(trim(payload->>'item'), ''), payload->>'item_key') AS name,
      NULLIF(trim(payload->>'netsuite_internal_id'), '') AS ns, ${num(`payload->>'list_price_derived'`)} AS lp,
      ${num(`payload->>'base_price'`)} AS bp, payload->>'list_price_year' AS yr
    ${h('supp_item_catalog')} AND COALESCE(payload->>'item_key', '') <> ''
    ORDER BY payload->>'item_key', NULLIF(trim(payload->>'netsuite_internal_id'), '') IS NULL, "recordKey")`;
  const counts = {};
  counts.netsuiteItemsInDirectory = await prisma.$executeRawUnsafe(`
    INSERT INTO "NetSuiteItemDirectory" (id, "netsuiteItemId", name, category, rate, "createdAt", "updatedAt")
    SELECT DISTINCT ON (ns) 'nsitem_' || ns, ns, name, COALESCE(class, 'UNCLASSIFIED'), rate, now(), now() FROM (
      SELECT trim(payload->'fields'->>'Internal ID') AS ns, trim(payload->'fields'->>'Name') AS name,
        NULLIF(trim(payload->'fields'->>'Class'), '') AS class, ${num(`payload->'fields'->>'Base Price'`)} AS rate, 0 AS pri
      ${h('supp_ref_items918')}
      UNION ALL
      SELECT trim(payload->>'netsuite_internal_id'), trim(payload->>'item'), NULL, ${num(`payload->>'base_price'`)}, 1
      ${h('supp_item_catalog')}) x
    WHERE ns ~ '^[0-9]+$' AND COALESCE(name, '') <> '' ORDER BY ns, pri
    ON CONFLICT ("netsuiteItemId") DO NOTHING`);
  // Rows loaded before negatives parsed have no rate: fill them from Items918 (only where still empty).
  counts.netsuiteItemNegativeRatesFilled = await prisma.$executeRawUnsafe(`
    UPDATE "NetSuiteItemDirectory" d SET rate = x.rate, "updatedAt" = now() FROM (
      SELECT DISTINCT ON (trim(payload->'fields'->>'Internal ID')) trim(payload->'fields'->>'Internal ID') AS ns,
        ${num(`payload->'fields'->>'Base Price'`)} AS rate
      ${h('supp_ref_items918')} ORDER BY trim(payload->'fields'->>'Internal ID'), "recordKey") x
    WHERE d."netsuiteItemId" = x.ns AND d.rate IS NULL AND x.rate < 0`);
  counts.netsuiteItemMappingsAdded = await prisma.$executeRawUnsafe(`
    WITH ${cat}
    INSERT INTO "NetSuiteItemMapping" (id, code, name, category, "netsuiteItemId", "autoSync", "updatedAt")
    SELECT gen_random_uuid()::text, 'NSI-H-' || left(md5(cat.k), 12), cat.name, COALESCE(d.category, 'UNCLASSIFIED'), cat.ns, false, now()
    FROM cat LEFT JOIN "NetSuiteItemDirectory" d ON d."netsuiteItemId" = cat.ns
    ON CONFLICT (code) DO NOTHING`);
  counts.itemRateMappingsAdded = await prisma.$executeRawUnsafe(`
    WITH ${cat},
    pl AS (SELECT DISTINCT ON (payload->>'item_key') payload->>'item_key' AS k, ${num(`payload->>'list_price_derived'`)} AS lp,
      payload->>'list_price_year' AS yr ${h('supp_price_list_v83')} ORDER BY payload->>'item_key', "recordKey")
    INSERT INTO "ItemRateMapping" (id, code, name, "dhsRate", "netsuiteItemId", "netsuiteRate", "effectiveDetail", "autoSync", "updatedAt")
    SELECT gen_random_uuid()::text, 'IRM-H-' || left(md5(cat.k), 12), cat.name, COALESCE(pl.lp, cat.lp), cat.ns,
      CASE WHEN cat.ns IS NOT NULL THEN COALESCE(d.rate, cat.bp) END,
      CASE WHEN COALESCE(pl.yr, cat.yr) IS NOT NULL THEN COALESCE(pl.yr, cat.yr) || ' LIST PRICE' END, false, now()
    FROM cat LEFT JOIN pl ON pl.k = cat.k LEFT JOIN "NetSuiteItemDirectory" d ON d."netsuiteItemId" = cat.ns
    WHERE COALESCE(pl.lp, cat.lp) IS NOT NULL
    ON CONFLICT (code) DO NOTHING`);
  return counts;
}

async function run(prisma) {
  const customers = await prisma.customer.findMany({ select: { id: true, code: true, netsuiteId: true, archivedAt: true } });
  const pairs = await mergeTargets(prisma);
  return {
    accountOwnersFromMerged: await accountOwnersFromMerged(prisma, customers, pairs),
    contactEmailsFilled: await contactEmails(prisma, customers, pairs),
    ...(await activityContacts(prisma, customers, pairs)),
    ...(await primaryContacts(prisma, customers, pairs)),
    expenseReceiptsNoted: await expenseReceipts(prisma),
    customerSinceMovedEarlier: await customerSince(prisma),
    ...(await itemMappings(prisma)),
  };
}

/** Before the extras and sales-activity name links, so those reach the new contacts in the same run. */
async function listedContacts(prisma) {
  const customers = await prisma.customer.findMany({ select: { id: true, code: true, netsuiteId: true, archivedAt: true } });
  return createListedContacts(prisma, customers, await mergeTargets(prisma));
}

module.exports = { run, listedContacts, splitContact, contactsFromActivityEmails, itemMappings };
