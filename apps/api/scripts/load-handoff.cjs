/**
 * Load the DHS v7.11 client handoff into Postgres.
 * The mobile tester account (EMP-4602 / WO-46005950–53) is kept so the app screens have data.
 * Reads seeds from DHS_HANDOFF_DIR, apps/api/data/handoff, or the Downloads package.
 * Safe to run again: a finished load is skipped, and inserts use the natural keys.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { PrismaClient } = require('@prisma/client');
const { DROP_DATASETS, trimPayload } = require('./handoff-trim.cjs');

const VERSION = 'v7.11';
const DEMO_WORK_ORDERS = ['WO-46005950', 'WO-46005951', 'WO-46005952', 'WO-46005953'];

function handoffDir() {
  const candidates = [
    process.env.DHS_HANDOFF_DIR,
    path.join(__dirname, '..', 'data', 'handoff'),
    'C:\\Users\\laiba.nadeem\\Downloads\\handoff_1761',
    'C:\\Users\\laiba.nadeem\\Downloads\\handoff',
  ].filter(Boolean);
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'seeds', 'dhs_seed.json')));
}

function readJson(dir, name) {
  return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
}

function slug(value) {
  return crypto.createHash('sha1').update(String(value).toLowerCase()).digest('hex').slice(0, 12);
}

function day(value) {
  if (!value) return null;
  // A bare date-time like 2023-08-31T00:00:00 parses as local time, so take the date part as written.
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (ymd) return new Date(Date.UTC(+ymd[1], +ymd[2] - 1, +ymd[3]));
  // "8/31/2023" too would parse in the machine's own zone.
  const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(String(value));
  if (mdy) return new Date(Date.UTC(+mdy[3], +mdy[1] - 1, +mdy[2]));
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()));
}

function locKey(name, customer) {
  const compact = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (!compact) return '';
  if (/^rig\d+$/.test(compact)) return `${compact}|${String(customer || '').toLowerCase()}`;
  return compact;
}

function splitName(payrollName) {
  const parts = String(payrollName).split(',');
  if (parts.length >= 2) {
    return { lastName: parts[0].trim() || 'Employee', firstName: parts.slice(1).join(',').trim() || 'Field' };
  }
  const bits = String(payrollName).trim().split(/\s+/);
  return { firstName: bits[0] || 'Field', lastName: bits.slice(1).join(' ') || 'Employee' };
}

// Type, status ("NO_APPROVAL_FIELD" is not an approval), end date from the return date, and the form's own fields.
const { formFields: timeOffForm } = require('./v8-steps/time-off.cjs');

function timeCategory(value) {
  const text = String(value || '').toUpperCase();
  if (text.includes('OVER') || text.includes('OT')) return 'OVERTIME';
  if (text.includes('NON')) return 'NON_BILLABLE';
  if (text.includes('TRAIN')) return 'ON_JOB_TRAINING';
  return 'REGULAR';
}

async function batches(rows, size, write) {
  for (let i = 0; i < rows.length; i += size) {
    await write(rows.slice(i, i + size));
  }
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
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = storable(item);
    return out;
  }
  return value;
}

async function insertRecords(prisma, dataset, rows, size = 20) {
  if (DROP_DATASETS.has(dataset)) return;
  await batches(rows, size, async (chunk) => {
    await prisma.handoffRecord.createMany({
      data: chunk.map((row) => ({ dataset, recordKey: storable(String(row.recordKey)), payload: storable(trimPayload(dataset, row.payload)) })),
      skipDuplicates: true,
    });
  });
}

/** Each raw dataset's HandoffRecord rows, from its seed file. compact-handoff-records.cjs rebuilds the table with these. */
const RAW = {
  payroll_check: {
    file: 'seeds/dhs_employee_payroll_seed.json',
    rows: (payroll) => payroll.map((row, index) => ({ recordKey: `${row.employee_name}|${row.check_date}|${index}`, payload: row })),
  },
  // The raw record of every asset is kept (DHS-4055 too), so the stored handoff matches the client's file;
  // excluded assets only stay out of the register.
  fleet_asset: { file: 'seeds/dhs_fleet_seed.json', rows: (fleet) => fleet.map((row) => ({ recordKey: row.asset_number, payload: row })) },
  work_order: { file: 'seeds/dhs_seed.json', rows: (orders) => orders.map((order) => ({ recordKey: String(order.submission_number), payload: order })) },
  incident: { file: 'seeds/dhs_safety_seed.json', rows: (safety) => (safety.incidents || []).map((row) => ({ recordKey: String(row.incident_id), payload: row })) },
  bbs: { file: 'seeds/dhs_safety_seed.json', rows: (safety) => (safety.bbs_observations || []).map((row) => ({ recordKey: String(row.observation_id), payload: row })) },
  audit: { file: 'seeds/dhs_safety_seed.json', rows: (safety) => (safety.audits || []).map((row) => ({ recordKey: String(row.audit_id), payload: row })) },
  air_report: {
    file: 'seeds/dhs_jobsite_compliance_seed.json',
    rows: (compliance) => (compliance.air_quality_readings || []).map((row) => ({ recordKey: String(row.report_id), payload: row })),
  },
  equipment_inspection: {
    file: 'seeds/dhs_jobsite_compliance_seed.json',
    rows: (compliance) => (compliance.site_equipment_inspections || []).map((row) => ({ recordKey: String(row.inspection_id), payload: row })),
  },
  training_person: {
    file: 'seeds/dhs_training_seed.json',
    rows: (training) => training.map((row, index) => ({ recordKey: row.payroll_name || row.employee_name || String(index), payload: row })),
  },
  time_off: {
    file: 'seeds/dhs_timeoff_seed.json',
    // One submission can repeat a start date; later repeats get |2, |3 so no record is dropped as a duplicate.
    rows: (timeOff) => {
      const offKeys = new Map();
      return timeOff.map((row) => {
        const key = `${row.submission_number}|${row.start_date}`;
        const n = (offKeys.get(key) || 0) + 1;
        offKeys.set(key, n);
        return { recordKey: n === 1 ? key : `${key}|${n}`, payload: row };
      });
    },
  },
  time_correction: {
    file: 'seeds/dhs_unmatched_time_corrections.json',
    rows: (corrections) => corrections.map((row, index) => ({ recordKey: `${row.submission_number}|${row.date}|${index}`, payload: row })),
  },
  timesheet: { file: 'seeds/dhs_timesheet_entries_seed.json', rows: (sheets) => sheets.map((row) => ({ recordKey: String(row.entry_id), payload: row })) },
  // Keyed by seed position (one-based), as supp_site_emergency_contacts.location_position.
  location: { file: 'seeds/dhs_locations_seed.json', rows: (sites) => sites.map((row, index) => ({ recordKey: String(index + 1), payload: row })) },
  media_wo: {
    file: 'media_index/media_by_wo.json',
    rows: (media) => Object.entries(media).map(([wo, items]) => ({
      recordKey: wo,
      payload: (items || [])
        .filter((item) => item.storage_key && !String(item.storage_key).startsWith('media-restricted/'))
        .map((item) => ({
          link_id: item.link_id,
          storage_key: item.storage_key,
          kind: item.kind,
          form_name: item.form_name,
          column_name: item.column_name,
          tie_method: item.tie_method,
        })),
    })),
  },
};

