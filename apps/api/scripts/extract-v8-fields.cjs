/**
 * One-off: writes data/handoff/v8_fields.json.gz, the few seed fields load-handoff-v8.cjs needs, so the startup loader
 * does not parse the 47 MB dhs_seed.json and 8 MB locations seed on the 512 MB instance. Rerun when the seeds change.
 *
 *   node scripts/extract-v8-fields.cjs
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const DIR = path.join(__dirname, '..', 'data', 'handoff');
const readSeed = (name) => JSON.parse(fs.readFileSync(path.join(DIR, 'seeds', name), 'utf8'));
const slug = (value) => crypto.createHash('sha1').update(String(value).toLowerCase()).digest('hex').slice(0, 12);
const text = (v) => (v === null || v === undefined ? '' : String(v).trim());

// The same keys load-handoff.cjs used to create locations and work orders.
function locKey(name, customer) {
  const compact = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (!compact) return '';
  if (/^rig\d+$/.test(compact)) return `${compact}|${String(customer || '').toLowerCase()}`;
  return compact;
}
function woCodeOf(order, seen) {
  let code = text(order.wo_number) || `SUB-${String(order.submission_number).replace(/\s+/g, '-')}`;
  if (seen.has(code)) code = `${code}-${slug(order.submission_number)}`;
  seen.add(code);
  return code;
}

const seen = new Set();
const workOrders = readSeed('dhs_seed.json').map((o) => ({
  code: woCodeOf(o, seen),
  jobType: text(o.job_type) || null,
  recordKind: text(o.record_kind) || null,
  isTest: o.is_test === true,
  submission: text(o.submission_number),
  title: text(o.job_type) || text(o.wo_type) || null,
}));
// One row per seed row, in seed order: site_emergency_contacts.location_position points into it (one-based).
const locations = readSeed('dhs_locations_seed.json').map((s) => {
  const key = locKey(s.location_name, s.customer_name);
  return {
    code: key ? `LOC-${slug(key)}` : null,
    key: s.location_key_v81,
    latitude: s.latitude ?? null,
    longitude: s.longitude ?? null,
    county: text(s.county_derived) || null,
    state: text(s.state_derived) || null,
    city: text(s.city_derived) || null,
    kind: s.location_kind || null,
    emergency: s.emergency_contacts || null,
  };
});
const out = path.join(DIR, 'v8_fields.json.gz');
fs.writeFileSync(out, zlib.gzipSync(JSON.stringify({ workOrders, locations })));
console.log(`Wrote ${out}: ${workOrders.length} work orders, ${locations.length} locations`);
