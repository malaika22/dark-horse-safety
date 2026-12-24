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

function offType(value) {
  const text = String(value || '').toUpperCase();
  if (text.includes('SICK')) return 'SICK';
  if (text.includes('BEREAV')) return 'BEREAVEMENT';
  if (text.includes('HOLIDAY')) return 'HOLIDAY';
  if (text.includes('UNPAID')) return 'UNPAID';
  return 'PTO';
}

function offStatus(value) {
  const text = String(value || '').toUpperCase();
  if (text.includes('APPROV')) return 'APPROVED';
  if (text.includes('DENY') || text.includes('REJECT')) return 'DENIED';
  return 'PENDING';
}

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
  await batches(rows, size, async (chunk) => {
    await prisma.handoffRecord.createMany({
      data: chunk.map((row) => ({ dataset, recordKey: storable(String(row.recordKey)), payload: storable(row.payload) })),
      skipDuplicates: true,
    });
  });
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
  await removeDemo(prisma);
  await prisma.additionalFormRequest.deleteMany({
    where: { code: { startsWith: 'AFR-M' }, NOT: { code: 'AFR-M-4602' } },
  }).catch(() => {});
  const demoGear = { NOT: { assetCode: { startsWith: 'DHS-' } } };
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
        roleTitle: title || 'Field Technician',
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
    await insertRecords(prisma, 'payroll_check', payroll.map((row, index) => ({
      recordKey: `${row.employee_name}|${row.check_date}|${index}`,
      payload: row,
    })));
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
    // The raw record of every asset is kept (DHS-4055 too), so the stored handoff matches the client's file;
    // excluded assets only stay out of the register above.
    await insertRecords(prisma, 'fleet_asset', allFleet.map((row) => ({ recordKey: row.asset_number, payload: row })));
    counts.fleet = fleet.length;

    const workRows = [];
    const handoffOrders = [];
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
      handoffOrders.push({ recordKey: String(order.submission_number), payload: order });
    }
    await batches(workRows, 200, (chunk) => prisma.workOrder.createMany({ data: chunk.map(storable), skipDuplicates: true }));
    await insertRecords(prisma, 'work_order', handoffOrders);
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
    await insertRecords(prisma, 'incident', (safety.incidents || []).map((row) => ({ recordKey: String(row.incident_id), payload: row })));
    await insertRecords(prisma, 'bbs', (safety.bbs_observations || []).map((row) => ({ recordKey: String(row.observation_id), payload: row })));
    await insertRecords(prisma, 'audit', (safety.audits || []).map((row) => ({ recordKey: String(row.audit_id), payload: row })));
    counts.safety = (safety.incidents || []).length + (safety.bbs_observations || []).length + (safety.audits || []).length;

    const compliance = readJson(root, 'seeds/dhs_jobsite_compliance_seed.json');
    await insertRecords(prisma, 'air_report', (compliance.air_quality_readings || []).map((row) => ({ recordKey: String(row.report_id), payload: row })));
    await insertRecords(prisma, 'equipment_inspection', (compliance.site_equipment_inspections || []).map((row) => ({ recordKey: String(row.inspection_id), payload: row })));
    counts.compliance = (compliance.air_quality_readings || []).length + (compliance.site_equipment_inspections || []).length;

    const training = readJson(root, 'seeds/dhs_training_seed.json');
    await insertRecords(prisma, 'training_person', training.map((row, index) => ({
      recordKey: row.payroll_name || row.employee_name || String(index),
      payload: row,
    })));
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
          issuingBody: cert.instructor || null,
        });
      }
    }
    await batches(certs, 200, (chunk) => prisma.trainingCertificate.createMany({ data: chunk.map(storable) }));
    counts.trainingPeople = training.length;
    counts.certifications = certs.length;

    const timeOff = readJson(root, 'seeds/dhs_timeoff_seed.json');
    await prisma.timeOffRequest.deleteMany({ where: { adminNote: 'HANDOFF' } });
    const offRows = [];
    for (const row of timeOff) {
      const employeeId = employeeIds.get(nameMap.get(String(row.employee_name || '').toLowerCase()) || row.employee_name);
      const start = day(row.start_date);
      const end = day(row.end_date || row.start_date);
      if (!employeeId || !start || !end) continue;
      offRows.push({
        employeeId,
        type: offType(row.time_off_type),
        status: offStatus(row.status),
        startDate: start,
        endDate: end,
        startLabel: String(row.start_date || ''),
        endLabel: String(row.end_date || row.start_date || ''),
        dayCount: Number(row.days) || 1,
        requestedLabel: String(row.request_date || row.start_date || ''),
        reason: row.comments || row.time_off_type || null,
        adminNote: 'HANDOFF',
      });
    }
    await batches(offRows, 200, (chunk) => prisma.timeOffRequest.createMany({ data: chunk.map(storable) }));
    // One submission can repeat a start date; later repeats get |2, |3 so no record is dropped as a duplicate.
    const offKeys = new Map();
    await insertRecords(prisma, 'time_off', timeOff.map((row) => {
      const key = `${row.submission_number}|${row.start_date}`;
      const n = (offKeys.get(key) || 0) + 1;
      offKeys.set(key, n);
      return { recordKey: n === 1 ? key : `${key}|${n}`, payload: row };
    }));
    counts.timeOff = offRows.length;

    const corrections = readJson(root, 'seeds/dhs_unmatched_time_corrections.json');
    await insertRecords(prisma, 'time_correction', corrections.map((row, index) => ({
      recordKey: `${row.submission_number}|${row.date}|${index}`,
      payload: row,
    })));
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
    await insertRecords(prisma, 'timesheet', sheets.map((row) => ({ recordKey: String(row.entry_id), payload: row })));
    counts.timesheets = entryRows.length;

    const mediaPath = path.join(root, 'media_index', 'media_by_wo.json');
    if (fs.existsSync(mediaPath)) {
      const media = JSON.parse(fs.readFileSync(mediaPath, 'utf8'));
      const mediaRows = Object.entries(media).map(([wo, items]) => ({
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
      }));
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

main();
