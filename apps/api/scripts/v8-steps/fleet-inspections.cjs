/**
 * Fleet inspections from the client's forms (dhs_fleet_seed.json inspection_history), for rows loaded before the
 * links loader kept these:
 * - flags.clientResult: the client's own result text (OUT OF SERVICE, REQUIRES REPAIR, FAIR, GOOD ...), shown on the
 *   list and detail pages instead of "No findings recorded".
 * - flags.mileage: the mileage written on the form, when there is one.
 * - parentTruck: the truck the form names at inspection time (on_truck), else the asset's current truck.
 * Rows are found by the loader's code (asset | submission | date); the first form line wins, as in the loader.
 * Changes only rows whose values differ, so a second run changes 0. Nothing is deleted.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SEED = path.join(__dirname, '..', '..', 'data', 'handoff', 'seeds', 'dhs_fleet_seed.json');
const slug = (value) => crypto.createHash('sha1').update(String(value).toLowerCase()).digest('hex').slice(0, 12);
const text = (v) => (v === null || v === undefined ? '' : String(v).trim());

/** What each handoff inspection should hold, by code. */
function wantedFrom(fleet) {
  const wanted = new Map();
  for (const a of fleet) {
    if (!a.asset_number || a.asset_number === 'DHS-4055') continue;
    for (const h of a.inspection_history || []) {
      const code = `INS-H-${slug(`${a.asset_number}|${h.submission_number}|${h.date}`)}`;
      if (wanted.has(code)) continue;
      wanted.set(code, {
        code,
        cr: text(h.result) || null,
        m: Number(h.mileage) > 0 ? Number(h.mileage) : null,
        truck: text(h.on_truck) || text(a.current_truck) || null,
      });
    }
  }
  return [...wanted.values()];
}

async function run(prisma) {
  if (!fs.existsSync(SEED)) return { skipped: 'no fleet seed' };
  const rows = wantedFrom(JSON.parse(fs.readFileSync(SEED, 'utf8')));
  const counts = { inspectionsChecked: rows.length, inspectionsUpdated: 0 };
  for (let i = 0; i < rows.length; i += 2000) {
    counts.inspectionsUpdated += await prisma.$executeRawUnsafe(
      `UPDATE "FleetInspection" f SET
         flags = jsonb_strip_nulls(COALESCE(f.flags, '{}'::jsonb) || jsonb_build_object('clientResult', v.cr, 'mileage', v.m)),
         "parentTruck" = v.truck
       FROM jsonb_to_recordset($1::jsonb) AS v(code text, cr text, m numeric, truck text)
       WHERE f.code = v.code
         AND (f.flags->>'clientResult' IS DISTINCT FROM v.cr
           OR (f.flags->>'mileage')::numeric IS DISTINCT FROM v.m
           OR f."parentTruck" IS DISTINCT FROM v.truck)`,
      JSON.stringify(rows.slice(i, i + 2000)),
    );
  }
  return counts;
}

module.exports = { run, wantedFrom };
