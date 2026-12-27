/**
 * The client's GoCanvas "Customers_RD" picklist (data/supplement/ref_customers_rd.json.gz) gives the NetSuite internal
 * ID of customers that load-supplement.cjs only knows by typed name (NM- codes), because it maps from Customers974.
 * Sets netsuiteId on a live customer with no NetSuite ID when its name equals one picklist name (ignoring case), that name has
 * one ID, no other live customer has that name, and no customer already holds the ID. The same-name pairs are skipped
 * by the uniqueness rule. Idempotent; deletes nothing. `run(prisma)` returns counts.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const FILE = path.join(__dirname, '..', '..', 'data', 'supplement', 'ref_customers_rd.json.gz');

/** name → the one NetSuite ID the picklist gives it; names listed with two IDs are left out. */
function picklistIds(rows) {
  const ids = new Map();
  for (const row of rows) {
    const name = String(row.fields?.['Customer Name'] ?? '').trim().toUpperCase();
    const id = String(row.fields?.['Internal ID'] ?? '').trim();
    if (!name || !/^\d+$/.test(id)) continue;
    if (!ids.has(name)) ids.set(name, new Set());
    ids.get(name).add(id);
  }
  return new Map([...ids].filter(([, set]) => set.size === 1).map(([name, set]) => [name, [...set][0]]));
}

async function run(prisma) {
  if (!fs.existsSync(FILE)) return { netsuiteIdsFromPicklist: 0 };
  const byName = picklistIds(JSON.parse(zlib.gunzipSync(fs.readFileSync(FILE))).rows);
  const names = [...byName.keys()];
  const netsuiteIdsFromPicklist = await prisma.$executeRawUnsafe(`
    WITH v AS (SELECT * FROM unnest($1::text[], $2::text[]) AS v(name, ns)),
    m AS (
      SELECT min(c.id) AS id, v.ns FROM v JOIN "Customer" c ON upper(trim(c.name)) = v.name AND c."archivedAt" IS NULL
      GROUP BY v.name, v.ns HAVING count(*) = 1)
    UPDATE "Customer" c SET "netsuiteId" = m.ns, "updatedAt" = now()
    FROM m WHERE c.id = m.id AND COALESCE(c."netsuiteId", '') = ''
      AND NOT EXISTS (SELECT 1 FROM "Customer" o WHERE o."netsuiteId" = m.ns)
      AND (SELECT count(*) FROM m m2 WHERE m2.ns = m.ns) = 1`,
    names, names.map((n) => byName.get(n)));
  return { netsuiteIdsFromPicklist };
}

module.exports = { run, picklistIds };