// Raw datasets handoff-trim.cjs once left out and keeps again. The full load above is not run again for them (it rebuilds
// sales tickets and time entries), so they are added once to a database that already has this handoff version.
const RESTORED = ['time_correction', 'location'];
async function restoreRaw(prisma, root) {
  const marker = RESTORED.join(',');
  const done = await prisma.handoffLoad.findUnique({ where: { id: 'handoff-restored' } });
  if (done?.version === marker) return;
  const counts = {};
  for (const dataset of RESTORED) {
    const before = await prisma.handoffRecord.count({ where: { dataset } });
    await insertRecords(prisma, dataset, RAW[dataset].rows(readJson(root, RAW[dataset].file)));
    counts[dataset] = (await prisma.handoffRecord.count({ where: { dataset } })) - before;
  }
  await prisma.handoffLoad.upsert({
    where: { id: 'handoff-restored' },
    update: { version: marker, loadedAt: new Date(), counts },
    create: { id: 'handoff-restored', version: marker, counts },
  });
  console.log('Restored handoff datasets', counts);
}

async function removeDemo(prisma) {
  // EMP-4602, WO-46005950–53, SF-MOBILE, and MOBILE pay cycles stay.
  // Those rows are the mobile tester account the app uses to open every screen.
  await prisma.timeEntry.deleteMany({ where: { employee: { code: 'EMP-1042' } } }).catch(() => {});
  await prisma.timeOffRequest.deleteMany({ where: { employee: { code: 'EMP-1042' } } }).catch(() => {});
  await prisma.hrGpsFlag.deleteMany({ where: { employee: { code: 'EMP-1042' } } }).catch(() => {});
  await prisma.dispatchAssignment.deleteMany({ where: { employee: { code: 'EMP-1042' } } }).catch(() => {});
  await prisma.employee.updateMany({ where: { supervisor: { code: 'EMP-1042' } }, data: { supervisorId: null } }).catch(() => {});
  await prisma.employee.deleteMany({ where: { code: 'EMP-1042' } }).catch(() => {});
}

