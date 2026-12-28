/**
 * Billing and NetSuite fields from the client files:
 *  - R3 worked / R4 delta hours: databases loaded before handoff-trim.cjs kept these fields have supp_sales_ticket_derived
 *    rows without worked_hours_derived, worked_hours_basis and delta_hours_derived; they are put back from
 *    data/supplement/sales_ticket_derived.json.gz (other fields are left as they are).
 *  - SalesTicket.workedHours / deltaHours: the sum of R3 / R4 over the ticket's numbers ("n1, n2"), only when every
 *    number has a value (the invoiced total rule). R3 counts only the time entries that carry the ticket's number
 *    (else the WO's entries when the WO has exactly one ticket).
 *  - SalesTicket.netsuiteStatus: PRE_PLATFORM (rule R8) on the tickets of client work orders that have none yet.
 *  - SalesTicket.locationLabel: the client's work_order.location_name, as written, on tickets that have no location
 *    and whose WO has no location row (values with no letter or digit, like "'-" or ".", are left out).
 * Writes only rows whose values differ, so a second run changes 0. Nothing is deleted. `run(prisma)` returns counts.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const FILE = path.join(__dirname, '..', '..', 'data', 'supplement', 'sales_ticket_derived.json.gz');
const FIELDS = ['worked_hours_derived', 'worked_hours_basis', 'delta_hours_derived'];

async function run(prisma) {
  const counts = { derivedRowsRestored: 0, ticketHoursUpdated: 0, ticketsPrePlatform: 0, ticketLocationsFilled: 0 };
  if (fs.existsSync(FILE)) {
    const { rows } = JSON.parse(zlib.gunzipSync(fs.readFileSync(FILE)).toString('utf8'));
    const tickets = [];
    const extras = [];
    for (const row of rows) {
      tickets.push(String(row.sales_ticket));
      extras.push(JSON.stringify(Object.fromEntries(FIELDS.map((k) => [k, row[k] ?? null]))));
    }
    for (let i = 0; i < tickets.length; i += 1000) {
      counts.derivedRowsRestored += await prisma.$executeRaw`
        UPDATE "HandoffRecord" h SET payload = h.payload || v.x::jsonb
        FROM unnest(${tickets.slice(i, i + 1000)}::text[], ${extras.slice(i, i + 1000)}::text[]) AS v(st, x)
        WHERE h.dataset = 'supp_sales_ticket_derived' AND h.payload->>'sales_ticket' = v.st AND NOT (h.payload @> v.x::jsonb)`;
    }
  }
  counts.ticketHoursUpdated = await prisma.$executeRaw`
    WITH t AS (
      SELECT st.id, unnest(string_to_array(st."submissionNumber", ', ')) AS n FROM "SalesTicket" st WHERE st."submissionNumber" IS NOT NULL),
    s AS (
      SELECT t.id,
        CASE WHEN count(h.payload->>'worked_hours_derived') = count(*) THEN round(sum((h.payload->>'worked_hours_derived')::numeric), 1) END AS worked,
        CASE WHEN count(h.payload->>'delta_hours_derived') = count(*) THEN round(sum((h.payload->>'delta_hours_derived')::numeric), 1) END AS delta
      FROM t JOIN "HandoffRecord" h ON h.dataset = 'supp_sales_ticket_derived' AND h.payload->>'sales_ticket' = t.n
      GROUP BY t.id)
    UPDATE "SalesTicket" st SET "workedHours" = s.worked, "deltaHours" = s.delta
    FROM s WHERE st.id = s.id AND (s.worked IS NOT NULL OR s.delta IS NOT NULL)
      AND (st."workedHours" IS DISTINCT FROM s.worked OR st."deltaHours" IS DISTINCT FROM s.delta)`;
  counts.ticketsPrePlatform = await prisma.$executeRaw`
    UPDATE "SalesTicket" st SET "netsuiteStatus" = 'PRE_PLATFORM'
    FROM "WorkOrder" w WHERE w.id = st."workOrderId" AND w."recordKind" IS NOT NULL AND st."netsuiteStatus" IS NULL`;
  counts.ticketLocationsFilled = await prisma.$executeRaw`
    UPDATE "SalesTicket" st SET "locationLabel" = trim(h.payload->>'location_name')
    FROM "WorkOrder" w, "HandoffRecord" h
    WHERE w.id = st."workOrderId" AND w."locationId" IS NULL AND st."locationLabel" IS NULL
      AND h.dataset = 'work_order' AND h.payload->>'wo_number' = w.code AND h.payload->>'location_name' ~ '[A-Za-z0-9]'`;
  return counts;
}

module.exports = { run };
