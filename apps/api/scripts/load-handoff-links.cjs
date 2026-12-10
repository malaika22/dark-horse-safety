/**
 * Fill the tables the base handoff loader leaves empty or unlinked.
 *
 * load-handoff.cjs puts customers, locations, work orders, employees and fleet
 * profiles in, and keeps the rest as raw HandoffRecord payloads. The screens read
 * real tables, so this script adds:
 *   - work order line items (WorkOrder.lineItemsSnapshot)
 *   - customer pricing rules (dhs_customer_pricing.json)
 *   - contacts + contact/customer links (WO contact_name / contact_phone)
 *   - location -> customer links, GPS status, and WO -> location re-links
 *   - fleet histories: inspections, calibrations, repair requests (+ WO link by wo_number)
 *   - customer-owned equipment (customer_equipment_services devices)
 *   - employee cycle hours and pay history from the payroll checks
 *
 * Idempotent: rows have deterministic codes and go in with skipDuplicates, updates only
 * set values. Nothing is deleted. Run after load-handoff.cjs:
 *   npm run db:load-handoff-links
 * Reads seeds from DHS_HANDOFF_DIR, apps/api/data/handoff, or the Downloads package.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { PrismaClient } = require('@prisma/client');

function handoffDir() {
  const candidates = [
    process.env.DHS_HANDOFF_DIR,
    path.join(__dirname, '..', 'data', 'handoff'),
    'C:\\Users\\laiba.nadeem\\Downloads\\handoff_1761',
    'C:\\Users\\laiba.nadeem\\Downloads\\handoff',
  ].filter(Boolean);
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'seeds', 'dhs_seed.json')));
}
const readJson = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const slug = (value) => crypto.createHash('sha1').update(String(value).toLowerCase()).digest('hex').slice(0, 12);
const text = (v) => (v === null || v === undefined ? '' : String(v).trim());

function day(value) {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()));
}
function addDays(date, n) {
  return date ? new Date(date.getTime() + n * 86400000) : null;
}
function locKey(name, customer) {
  const compact = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (!compact) return '';
  if (/^rig\d+$/.test(compact)) return `${compact}|${String(customer || '').toLowerCase()}`;
  return compact;
}
/** This local database can be WIN1252, so drop characters it cannot store. */
function storable(value) {
  if (typeof value === 'string') return value.replace(/[^\u0000-\u00FF]/g, '');
  if (Array.isArray(value)) return value.map(storable);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = storable(v);
    return out;
  }
  return value;
}
async function batches(rows, size, write) {
  for (let i = 0; i < rows.length; i += size) await write(rows.slice(i, i + size));
}
async function pool(items, size, worker) {
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) await worker(items[next++]);
  }));
}
const create = (prisma, model, rows, size = 500) =>
  batches(rows, size, (chunk) => prisma[model].createMany({ data: chunk.map(storable), skipDuplicates: true }));

function customerCodeOf(order) {
  const named = text(order.customer_name);
  return order.customer_id ? String(order.customer_id) : named ? `NM-${slug(named)}` : 'UNASSIGNED';
}
function woCodeOf(order, seen) {
  let code = text(order.wo_number) || `SUB-${String(order.submission_number).replace(/\s+/g, '-')}`;
  if (seen.has(code)) code = `${code}-${slug(order.submission_number)}`;
  seen.add(code);
  return code;
}

// Fleet result mapping
function inspectionResult(raw) {
  const r = text(raw).toUpperCase();
  if (!r) return { result: 'NOT_DONE', status: 'MISSING' };
  if (r.includes('OUT OF SERVICE') || r.includes('REQUIRES')) return { result: 'FAILED', status: 'NEEDS_REVIEW' };
  if (r.startsWith('FLAGGED') || r === 'FAIR') return { result: 'PASS_WITH_FINDINGS', status: 'NEEDS_REVIEW' };
  return { result: 'PASS', status: 'COMPLETE' };
}
function calStatus(next) {
  if (!next) return 'CURRENT';
  const left = (next.getTime() - Date.now()) / 86400000;
  return left < 0 ? 'OVERDUE' : left <= 30 ? 'DUE_SOON' : 'CURRENT';
}

