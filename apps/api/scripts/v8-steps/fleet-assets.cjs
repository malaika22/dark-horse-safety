/**
 * Fleet assets: an inspection the client recorded as "OUT OF SERVICE" marks the asset out of service
 * (flags.outOfService), not only a failed inspection. The links loader now sets the flag on a fresh load; this step
 * sets it on rows loaded before. Rows are found by the loader's code (asset | submission | date). Only rows without
 * the flag change, so a second run changes 0. Nothing is deleted.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SEED = path.join(__dirname, '..', '..', 'data', 'handoff', 'seeds', 'dhs_fleet_seed.json');
const slug = (value) => crypto.createHash('sha1').update(String(value).toLowerCase()).digest('hex').slice(0, 12);
const text = (v) => (v === null || v === undefined ? '' : String(v).trim());

/** Codes of the client's OUT OF SERVICE inspections, as load-handoff-links.cjs names them. */
function outOfServiceCodes(fleet) {
  const codes = [];
  for (const a of fleet) {
    if (!a.asset_number || a.asset_number === 'DHS-4055') continue;
    for (const h of a.inspection_history || []) {
      if (text(h.result).toUpperCase().includes('OUT OF SERVICE')) {
        codes.push(`INS-H-${slug(`${a.asset_number}|${h.submission_number}|${h.date}`)}`);
      }
    }
  }
  return codes;
}

async function run(prisma) {
  if (!fs.existsSync(SEED)) return { skipped: 'no dhs_fleet_seed.json' };
  const codes = outOfServiceCodes(JSON.parse(fs.readFileSync(SEED, 'utf8')));
  const inspectionsMarkedOutOfService = codes.length
    ? await prisma.$executeRaw`
        UPDATE "FleetInspection"
        SET flags = COALESCE(flags, '{}'::jsonb) || '{"outOfService": true}'::jsonb
        WHERE code = ANY(${codes}::text[]) AND COALESCE(flags->>'outOfService', '') <> 'true'`
    : 0;
  return { outOfServiceInSeed: codes.length, inspectionsMarkedOutOfService };
}

module.exports = { run, outOfServiceCodes };
