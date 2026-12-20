/**
 * One-time local load of the handoff forms the template screens read.
 * Stores the fields those screens query, not the full work-order or media files.
 * Safe to run again: inserts skip rows that already exist.
 */
const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

process.env.DATABASE_URL =
  process.env.DATABASE_URL ||
  'postgresql://darkhorse:darkhorse@localhost:5433/dark_horse_safety?schema=public';

const root = ['C:\\Users\\laiba.nadeem\\Downloads\\handoff', path.join(__dirname, '..', 'data', 'handoff')].find((dir) =>
  fs.existsSync(path.join(dir, 'seeds', 'dhs_seed.json')),
);

const prisma = new PrismaClient();

function read(name) {
  return JSON.parse(fs.readFileSync(path.join(root, 'seeds', name), 'utf8'));
}

/** A WIN1252 database (some local copies) can't store other characters, so they are dropped there.
 * UTF8 databases (Render) keep the text exactly as in the handoff, minus NUL, which Postgres rejects. */
let latin1Only = false;
async function checkEncoding(prisma) {
  const [row] = await prisma.$queryRaw`SHOW server_encoding`;
  latin1Only = !/UTF8/i.test(String(row.server_encoding));
}
function storable(value) {
  if (typeof value === 'string') return latin1Only ? value.replace(/[^\u0000-\u00FF]/g, '') : value.replace(/\u0000/g, '');
  if (Array.isArray(value)) return value.map(storable);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = storable(item);
    return out;
  }
  return value;
}

async function insert(dataset, rows) {
  const size = 80;
  for (let i = 0; i < rows.length; i += size) {
    const chunk = rows.slice(i, i + size);
    await prisma.handoffRecord.createMany({
      data: chunk.map((row) => ({ dataset, recordKey: storable(String(row.recordKey)), payload: storable(row.payload) })),
      skipDuplicates: true,
    });
  }
  console.log(`${dataset} ${rows.length}`);
}

async function main() {
  await checkEncoding(prisma);
  if (!root) throw new Error('Handoff folder not found');
  console.log(`Reading ${root}`);

  const safety = read('dhs_safety_seed.json');
  await insert(
    'incident',
    (safety.incidents || []).map((row) => ({ recordKey: String(row.incident_id), payload: row })),
  );
  await insert(
    'bbs',
    (safety.bbs_observations || []).map((row) => ({ recordKey: String(row.observation_id), payload: row })),
  );

  const compliance = read('dhs_jobsite_compliance_seed.json');
  await insert(
    'air_report',
    (compliance.air_quality_readings || []).map((row) => ({
      recordKey: String(row.report_id),
      payload: {
        report_id: row.report_id,
        source_form: row.source_form,
        wo_number: row.wo_number,
        date: row.date,
        technician: row.technician,
        monitoring_type: row.monitoring_type,
        company: row.company,
        location: row.location,
      },
    })),
  );
  await insert(
    'equipment_inspection',
    (compliance.site_equipment_inspections || []).map((row) => ({
      recordKey: String(row.inspection_id),
      payload: {
        inspection_id: row.inspection_id,
        source_form: row.source_form,
        wo_number: row.wo_number,
        date: row.date,
        technician: row.technician,
        inspection_category: row.inspection_category,
        customer: row.customer,
        location: row.location,
        approved_by: row.approved_by,
      },
    })),
  );

  const orders = read('dhs_seed.json');
  const work = [];
  for (const order of orders) {
    const sales = Array.isArray(order.sales_ticket_numbers) ? order.sales_ticket_numbers.filter(Boolean) : [];
    const jsa = Array.isArray(order.jsa_forms) ? order.jsa_forms : [];
    const ptw = Array.isArray(order.ptw_forms) ? order.ptw_forms : [];
    if (!sales.length && !jsa.length && !ptw.length) continue;
    work.push({
      recordKey: String(order.submission_number),
      payload: {
        wo_number: order.wo_number,
        submission_number: order.submission_number,
        job_date: order.job_date,
        job_type: order.job_type,
        customer_name: order.customer_name,
        location_name: order.location_name,
        tech_name: order.tech_name,
        approved_by: order.approved_by,
        sales_ticket_numbers: sales,
        jsa_forms: jsa,
        ptw_forms: ptw,
      },
    });
  }
  await insert('work_order', work);

  const fleet = read('dhs_fleet_seed.json');
  const assets = [];
  for (const asset of fleet) {
    const calibration = (asset.calibration_history || []).filter((row) =>
      row.source_form === 'CALIBATION REPORT' || row.source_form === 'DETECTION CALIBATION REPORT',
    );
    const rental = (asset.rental_usage || []).filter((row) => row.source_form === 'RENTAL EQUIPMENT REPORT');
    if (!calibration.length && !rental.length) continue;
    assets.push({
      recordKey: String(asset.asset_number),
      payload: { asset_number: asset.asset_number, calibration_history: calibration, rental_usage: rental },
    });
  }
  await insert('fleet_asset', assets);
  console.log('Form handoff rows are in the database');
}

main()
  .catch((error) => {
    console.error('ERR', error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