async function main() {
  const root = handoffDir();
  if (!root) {
    console.error('Handoff folder not found. Set DHS_HANDOFF_DIR.');
    process.exitCode = 1;
    return;
  }
  const prisma = new PrismaClient();
  const counts = {};
  try {
    console.log(`Linking handoff data from ${root}`);
    const orders = readJson(root, 'seeds/dhs_seed.json');

    // ---- id maps ----------------------------------------------------------
    const customerIds = new Map();
    for (const row of await prisma.customer.findMany({ select: { id: true, code: true } })) customerIds.set(row.code, row.id);
    if (!customerIds.size) {
      console.error('No customers in the database. Run npm run db:load-handoff first.');
      process.exitCode = 1;
      return;
    }
    const unassigned = customerIds.get('UNASSIGNED');
    const workIds = new Map();
    for (const row of await prisma.workOrder.findMany({ select: { id: true, code: true } })) workIds.set(row.code, row.id);

    // name -> customer code, from the work orders (customer_id wins over a typed name)
    const customerByName = new Map();
    for (const o of orders) {
      const name = text(o.customer_name).toLowerCase();
      if (!name) continue;
      const code = customerCodeOf(o);
      const have = customerByName.get(name);
      if (!have || (have.startsWith('NM-') && !code.startsWith('NM-'))) customerByName.set(name, code);
    }
    const idByName = (name) => {
      const code = customerByName.get(text(name).toLowerCase());
      return code ? customerIds.get(code) || null : null;
    };

    // ---- 1. work order line items + locations -----------------------------
    console.log('Work order line items');
    const seen = new Set();
    const woItems = [];
    for (const o of orders) {
      const code = woCodeOf(o, seen);
      const lines = [...(o.sales_line_items || []), ...(o.other_revenue_line_items || [])];
      if (lines.length) woItems.push({ code, lines });
    }
    await pool(woItems, 20, async ({ code, lines }) => {
      await prisma.workOrder.updateMany({ where: { code }, data: { lineItemsSnapshot: storable(lines) } }).catch(() => {});
    });
    counts.workOrderLineItems = woItems.length;

    console.log('Locations: customer links and GPS');
    const locations = readJson(root, 'seeds/dhs_locations_seed.json');
    const locByCode = new Map();
    for (const row of await prisma.location.findMany({ where: { code: { startsWith: 'LOC-' } }, select: { id: true, code: true, customerId: true } })) locByCode.set(row.code, row);
    let relinked = 0;
    const seenLoc = new Set();
    await pool(locations, 20, async (row) => {
      const key = locKey(row.location_name, row.customer_name);
      if (!key || seenLoc.has(key)) return;
      seenLoc.add(key);
      const loc = locByCode.get(`LOC-${slug(key)}`);
      if (!loc) return;
      const data = {};
      const customerId = idByName(row.customer_name);
      if (customerId && loc.customerId !== customerId && (loc.customerId === unassigned || !loc.customerId)) {
        data.customerId = customerId;
        relinked++;
      }
      if (row.gps_status) data.gpsStatus = String(row.gps_status);
      if (Object.keys(data).length) await prisma.location.update({ where: { id: loc.id }, data }).catch(() => {});
    });
    counts.locationsRelinkedToCustomer = relinked;

    // WOs without a location: match on the location key
    const locsByKey = new Map();
    for (const row of locations) {
      const key = locKey(row.location_name, row.customer_name);
      if (key && !locsByKey.has(key)) locsByKey.set(key, `LOC-${slug(key)}`);
    }
    const noLoc = new Set((await prisma.workOrder.findMany({ where: { locationId: null }, select: { code: true } })).map((r) => r.code));
    const seen2 = new Set();
    const relink = [];
    for (const o of orders) {
      const code = woCodeOf(o, seen2);
      if (!noLoc.has(code)) continue;
      const loc = locByCode.get(locsByKey.get(locKey(o.location_name, o.customer_name)));
      if (loc) relink.push({ code, locationId: loc.id });
    }
    await pool(relink, 20, ({ code, locationId }) => prisma.workOrder.updateMany({ where: { code }, data: { locationId } }).catch(() => {}));
    counts.workOrdersRelinkedToLocation = relink.length;

    // ---- 2. customer pricing ---------------------------------------------
    console.log('Customer pricing');
    const pricing = readJson(root, 'seeds/dhs_customer_pricing.json');
    const rules = [];
    for (const block of pricing) {
      const customerId = customerIds.get(String(block.customer_internal_id)) || idByName(block.customer_name);
      if (!customerId) continue;
      for (const item of block.items || []) {
        rules.push({
          code: `PR-H-${block.customer_internal_id}-${item.item_internal_id}`,
          serviceItem: item.item_name,
          rateType: 'PER UNIT',
          rate: item.customer_specific_price ?? item.base_price ?? 0,
          unit: /PER DAY/i.test(item.item_name) ? 'DAY' : /HOUR/i.test(item.item_name) ? 'HOUR' : null,
          netsuiteItem: String(item.item_internal_id),
          appliesTo: 'ALL',
          notes: `Base price ${item.base_price ?? 'n/a'} · price column ${block.price_column}`,
          approvalStatus: 'APPROVED',
          status: 'ACTIVE',
          customerId,
        });
      }
    }
    await create(prisma, 'pricingRule', rules, 200);
    counts.pricingRules = rules.length;

    // ---- 3. contacts ------------------------------------------------------
    console.log('Contacts');
    const contacts = new Map();
    for (const o of orders) {
      const name = text(o.contact_name);
      if (!name || name.length < 3) continue;
      const customerCode = customerCodeOf(o);
      const key = `${customerCode}|${name.toLowerCase()}`;
      if (contacts.has(key)) continue;
      contacts.set(key, {
        code: `CON-H-${slug(key)}`,
        fullName: name,
        mobile: text(o.contact_phone) || null,
        email: null,
        status: 'ACTIVE',
        primaryCustomerId: customerIds.get(customerCode) || null,
        notes: 'From work order contact',
      });
    }
    const contactRows = [...contacts.values()];
    await create(prisma, 'contact', contactRows, 300);
    const contactIds = new Map();
    for (const row of await prisma.contact.findMany({ where: { code: { startsWith: 'CON-H-' } }, select: { id: true, code: true, primaryCustomerId: true } })) contactIds.set(row.code, row);
    const links = [];
    for (const c of contactRows) {
      const row = contactIds.get(c.code);
      if (row && row.primaryCustomerId) links.push({ contactId: row.id, customerId: row.primaryCustomerId, isPrimary: true });
    }
    await create(prisma, 'contactCustomer', links, 500);
    counts.contacts = contactRows.length;

    // ---- 4. fleet histories ----------------------------------------------
    console.log('Fleet inspections, calibrations, repairs');
    const fleet = readJson(root, 'seeds/dhs_fleet_seed.json').filter((r) => r.asset_number && r.asset_number !== 'DHS-4055' && r.in_asset_register !== false);
    const inspections = [];
    const calibrations = [];
    const repairs = [];
    const owned = [];
    const nowIso = Date.now();
    for (const a of fleet) {
      const label = [a.asset_type, a.model].filter(Boolean).join(' · ') || a.asset_number;
      for (const h of a.inspection_history || []) {
        const { result, status } = inspectionResult(h.result);
        const at = day(h.date);
        const wo = text(h.wo_number);
        inspections.push({
          code: `INS-H-${slug(`${a.asset_number}|${h.submission_number}|${h.date}`)}`,
          assetCode: a.asset_number,
          assetLabel: label,
          parentTruck: text(a.current_truck) || null,
          inspectorName: text(h.inspector) || 'UNKNOWN',
          inspectedAt: at,
          dueAt: null,
          result,
          status,
          type: text(h.source_form) || null,
          workOrderCode: wo || null,
          workOrderId: wo ? workIds.get(wo) || null : null,
          serial: text(a.serial_number) || null,
          source: 'HANDOFF',
          findingsSummary: text(h.result).startsWith('FLAGGED') ? text(h.result) : null,
          payrollBlocking: false,
        });
      }
      const cals = (a.calibration_history || []).filter((c) => day(c.date)).sort((x, y) => (x.date < y.date ? 1 : -1));
      if (cals.length) {
        const c = cals[0];
        const last = day(c.date);
        const next = day(c.cal_gas_expiry_date) || addDays(last, 365);
        calibrations.push({
          code: `CAL-H-${slug(a.asset_number)}`,
          assetCode: a.asset_number,
          assetLabel: label,
          model: text(a.model) || text(a.asset_type) || 'Gas detector',
          parentTruck: text(a.current_truck) || null,
          lastCalAt: last,
          nextDueAt: next,
          result: text(c.result).toUpperCase().startsWith('FAIL') ? 'FAILED' : 'PASS',
          status: calStatus(next),
          serial: text(c.serial_number) || text(a.serial_number) || null,
          frequencyDays: 365,
        });
      }
      for (const r of a.repair_requests || []) {
        repairs.push({
          code: `REP-H-${slug(`${a.asset_number}|${r.submission_number}|${r.date}`)}`,
          assetCode: a.asset_number,
          assetLabel: label,
          issue: text(r.description) || 'Repair request',
          priority: 'MEDIUM',
          status: text(r.status).includes('RECORDED') ? 'CLOSED' : 'OPEN',
          parentTruck: text(r.truck) || text(a.current_truck) || null,
          reportedAt: day(r.date) || new Date(nowIso),
          vendorName: null,
        });
      }
    }
    await create(prisma, 'fleetInspection', inspections, 400);
    await create(prisma, 'fleetCalibration', calibrations, 400);
    await create(prisma, 'fleetRepairRequest', repairs, 200);
    counts.fleetInspections = inspections.length;
    counts.fleetCalibrations = calibrations.length;
    counts.fleetRepairs = repairs.length;

    // ---- 5. customer-owned equipment (devices serviced for customers) -----
    console.log('Customer-owned equipment');
    const seen3 = new Set();
    const ownedBySerial = new Map();
    for (const o of orders) {
      const code = woCodeOf(o, seen3);
      for (const svc of o.customer_equipment_services || []) {
        const customerId = idByName(svc.company_name) || customerIds.get(customerCodeOf(o)) || null;
        for (const dev of svc.devices || []) {
          const serial = text(dev.serial_number);
          if (!serial) continue;
          const date = day(svc.date);
          const prev = ownedBySerial.get(serial);
          if (prev && prev.lastInspectionAt >= date) continue;
          const next = day(dev.cal_gas_expiry_date);
          const left = next ? (next.getTime() - Date.now()) / 86400000 : null;
          ownedBySerial.set(serial, {
            code: `COE-H-${slug(serial)}`,
            description: `${text(svc.form) || 'Equipment'} · ${serial}`,
            customerId,
            customerName: text(svc.company_name) || 'Unknown customer',
            wellSite: text(o.location_name) || 'Unknown site',
            lastInspectionResult: text(dev.result) || null,
            lastInspectionAt: date,
            nextDueAt: next,
            status: left === null ? 'NEEDS_REVIEW' : left < 0 ? 'OVERDUE' : left <= 30 ? 'EXPIRING' : 'CURRENT',
            customerOwned: true,
            type: text(svc.form) || null,
            serial,
          });
        }
      }
    }
    await create(prisma, 'customerOwnedEquipment', [...ownedBySerial.values()], 300);
    counts.customerOwnedEquipment = ownedBySerial.size;

    // ---- 6. employee cycle hours + pay history ----------------------------
    console.log('Employee pay data');
    const payroll = readJson(root, 'seeds/dhs_employee_payroll_seed.json');
    const byName = new Map();
    for (const row of payroll) {
      if (!byName.has(row.employee_name)) byName.set(row.employee_name, []);
      byName.get(row.employee_name).push(row);
    }
    const emps = new Map();
    for (const e of await prisma.employee.findMany({ where: { code: { startsWith: 'PAY-' } }, select: { id: true, displayName: true } })) emps.set(e.displayName, e.id);
    const names = [...byName.keys()].filter((n) => emps.has(n));
    await pool(names, 20, async (name) => {
      const checks = byName.get(name).sort((a, b) => (a.check_date < b.check_date ? 1 : -1));
      const latest = checks[0];
      const rt = Number(latest.regular_hours) || 0;
      const ot = Number(latest.overtime_hours) || 0;
      const pto = Number(latest.pto_hours) || 0;
      const unclassified = Number(latest.unclassified_hours) || 0;
      const rate = rt > 0 && Number(latest.regular_pay) > 0 ? Number(latest.regular_pay) / rt : null;
      await prisma.employee.update({
        where: { id: emps.get(name) },
        data: {
          cycleRt: rt || unclassified,
          cycleOt: ot,
          cyclePto: pto,
          hoursThisCycle: rt + ot + pto + unclassified,
          ...(rate ? { payRate: Math.round(rate * 100) / 100 } : {}),
          payHistory: storable(checks.slice(0, 12).map((c) => ({
            checkDate: c.check_date,
            gross: c.gross_pay,
            regularHours: c.regular_hours,
            overtimeHours: c.overtime_hours,
            ptoHours: c.pto_hours,
          }))),
        },
      }).catch(() => {});
    });
    counts.employeesWithPay = names.length;

    // ---- 7. JSA + permit forms linked to their work orders ----------------
    console.log('JSA and permit forms');
    const formIds = new Map();
    for (const [code, title] of [['SF-HANDOFF-JSA', 'Job Safety Analysis (GoCanvas)'], ['SF-HANDOFF-PTW', 'Work Permit (GoCanvas)']]) {
      const form = await prisma.safetyForm.upsert({
        where: { code },
        update: {},
        create: { code, title, version: 'V1.0', status: 'ARCHIVED', definition: [] },
      });
      formIds.set(code, form.id);
    }
    const seen4 = new Set();
    const subs = [];
    for (const o of orders) {
      const woCode = woCodeOf(o, seen4);
      const base = {
        workOrderId: workIds.get(woCode) || null,
        workOrderCode: woCode,
        customerName: text(o.customer_name) || null,
        locationLabel: text(o.location_name) || null,
        status: 'LOCKED',
      };
      for (const j of o.jsa_forms || []) {
        subs.push({
          ...base,
          code: `JSA-H-${slug(`${j.submission_number}|${woCode}`)}`,
          formId: formIds.get('SF-HANDOFF-JSA'),
          values: j,
          meta: { source: 'GoCanvas handoff', kind: 'JSA' },
          submittedByName: text(j.technician) || null,
          submittedAt: day(j.date),
          lockedAt: day(j.date),
        });
      }
      for (const p of o.ptw_forms || []) {
        subs.push({
          ...base,
          code: `PTW-H-${slug(`${p.submission_number}|${woCode}`)}`,
          formId: formIds.get('SF-HANDOFF-PTW'),
          values: p,
          meta: { source: 'GoCanvas handoff', kind: 'PERMIT', permitType: p.permit_type || null },
          submittedByName: text(p.technician) || null,
          submittedAt: day(p.date),
          lockedAt: day(p.date),
        });
      }
    }
    await create(prisma, 'safetyFormSubmission', subs, 200);
    counts.jsaAndPermitSubmissions = subs.length;

    // ---- 8. PTO / sick / holiday usage from the loaded time-off requests ----
    console.log('Time-off usage');
    const yearStart = new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1));
    const requests = await prisma.timeOffRequest.findMany({
      where: { adminNote: 'HANDOFF', status: 'APPROVED', startDate: { gte: yearStart } },
      select: { employeeId: true, type: true, startDate: true, dayCount: true },
    });
    const usage = new Map();
    const today = Date.now();
    for (const r of requests) {
      const u = usage.get(r.employeeId) || { ptoUsed: 0, ptoScheduled: 0, sickUsed: 0, holidayTaken: 0 };
      const days = Number(r.dayCount) || 0;
      const past = r.startDate.getTime() <= today;
      if (r.type === 'PTO') u[past ? 'ptoUsed' : 'ptoScheduled'] += days;
      else if (r.type === 'SICK') u.sickUsed += days;
      else if (r.type === 'HOLIDAY') u.holidayTaken += days;
      usage.set(r.employeeId, u);
    }
    await pool([...usage.entries()], 20, ([id, u]) =>
      prisma.employee.update({ where: { id }, data: u }).catch(() => {}));
    counts.employeesWithTimeOffUsage = usage.size;

    console.log('Handoff links filled', counts);
  } catch (error) {
    console.error('Handoff link load failed', error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main();