function keptAsset(row) {
  return Boolean(row.asset_number) && row.asset_number !== 'DHS-4055';
}

function doubtfulPayrollNames(root) {
  const file = path.join(root, 'seeds', 'dhs_payroll_name_aliases.json');
  if (!fs.existsSync(file)) return new Set();
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  return new Set(rows.filter((row) => row.confidence === 'medium').map((row) => String(row.ticket_name || '').toLowerCase()));
}

async function removeExcluded(prisma) {
  // Demo-seed cleanup for a fresh database only. Once any handoff has loaded, people use the app,
  // and the patterns below (WO-*, CUST-*, EMP-*) are also the codes the app gives new records.
  if (await prisma.handoffLoad.findUnique({ where: { id: 'handoff' } }).catch(() => null)) {
    console.log('Handoff loaded before: leaving app records alone (no demo cleanup)');
    return;
  }
  await removeDemo(prisma);
  // Only prisma/seed.ts's own demo request; real mobile requests are AFR-M-<time>.
  await prisma.additionalFormRequest.deleteMany({ where: { code: 'AFR-M-1042' } }).catch(() => {});
  // seed.ts's demo gear is GAS-1042 only; app-made and client records keep any asset code.
  const demoGear = { assetCode: 'GAS-1042' };
  const demoGearExceptTester = {
    AND: [
      demoGear,
      { NOT: { code: { in: ['CAL-M-4602', 'INS-M-4602', 'REP-M-4602'] } } },
    ],
  };
  await prisma.fleetCorrectiveAction.deleteMany({ where: { inspection: demoGear } }).catch(() => {});
  await prisma.fleetCalibration.deleteMany({ where: demoGearExceptTester }).catch(() => {});
  await prisma.fleetInspection.deleteMany({ where: demoGearExceptTester }).catch(() => {});
  await prisma.fleetRepairRequest.deleteMany({ where: demoGearExceptTester }).catch(() => {});
  await prisma.unaccountedAsset.deleteMany({ where: demoGear }).catch(() => {});
  await prisma.fleetLocation.deleteMany({ where: { name: { in: ['MAIN YARD', 'REPAIR BAY'] } } }).catch(() => {});
  await prisma.fleetTruckProfile.deleteMany({ where: { name: { in: ['TRK-42', 'TRUCK 101', 'TRUCK 204', 'TRUCK 318', 'TRUCK 422', 'MAIN YARD', 'REPAIR BAY'] } } }).catch(() => {});
  await prisma.hrGpsFlag.deleteMany({
    where: {
      explanation: {
        in: [
          'Parked at lease road entrance; gate locked on arrival.',
          'Job pin outdated after pad move overnight.',
          'No GPS fix inside metal building; manual clock-in.',
          'Traffic delay on Hwy 191; arrived 22 min late.',
          'Clocked in at wrong well pad (adjacent lease).',
          'Staging area outside 500 ft geofence while waiting HSE.',
        ],
      },
    },
  }).catch(() => {});
  await prisma.customerOwnedEquipment.deleteMany({ where: { serial: { startsWith: 'COE-' } } }).catch(() => {});
  await prisma.fleetAssetProfile.deleteMany({ where: { assetCode: 'DHS-4055' } }).catch(() => {});
  const leftoverDemoWorkOrder = {
    OR: [{ code: { startsWith: 'WO-' } }, { customer: { code: { startsWith: 'CUST-' } } }],
    NOT: { code: { in: DEMO_WORK_ORDERS } },
  };
  await prisma.dispatchAssignment.deleteMany({ where: { workOrder: leftoverDemoWorkOrder } }).catch(() => {});
  await prisma.salesTicket.deleteMany({ where: { workOrder: leftoverDemoWorkOrder } }).catch(() => {});
  await prisma.closeoutReview.deleteMany({ where: { workOrder: leftoverDemoWorkOrder } }).catch(() => {});
  await prisma.workOrder.deleteMany({ where: leftoverDemoWorkOrder }).catch(() => {});
  await prisma.customer.deleteMany({ where: { code: { startsWith: 'CUST-' }, NOT: { code: 'CUST-M-4602' } } }).catch(() => {});

  const demoEmployees = await prisma.employee.findMany({
    where: {
      NOT: { OR: [{ code: { startsWith: 'PAY-' } }, { code: { in: ['EMP-4602', 'EMP-1001'] } }] },
      OR: [
        { code: 'EMP-1042' },
        { AND: [{ lastName: 'Rivera' }, { code: { startsWith: 'EMP-' } }] },
        { assignedTruck: { in: ['TRK-14', 'TRUCK 12', 'TRUCK 15'] } },
      ],
    },
    select: { id: true, userId: true },
  });
  const ids = demoEmployees.map((row) => row.id);
  const userIds = demoEmployees.map((row) => row.userId).filter(Boolean);
  if (ids.length) {
    await prisma.employee.updateMany({ where: { supervisorId: { in: ids } }, data: { supervisorId: null } }).catch(() => {});
    await prisma.salesTicket.deleteMany({ where: { employeeId: { in: ids } } }).catch(() => {});
    await prisma.dispatchAssignment.deleteMany({ where: { employeeId: { in: ids } } }).catch(() => {});
    await prisma.employee.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
  }
  if (userIds.length) {
    await prisma.mobileNotification.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
    await prisma.mobileProfile.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
    await prisma.homeLocationChangeRequest.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
  }
}

