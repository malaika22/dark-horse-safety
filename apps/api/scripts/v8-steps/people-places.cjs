/**
 * Handoff v8 people/places fix. Idempotent, deletes nothing. `run(prisma)` returns counts.
 *  - unassignedCustomerToReview: load-handoff.cjs makes an "Unassigned customer" (code UNASSIGNED) as a placeholder
 *    for jobs with no customer. It is not a client customer, so it moves from ACTIVE to NEEDS_REVIEW and stops
 *    counting as an active customer. Its location stays linked.
 *  - sitesSplit / workOrdersMovedToOwnSite: load-handoff.cjs keyed sites by name only, so a client site whose name
 *    another customer's site already had got no location of its own, and its work orders sat on the other
 *    customer's site. Each such site (the client's locations seed, HandoffRecord dataset "location") gets its own
 *    location under its customer (followed through the customer merges), and that customer's work orders at the
 *    other site move to it. Sites whose customer was merged into the site's owner stay as they are.
 */
const crypto = require('crypto');

const slug = (value) => crypto.createHash('sha1').update(String(value).toLowerCase()).digest('hex').slice(0, 12);
const text = (v) => (v === null || v === undefined ? '' : String(v).trim());

/** The site key load-handoff.cjs used (locKey): the compact name, plus the customer for rig names. */
function siteKey(name, customer) {
  const compact = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (!compact) return '';
  if (/^rig\d+$/.test(compact)) return `${compact}|${String(customer || '').toLowerCase()}`;
  return compact;
}

/** The code of a site split off another customer's site: its key plus its own customer (locations.service.ts siteCodes). */
const splitCode = (key, customerName) => `LOC-${slug(`${key}|${text(customerName).toLowerCase()}`)}`;

/** Seed rows (in seed order) whose key an earlier row of another customer already took: { row, key }. */
function foldedRows(rows) {
  const first = new Map();
  const out = [];
  for (const row of rows) {
    const key = siteKey(row.location_name, row.customer_name);
    if (!key || row.location_kind === 'trainee_name_not_site') continue;
    const owner = first.get(key);
    if (!owner) first.set(key, row);
    else if (text(owner.customer_name).toLowerCase() !== text(row.customer_name).toLowerCase()) out.push({ row, key });
  }
  return out;
}

/** customer id -> the live customer it was merged into (aliases, merged_into_v83, the duplicate-customer log). */
async function mergeResolver(prisma) {
  const fs = require('fs');
  const path = require('path');
  const pairs = new Map();
  const aliases = path.join(__dirname, '..', '..', 'data', 'handoff', 'seeds', 'dhs_customer_name_aliases.json');
  if (fs.existsSync(aliases)) {
    for (const a of JSON.parse(fs.readFileSync(aliases, 'utf8')).applied || []) {
      if (text(a.raw_name) && text(a.customer_id)) pairs.set(`NM-${slug(text(a.raw_name))}`, text(a.customer_id));
    }
  }
  for (const { src, dst } of await prisma.$queryRaw`
    SELECT payload->>'customer_code' AS src, payload->>'merged_into_v83' AS dst FROM "HandoffRecord"
    WHERE dataset = 'supp_customer_extras' AND COALESCE(payload->>'merged_into_v83', '') <> ''`) pairs.set(src, dst);
  const log = (await prisma.handoffLoad.findUnique({ where: { id: 'customer-dupe-merges' } }))?.counts?.merges || [];
  const dupeInto = new Map(log.filter((e) => e.table === 'Customer').map((e) => [e.src, e.dst]));
  const customers = await prisma.customer.findMany({ select: { id: true, code: true, netsuiteId: true, archivedAt: true } });
  const byCode = new Map(customers.map((c) => [c.code, c]));
  const byNetsuite = new Map(customers.filter((c) => c.netsuiteId).map((c) => [c.netsuiteId, c]));
  const byId = new Map(customers.map((c) => [c.id, c]));
  return (code) => {
    let c = byCode.get(code);
    for (let hop = 0; c && c.archivedAt && hop < 5; hop += 1) {
      const ref = pairs.get(c.code);
      c = ref ? byCode.get(ref) || byNetsuite.get(ref) : byId.get(dupeInto.get(c.id));
    }
    return c && !c.archivedAt ? c : null;
  };
}

async function splitFoldedSites(prisma) {
  const counts = { sitesSplit: 0, workOrdersMovedToOwnSite: 0, foldedSitesSameCustomer: 0, foldedSitesUnresolved: 0 };
  const records = await prisma.handoffRecord.findMany({ where: { dataset: 'location' }, select: { recordKey: true, payload: true } });
  if (!records.length) return counts;
  const rows = records.sort((a, b) => Number(a.recordKey) - Number(b.recordKey)).map((r) => r.payload);
  const resolve = await mergeResolver(prisma);
  const done = new Set();
  for (const { row, key } of foldedRows(rows)) {
    const owner = await prisma.location.findUnique({ where: { code: `LOC-${slug(key)}` }, select: { id: true, customerId: true } });
    const customer = resolve(text(row.customer_name) ? `NM-${slug(row.customer_name)}` : 'UNASSIGNED');
    if (!owner || !customer) { counts.foldedSitesUnresolved += 1; continue; }
    if (customer.id === owner.customerId) { counts.foldedSitesSameCustomer += 1; continue; }
    if (done.has(`${key}|${customer.id}`)) continue;
    done.add(`${key}|${customer.id}`);
    const code = splitCode(key, row.customer_name);
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const made = await prisma.location.createMany({
      data: [{
        code, name: text(row.location_name), customerId: customer.id, status: 'ACTIVE',
        latitude: num(row.latitude), longitude: num(row.longitude),
        county: text(row.county_derived) || null, state: text(row.state_derived) || null, city: text(row.city_derived) || null,
      }],
      skipDuplicates: true,
    });
    counts.sitesSplit += made.count;
    const site = await prisma.location.findUnique({ where: { code }, select: { id: true } });
    const moved = await prisma.workOrder.updateMany({
      where: { locationId: owner.id, customerId: customer.id },
      data: { locationId: site.id },
    });
    counts.workOrdersMovedToOwnSite += moved.count;
  }
  return counts;
}

async function run(prisma) {
  const unassignedCustomerToReview = await prisma.$executeRaw`
    UPDATE "Customer" SET status = 'NEEDS_REVIEW', "updatedAt" = now()
    WHERE code = 'UNASSIGNED' AND status = 'ACTIVE' AND "archivedAt" IS NULL`;
  return { unassignedCustomerToReview, ...(await splitFoldedSites(prisma)) };
}

module.exports = { run, siteKey, foldedRows, splitCode };