async function main() {
  if (process.env.LOAD_HANDOFF === 'false') {
    console.log('LOAD_HANDOFF=false, skipping client handoff');
    return;
  }
  const root = handoffDir();
  if (!root) {
    console.error('Handoff folder not found. Set DHS_HANDOFF_DIR.');
    return;
  }
  const prisma = new PrismaClient();
  const counts = {};
  try {
    await checkEncoding(prisma);
    await restoreRaw(prisma, root);
    const done = await prisma.handoffLoad.findUnique({ where: { id: 'handoff' } });
    if (done?.version === VERSION) {
      console.log(`Handoff ${VERSION} already loaded`);
      return;
    }
    if (process.env.HANDOFF_FILL_GAPS === '1') {
      console.log('Filling missing handoff rows and leaving the rows already loaded');
    } else {
      // Clears the demo seed before the first load only. It matches by code pattern
      // (CUST-*, WO-*, AFR-M*), which is also what the app gives new records, so it
      // must never run once real users are working: this script runs on every API start.
      await removeExcluded(prisma);
    }
    console.log(`Loading DHS handoff ${VERSION} from ${root}`);
    console.log('Leaving out photo files, CSV copies, docs, the checksum file, the ledger, DHS-4055, and unconfirmed aliases');

    console.log('Employees and payroll checks');
    const payroll = readJson(root, 'seeds/dhs_employee_payroll_seed.json');
    const people = new Map();
    for (const row of payroll) {
      if (!people.has(row.employee_name)) people.set(row.employee_name, row.job_title || null);
      else if (!people.get(row.employee_name) && row.job_title) people.set(row.employee_name, row.job_title);
    }
    const employeeRows = [...people.entries()].map(([name, title], index) => {
      const { firstName, lastName } = splitName(name);
      return {
        code: `PAY-${String(index + 1).padStart(4, '0')}`,
        firstName,
        lastName,
        displayName: name,
        // No job title in the payroll file: left empty (shown as "—"), never a made-up role.
        roleTitle: title || '',
        jobTitle: title,
        status: 'ACTIVE',
        mobileAppAccess: true,
      };
    });
    await prisma.employee.createMany({ data: employeeRows.map(storable), skipDuplicates: true });
    const employeeIds = new Map();
    for (const row of await prisma.employee.findMany({ where: { code: { startsWith: 'PAY-' } }, select: { id: true, displayName: true } })) {
      if (row.displayName) employeeIds.set(row.displayName, row.id);
    }
    await insertRecords(prisma, 'payroll_check', RAW.payroll_check.rows(payroll));
    counts.employees = employeeRows.length;
    counts.payrollChecks = payroll.length;

    console.log('Customers, locations, fleet, and work orders');
    let orders = readJson(root, 'seeds/dhs_seed.json');
    const customers = new Map();
    customers.set('UNASSIGNED', { code: 'UNASSIGNED', name: 'Unassigned customer', status: 'ACTIVE' });
    for (const order of orders) {
      const named = (order.customer_name || '').trim();
      const code = order.customer_id ? String(order.customer_id) : named ? `NM-${slug(named)}` : 'UNASSIGNED';
      if (!customers.has(code)) {
        customers.set(code, {
          code,
          name: named || 'Unassigned customer',
          status: 'ACTIVE',
          phone: order.customer_phone || null,
          email: order.customer_email || null,
          billingAddress: [order.customer_city, order.customer_state].filter(Boolean).join(', ') || null,
        });
      }
    }
    await prisma.customer.createMany({ data: [...customers.values()].map(storable), skipDuplicates: true });
    const customerIds = new Map();
    for (const row of await prisma.customer.findMany({ select: { id: true, code: true } })) customerIds.set(row.code, row.id);
    counts.customers = customers.size;

    const locations = readJson(root, 'seeds/dhs_locations_seed.json');
    const locationRows = [];
    const locationCodes = new Map();
    for (const row of locations) {
      const key = locKey(row.location_name, row.customer_name);
      if (!key || locationCodes.has(key)) continue;
      const customerCode = row.customer_name ? `NM-${slug(row.customer_name)}` : 'UNASSIGNED';
      const code = `LOC-${slug(key)}`;
      locationCodes.set(key, code);
      locationRows.push({
        code,
        name: row.location_name,
        customerId: customerIds.get(customerCode) || customerIds.get('UNASSIGNED'),
        latitude: row.latitude,
        longitude: row.longitude,
        status: 'ACTIVE',
      });
    }
    await batches(locationRows, 200, (chunk) => prisma.location.createMany({ data: chunk.map(storable), skipDuplicates: true }));
    const locationIds = new Map();
    for (const row of await prisma.location.findMany({ where: { code: { startsWith: 'LOC-' } }, select: { id: true, code: true } })) {
      locationIds.set(row.code, row.id);
    }
    counts.locations = locationRows.length;

    const allFleet = readJson(root, 'seeds/dhs_fleet_seed.json');
    const fleet = allFleet.filter(keptAsset);
    if (process.env.HANDOFF_FILL_GAPS === '1') {
      await prisma.handoffRecord.deleteMany({ where: { dataset: 'fleet_asset' } });
    }
    await batches(fleet, 50, (chunk) => prisma.fleetAssetProfile.createMany({
      data: chunk.map((row) => ({ assetCode: storable(row.asset_number), profile: storable(row) })),
      skipDuplicates: true,
    }));
    await insertRecords(prisma, 'fleet_asset', RAW.fleet_asset.rows(allFleet));
    counts.fleet = fleet.length;

    const workRows = [];
    const seenCodes = new Set();
    for (const order of orders) {
      const customerCode = order.customer_id ? String(order.customer_id) : (order.customer_name || '').trim() ? `NM-${slug(order.customer_name.trim())}` : 'UNASSIGNED';
      let code = (order.wo_number || '').trim() || `SUB-${String(order.submission_number).replace(/\s+/g, '-')}`;
      if (seenCodes.has(code)) code = `${code}-${slug(order.submission_number)}`;
      seenCodes.add(code);
      const place = locKey(order.location_name, order.customer_name);
      workRows.push({
        code,
        title: order.job_type || order.wo_type || null,
        jobType: order.job_type || null,
        recordKind: order.record_kind || null,
        isTest: order.is_test === true,
        category: order.wo_type || null,
        status: 'COMPLETE',
        serviceDate: day(order.job_date || order.wo_date),
        notes: [order.location_name, order.tech_name, order.submission_number].filter(Boolean).join(' · '),
        amount: order.total_revenue_amount ?? null,
        customerId: customerIds.get(customerCode) || customerIds.get('UNASSIGNED'),
        locationId: place ? locationIds.get(locationCodes.get(place)) || null : null,
      });
    }
    await batches(workRows, 200, (chunk) => prisma.workOrder.createMany({ data: chunk.map(storable), skipDuplicates: true }));
    await insertRecords(prisma, 'work_order', RAW.work_order.rows(orders));
    counts.workOrders = workRows.length;

    const workIds = new Map();
    for (const row of await prisma.workOrder.findMany({ select: { id: true, code: true } })) workIds.set(row.code, row.id);

    const customerByWorkCode = new Map(workRows.map((row) => [row.code, row.customerId]));
    await prisma.salesTicket.deleteMany({ where: { code: { startsWith: 'ST-' }, workOrder: { code: { in: [...seenCodes] } } } });
    await prisma.dispatchAssignment.deleteMany({ where: { workOrder: { code: { in: [...seenCodes] } } } });
    const tickets = [];
    const assignments = [];
    const doubtful = doubtfulPayrollNames(root);
    const nameMap = new Map();
    const names = readJson(root, 'seeds/dhs_person_name_map.json');
    for (const row of names.names || []) {
      if (row.raw_name && row.employee_key) nameMap.set(String(row.raw_name).toLowerCase(), row.employee_key);
    }
    for (const order of orders) {
      const code = (order.wo_number || '').trim() || `SUB-${String(order.submission_number).replace(/\s+/g, '-')}`;
      const workOrderId = workIds.get(code);
      if (!workOrderId) continue;
      if (order.total_revenue_amount) {
        tickets.push({
          code: `ST-${code}`.slice(0, 80),
          workOrderId,
          customerId: customerByWorkCode.get(code) || customerIds.get('UNASSIGNED'),
          serviceItem: order.job_type || 'Field service',
          status: 'APPROVED',
          submittedRate: 0,
          submittedHours: 0,
          submittedValue: order.total_revenue_amount,
          amount: order.total_revenue_amount,
        });
      }
      const techName = String(order.tech_name || '').toLowerCase();
      const techKey = doubtful.has(techName) ? null : nameMap.get(techName);
      const employeeId = techKey ? employeeIds.get(techKey) : null;
      const scheduled = day(order.job_date || order.wo_date);
      if (employeeId && scheduled) {
        assignments.push({
          workOrderId,
          employeeId,
          scheduledDate: scheduled,
          jobType: 'VISIT',
          status: 'ACCEPTED',
          acceptedAt: scheduled,
          notes: order.tech_name || null,
        });
      }
    }
    await batches(tickets, 200, (chunk) => prisma.salesTicket.createMany({ data: chunk.map(storable), skipDuplicates: true }));
    await batches(assignments, 200, (chunk) => prisma.dispatchAssignment.createMany({ data: chunk.map(storable) }));
    counts.salesTickets = tickets.length;
    counts.assignments = assignments.length;
    orders = null;

    console.log('Safety, compliance, training, time, and media');
    const safety = readJson(root, 'seeds/dhs_safety_seed.json');
    for (const dataset of ['incident', 'bbs', 'audit']) await insertRecords(prisma, dataset, RAW[dataset].rows(safety));
    counts.safety = (safety.incidents || []).length + (safety.bbs_observations || []).length + (safety.audits || []).length;

    const compliance = readJson(root, 'seeds/dhs_jobsite_compliance_seed.json');
    for (const dataset of ['air_report', 'equipment_inspection']) await insertRecords(prisma, dataset, RAW[dataset].rows(compliance));
    counts.compliance = (compliance.air_quality_readings || []).length + (compliance.site_equipment_inspections || []).length;

    const training = readJson(root, 'seeds/dhs_training_seed.json');
    await insertRecords(prisma, 'training_person', RAW.training_person.rows(training));
    await prisma.trainingCertificate.deleteMany({ where: { employee: { code: { startsWith: 'PAY-' } } } });
    const certs = [];
    for (const person of training) {
      const employeeId = person.payroll_name ? employeeIds.get(person.payroll_name) : null;
      if (!employeeId) continue;
      for (const cert of person.certifications || []) {
        certs.push({
          employeeId,
          label: cert.cert_name || cert.cert_type || 'Training',
          expiryAt: day(cert.expiration_date),
          verification: cert.date_completed ? 'VERIFIED' : 'PENDING',
          // the roster / form that certifies it; the instructor goes on the training record
          issuingBody: cert.source_form || null,
        });
      }
    }
    await batches(certs, 200, (chunk) => prisma.trainingCertificate.createMany({ data: chunk.map(storable) }));
    counts.trainingPeople = training.length;
    counts.certifications = certs.length;

    const timeOff = readJson(root, 'seeds/dhs_timeoff_seed.json');
    // Requests approved or denied in the app are kept, and their form is not loaded again.
    await prisma.timeOffRequest.deleteMany({ where: { adminNote: 'HANDOFF', decidedAt: null } });
    const decided = new Map();
    for (const r of await prisma.timeOffRequest.findMany({ where: { adminNote: 'HANDOFF' }, select: { employeeId: true, startLabel: true, requestedLabel: true } })) {
      const key = `${r.employeeId}|${r.startLabel}|${r.requestedLabel}`;
      decided.set(key, (decided.get(key) || 0) + 1);
    }
    const offRows = [];
    for (const row of timeOff) {
      const employeeId = employeeIds.get(nameMap.get(String(row.employee_name || '').toLowerCase()) || row.employee_name);
      const start = day(row.start_date);
      if (!employeeId || !start) continue;
      const key = `${employeeId}|${row.start_date || ''}|${row.request_date || row.start_date || ''}`;
      if (decided.get(key)) {
        decided.set(key, decided.get(key) - 1);
        continue;
      }
      offRows.push({
        employeeId,
        ...timeOffForm(row),
        startDate: start,
        startLabel: String(row.start_date || ''),
        dayCount: Number(row.days) || 1,
        requestedLabel: String(row.request_date || row.start_date || ''),
        adminNote: 'HANDOFF',
      });
    }
    await batches(offRows, 200, (chunk) => prisma.timeOffRequest.createMany({ data: chunk.map(storable) }));
    await insertRecords(prisma, 'time_off', RAW.time_off.rows(timeOff));
    counts.timeOff = offRows.length;

    const corrections = readJson(root, 'seeds/dhs_unmatched_time_corrections.json');
    await insertRecords(prisma, 'time_correction', RAW.time_correction.rows(corrections));
    counts.timeCorrections = corrections.length;

    const sheets = readJson(root, 'seeds/dhs_timesheet_entries_seed.json');
    await prisma.timeEntry.deleteMany({ where: { jobSiteLabel: 'HANDOFF' } });
    const entryRows = [];
    for (const row of sheets) {
      const employeeId = row.employee_key ? employeeIds.get(row.employee_key) : null;
      const workDate = day(row.work_date || row.pay_week_start);
      if (!employeeId || !workDate) continue;
      entryRows.push({
        employeeId,
        workDate,
        cycleLabel: row.pay_week_start || 'HANDOFF',
        workOrderCode: row.wo_number || null,
        category: timeCategory(row.time_type),
        clockIn: row.clock_in || null,
        clockOut: row.clock_out || null,
        source: 'IMPORTED',
        hours: Number(row.total_hours) || 0,
        billable: !row.no_wo,
        status: 'APPROVED',
        customerName: null,
        jobSiteLabel: 'HANDOFF',
      });
    }
    await batches(entryRows, 200, (chunk) => prisma.timeEntry.createMany({ data: chunk.map(storable) }));
    await insertRecords(prisma, 'timesheet', RAW.timesheet.rows(sheets));
    counts.timesheets = entryRows.length;

    const mediaPath = path.join(root, RAW.media_wo.file);
    if (fs.existsSync(mediaPath)) {
      const mediaRows = RAW.media_wo.rows(JSON.parse(fs.readFileSync(mediaPath, 'utf8')));
      await insertRecords(prisma, 'media_wo', mediaRows);
      counts.mediaWorkOrders = mediaRows.length;
    }

    await prisma.handoffLoad.upsert({
      where: { id: 'handoff' },
      update: { version: VERSION, loadedAt: new Date(), counts },
      create: { id: 'handoff', version: VERSION, counts },
    });
    console.log(`Handoff ${VERSION} loaded`, counts);
  } catch (error) {
    console.error('Handoff load failed', error);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) main();

module.exports = { RAW, handoffDir, readJson, checkEncoding, insertRecords };
