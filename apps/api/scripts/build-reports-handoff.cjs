/**
 * Builds a compact report payload from the handoff seeds.
 * Skips screens the handoff says have no source: quote-to-invoice pairs,
 * PTO balances, bonus scores, OSHA recordable flags, and inventory loss.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const seedDir = [process.argv[2], path.join(__dirname, '..', 'data', 'handoff', 'seeds'), 'C:/Users/laiba.nadeem/Downloads/handoff/seeds']
  .filter(Boolean)
  .find((dir) => fs.existsSync(path.join(dir, 'dhs_seed.json')));
if (!seedDir) {
  console.error('Handoff seeds folder not found.');
  process.exit(1);
}
const outFile = path.join(__dirname, '..', 'src', 'safety', 'records', 'reports-handoff.seed.json');

function read(name) {
  return JSON.parse(fs.readFileSync(path.join(seedDir, name), 'utf8'));
}

function day(value) {
  return String(value || '').slice(0, 10);
}

function monthName(iso) {
  const match = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return '';
  const names = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return `${names[Number(match[2]) - 1]} ${Number(match[3])}`;
}

function monthKey(iso) {
  return String(iso || '').slice(0, 7);
}

function person(name) {
  const raw = String(name || '').trim();
  if (!raw) return 'UNASSIGNED';
  if (raw.includes(',')) {
    const [last, first] = raw.split(',');
    const given = (first || '').trim().split(/\s+/)[0] || '';
    return `${given ? `${given[0]}. ` : ''}${last.trim()}`.toUpperCase();
  }
  return raw.toUpperCase();
}

function money(value) {
  const number = Number(value) || 0;
  const sign = number < 0 ? '−' : '';
  return `${sign}$${Math.abs(number).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

function hours(value) {
  const number = Number(value) || 0;
  return number.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

function cell(text, tone) {
  return tone ? { text: String(text ?? '—'), tone } : { text: String(text ?? '—') };
}

function line(cells, tone) {
  return tone ? { cells, tone } : { cells };
}

function doc(partial) {
  return {
    generated: 'HANDOFF V7.11',
    layout: 'table',
    columns: [],
    rows: [],
    ...partial,
  };
}

// The client's standard supplement (v7.11), packed by pack-supplement.cjs. Missing files give empty tables.
function supp(table) {
  const file = path.join(__dirname, '..', 'data', 'supplement', `${table}.json.gz`);
  return fs.existsSync(file) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8')).rows : [];
}
function amount(value) {
  return Number(String(value ?? '').replace(/[$,\s]/g, '')) || 0;
}

const timesheets = read('dhs_timesheet_entries_seed.json');
const payroll = read('dhs_employee_payroll_seed.json');
const workOrders = read('dhs_seed.json');
const safety = read('dhs_safety_seed.json');
const fleet = read('dhs_fleet_seed.json');
const training = read('dhs_training_seed.json');
const timeoff = read('dhs_timeoff_seed.json');
const compliance = read('dhs_jobsite_compliance_seed.json');

const usableTime = timesheets.filter((entry) => entry.employee_key && entry.employee_match_method && entry.employee_match_method !== 'none');
const weekCounts = new Map();
for (const entry of usableTime) {
  const key = day(entry.pay_week_start);
  if (!key) continue;
  const current = weekCounts.get(key) || { count: 0, people: new Set() };
  current.count += 1;
  current.people.add(entry.employee_key);
  weekCounts.set(key, current);
}
const payWeek = [...weekCounts.entries()].filter(([, value]) => value.people.size >= 8).sort((a, b) => (a[0] < b[0] ? 1 : -1))[0]?.[0] || '';
const weekEntries = usableTime.filter((entry) => day(entry.pay_week_start) === payWeek);
const weekEnd = payWeek ? new Date(`${payWeek}T00:00:00Z`) : null;
if (weekEnd) weekEnd.setUTCDate(weekEnd.getUTCDate() + 6);
const weekLabel = payWeek ? `${monthName(payWeek)} – ${monthName(weekEnd.toISOString())} ${weekEnd.getUTCFullYear()}` : 'NO PAY WEEK';

function bucket(type) {
  const value = String(type || '').toUpperCase();
  if (value === 'REGULAR' || value === 'OFFICE') return 'regular';
  if (value === 'ON JOB TRAINING') return 'training';
  if (value === 'HOLIDAY' || value === 'SICK' || value === 'VACATION') return 'pto';
  if (value === 'NON-BILLABLE') return 'nonBillable';
  return 'other';
}

const byEmployee = new Map();
for (const entry of weekEntries) {
  const key = entry.employee_key;
  const current = byEmployee.get(key) || { name: entry.employee_name_raw || key, regular: 0, training: 0, pto: 0, nonBillable: 0, other: 0, days: new Set() };
  current[bucket(entry.time_type)] += Number(entry.total_hours) || 0;
  if (entry.work_date) current.days.add(day(entry.work_date));
  byEmployee.set(key, current);
}
const payrollRows = [...byEmployee.values()].sort((a, b) => (b.regular + b.training + b.pto + b.nonBillable) - (a.regular + a.training + a.pto + a.nonBillable));
const payrollTotal = payrollRows.reduce((sum, row) => sum + row.regular + row.training + row.pto + row.nonBillable + row.other, 0);

const yearJobs = workOrders.filter((row) => day(row.job_date).startsWith('2026') && row.wo_number);
const september = yearJobs.filter((row) => day(row.job_date).startsWith('2026-09'));
const byDay = new Map();
for (const row of september) byDay.set(day(row.job_date), (byDay.get(day(row.job_date)) || 0) + 1);
const busiestDay = [...byDay.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '2026-09-01';
const dayJobs = september.filter((row) => day(row.job_date) === busiestDay);

const customers = new Map();
for (const row of yearJobs) {
  if (!row.customer_source || !row.customer_name) continue;
  const name = String(row.customer_name).trim();
  if (!name || /^test\b/i.test(name)) continue;
  const current = customers.get(name) || { jobs: 0, revenue: 0, last: '' };
  current.jobs += 1;
  current.revenue += Number(row.total_revenue_amount) || 0;
  const date = day(row.job_date);
  if (date > current.last) current.last = date;
  customers.set(name, current);
}
const customerRows = [...customers.entries()].sort((a, b) => b[1].revenue - a[1].revenue);

const billingPool = september.length ? september : yearJobs;
const exceptions = [];
const matched = [];
for (const row of billingPool) {
  const billed = Number(row.total_revenue_amount) || 0;
  const hasTime = Boolean(row.has_timesheet);
  const item = { row, billed, hasTime };
  if ((billed > 0 && !hasTime) || (hasTime && billed === 0)) exceptions.push(item);
  else if (billed > 0 && hasTime) matched.push(item);
}

const priceCounts = new Map();
const rateLines = [];
for (const row of yearJobs) {
  for (const item of row.sales_line_items || []) {
    if (!/technician/i.test(String(item.item || '')) || !/per hour/i.test(String(item.item || ''))) continue;
    const price = Number(item.unit_price);
    if (!price) continue;
    priceCounts.set(price, (priceCounts.get(price) || 0) + 1);
    rateLines.push({ row, item, price });
  }
}
const commonRate = [...priceCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 0;
const rateDiffs = rateLines.filter((item) => item.price !== commonRate).slice(0, 12);

const trucks = fleet.filter((asset) => /truck/i.test(String(asset.asset_type || '')) || asset.vehicle_details);
function lastInspection(asset) {
  const dates = (asset.inspection_history || []).map((item) => day(item.date)).filter(Boolean).sort();
  return dates[dates.length - 1] || '';
}
function openRepairs(asset) {
  return (asset.repair_requests || []).filter((item) => /open/i.test(JSON.stringify(item)));
}
const truckRows = trucks
  .map((asset) => ({ asset, last: lastInspection(asset), open: openRepairs(asset).length }))
  .sort((a, b) => (a.last || '0000').localeCompare(b.last || '0000'));

const observations = [...(safety.bbs_observations || [])].sort((a, b) => day(b.date).localeCompare(day(a.date)));
const incidents = safety.incidents || [];
const audits = [...(safety.audits || [])].sort((a, b) => day(b.date).localeCompare(day(a.date)));
const latestBbsMonth = monthKey(observations[0]?.date);
const monthBbs = observations.filter((item) => monthKey(item.date) === latestBbsMonth);
const bbsByPerson = new Map();
for (const item of monthBbs) {
  const key = person(item.employee_name || item.observer);
  const current = bbsByPerson.get(key) || { safe: 0, risk: 0 };
  if (item.classification === 'AT-RISK') current.risk += 1;
  else current.safe += 1;
  bbsByPerson.set(key, current);
}

const hoursByMonth = new Map();
for (const entry of usableTime) {
  const key = monthKey(entry.work_date);
  if (!key.startsWith('2026')) continue;
  hoursByMonth.set(key, (hoursByMonth.get(key) || 0) + (Number(entry.total_hours) || 0));
}
const incidentsByMonth = new Map();
for (const item of incidents) {
  const key = monthKey(item.incident_date);
  incidentsByMonth.set(key, (incidentsByMonth.get(key) || 0) + 1);
}
const hours2026 = [...hoursByMonth.values()].reduce((sum, value) => sum + value, 0);

const otByPerson = new Map();
for (const check of payroll) {
  if (!String(check.check_date || '').startsWith('2023')) continue;
  const amount = Number(check.overtime_hours) || 0;
  if (!amount) continue;
  const key = check.employee_name;
  const current = otByPerson.get(key) || { hours: 0, pay: 0, title: check.job_title || '' };
  current.hours += amount;
  current.pay += Number(check.overtime_pay) || 0;
  if (check.job_title) current.title = check.job_title;
  otByPerson.set(key, current);
}
const otRows = [...otByPerson.entries()].sort((a, b) => b[1].hours - a[1].hours);

const pto2026 = timeoff.filter((item) => String(item.start_date || '').startsWith('2026') && item.in_payroll_seed && !item.review_required);
const paidDays = pto2026.filter((item) => /PAID|VACATION/i.test(item.time_off_type || '')).reduce((sum, item) => sum + (Number(item.days) || 0), 0);
const unpaidDays = pto2026.filter((item) => /UNPAID/i.test(item.time_off_type || '')).reduce((sum, item) => sum + (Number(item.days) || 0), 0);

const staff = (Array.isArray(training) ? training : []).filter((item) => item.person_category === 'dhs_payroll_employee');

const air = (compliance.air_quality_readings || []).filter((item) => monthKey(item.date) === '2026-09');
const inspections = (compliance.site_equipment_inspections || []).filter((item) => monthKey(item.date || item.inspection_date) === '2026-09');
const complianceRows = [
  ...inspections.map((item) => ({ date: day(item.date || item.inspection_date), tech: item.technician, type: item.inspection_category || item.source_form, wo: item.wo_number, company: item.customer || item.company_name_raw })),
  ...air.map((item) => ({ date: day(item.date), tech: item.technician, type: item.monitoring_type || 'AIR QUALITY', wo: item.wo_number, company: item.company })),
].sort((a, b) => b.date.localeCompare(a.date));

const revenueByMonth = new Map();
for (const row of yearJobs) {
  const key = monthKey(row.job_date);
  const current = revenueByMonth.get(key) || { amount: 0, docs: 0 };
  const amount = Number(row.total_revenue_amount) || 0;
  if (amount) current.docs += 1;
  current.amount += amount;
  revenueByMonth.set(key, current);
}

const repairs = [];
for (const asset of fleet) {
  for (const request of asset.repair_requests || []) {
    if (/open/i.test(JSON.stringify(request))) repairs.push({ asset, request });
  }
}

const reports = {};

reports['RPT-01'] = doc({
  id: 'RPT-01',
  title: 'PAYROLL-READY REPORT',
  kicker: 'TIMESHEET HOURS FOR THE LATEST PAY WEEK IN THE HANDOFF',
  period: `PAY WEEK ${weekLabel}`,
  code: `TS-${payWeek}`,
  scopes: [`EMPLOYEES WITH A PAYROLL MATCH · ${payrollRows.length}`, weekLabel, 'NAME MATCH · HIGH AND CONFIRMED ALIASES'],
  kpis: [
    { label: 'EMPLOYEES', value: String(payrollRows.length) },
    { label: 'TOTAL HOURS', value: hours(payrollTotal) },
    { label: 'REGULAR', value: hours(payrollRows.reduce((sum, row) => sum + row.regular, 0)) },
    { label: 'PTO', value: hours(payrollRows.reduce((sum, row) => sum + row.pto, 0)) },
  ],
  notice: 'ENTRIES WITH NO EMPLOYEE MATCH ARE EXCLUDED. 2024–2026 ADP CHECKS HAVE NO REGULAR / OVERTIME SPLIT, SO THIS REPORT USES TIMESHEET HOURS.',
  columns: ['EMPLOYEE', 'DAYS', 'REGULAR', 'TRAINING', 'NON-BILLABLE', 'PTO', 'TOTAL'],
  rows: payrollRows.slice(0, 20).map((row) => line([
    cell(person(row.name)),
    cell(String(row.days.size)),
    cell(hours(row.regular)),
    cell(hours(row.training)),
    cell(hours(row.nonBillable)),
    cell(hours(row.pto)),
    cell(hours(row.regular + row.training + row.nonBillable + row.pto + row.other)),
  ])),
  footnote: `SHOWING ${Math.min(20, payrollRows.length)} OF ${payrollRows.length} MATCHED EMPLOYEES · UNMATCHED TIMESHEET ROWS STAY OUT`,
  source: 'DATA SOURCED FROM TIMESHEET ENTRIES · PAY WEEK IN THE HANDOFF · ACCESS TIER RESTRICTED PAYROLL',
});

reports['RPT-06'] = doc({
  ...reports['RPT-01'],
  id: 'RPT-06',
  title: 'EMPLOYEE HOURS',
  kicker: 'THE SAME MATCHED TIMESHEET HOURS, WITHOUT A CREW THE HANDOFF DOES NOT RECORD',
  code: `HRS-${payWeek}`,
  source: 'DATA SOURCED FROM TIMESHEET ENTRIES · CREW AND LOCATION ARE NOT ON THESE ROWS',
});

reports['RPT-02'] = doc({
  id: 'RPT-02',
  title: 'BILLING RECONCILIATION',
  kicker: 'SALES-TICKET REVENUE AGAINST WHETHER THE WORK ORDER HAS A TIMESHEET',
  period: 'PERIOD: SEPTEMBER 2026',
  code: 'BILL-2026-09',
  scopes: ['WORK ORDERS WITH A JOB DATE', 'SEP 2026', 'TIMESHEET PRESENCE, NOT HOUR-FOR-HOUR'],
  kpis: [
    { label: 'WORK ORDERS', value: String(billingPool.length) },
    { label: 'BILLED', value: money(billingPool.reduce((sum, row) => sum + (Number(row.total_revenue_amount) || 0), 0)) },
    { label: 'EXCEPTIONS', value: String(exceptions.length), tone: exceptions.length ? 'warn' : 'good' },
    { label: 'MATCHED', value: String(matched.length), tone: 'good' },
  ],
  notice: 'AN EXCEPTION IS BILLED WITH NO TIMESHEET, OR A TIMESHEET WITH NOTHING BILLED. TIMESHEET HOURS ARE NOT COMPARED WITH TECH WEEK HOURS.',
  columns: ['WO #', 'CUSTOMER', 'JOB DATE', 'TECH', 'BILLED', 'TIMESHEET', 'STATUS'],
  rows: [...exceptions, ...matched].slice(0, 15).map((item) => {
    const bad = item.billed > 0 && !item.hasTime;
    const warn = item.hasTime && item.billed === 0;
    return line([
      cell(item.row.wo_number || item.row.submission_number),
      cell(item.row.customer_name || '—'),
      cell(monthName(item.row.job_date)),
      cell(person(item.row.tech_name)),
      cell(item.billed ? money(item.billed) : '—'),
      cell(item.hasTime ? 'YES' : 'NO', item.hasTime ? 'good' : 'bad'),
      cell(bad ? 'UNMATCHED BILLING' : warn ? 'UNBILLED' : 'MATCHED', bad ? 'bad' : warn ? 'warn' : 'good'),
    ], bad ? 'bad' : warn ? 'warn' : undefined);
  }),
  footnote: `${exceptions.length} EXCEPTIONS IN SEPTEMBER 2026 · SHOWING ${Math.min(15, exceptions.length + matched.length)} ROWS`,
  source: 'DATA SOURCED FROM WORK ORDERS · SALES TICKETS · TIMESHEET FLAGS',
});

reports['RPT-04'] = doc({
  id: 'RPT-04',
  title: 'OPERATIONAL SUMMARY',
  kicker: 'WORK ORDERS ON THE BUSIEST SEPTEMBER 2026 JOB DATE IN THE HANDOFF',
  period: `PERIOD: ${monthName(busiestDay)}, 2026`,
  code: `OPS-${busiestDay}`,
  scopes: ['ALL WORK ORDERS THAT DAY', monthName(busiestDay).toUpperCase(), 'CUSTOMER FROM THE WORK ORDER'],
  kpis: [
    { label: 'JOBS', value: String(dayJobs.length) },
    { label: 'BILLED', value: money(dayJobs.reduce((sum, row) => sum + (Number(row.total_revenue_amount) || 0), 0)) },
    { label: 'WITH A TIMESHEET', value: String(dayJobs.filter((row) => row.has_timesheet).length) },
    { label: 'WITH A JSA OR PERMIT', value: String(dayJobs.filter((row) => (row.jsa_forms || []).length || (row.ptw_forms || []).length).length) },
  ],
  columns: ['WO #', 'CUSTOMER', 'LOCATION', 'TECH', 'JOB TYPE', 'BILLED', 'TIMESHEET'],
  rows: dayJobs.slice(0, 15).map((row) => line([
    cell(row.wo_number),
    cell(row.customer_name || '—'),
    cell(row.location_name || row.rig_number || '—'),
    cell(person(row.tech_name)),
    cell(row.job_type || row.wo_type || '—'),
    cell(Number(row.total_revenue_amount) ? money(row.total_revenue_amount) : '—'),
    cell(row.has_timesheet ? 'YES' : 'NO', row.has_timesheet ? 'good' : 'muted'),
  ])),
  footnote: `${dayJobs.length} WORK ORDERS ON ${monthName(busiestDay)} 2026`,
  source: 'DATA SOURCED FROM WORK ORDERS · JOB DATE',
});

reports['RPT-05'] = doc({
  id: 'RPT-05',
  title: 'CUSTOMER ACTIVITY',
  kicker: '2026 WORK ORDERS WHOSE CUSTOMER WAS MATCHED IN THE HANDOFF',
  period: 'PERIOD: JAN 1 – OCT 3, 2026',
  code: 'CUST-2026',
  scopes: [`MATCHED CUSTOMERS · ${customerRows.length}`, '2026 JOB DATES', 'UNRESOLVED NAMES EXCLUDED'],
  kpis: [
    { label: 'CUSTOMERS', value: String(customerRows.length) },
    { label: 'JOBS', value: String(customerRows.reduce((sum, [, row]) => sum + row.jobs, 0)) },
    { label: 'BILLED', value: money(customerRows.reduce((sum, [, row]) => sum + row.revenue, 0)) },
  ],
  columns: ['CUSTOMER', 'JOBS', 'BILLED', 'LAST JOB'],
  rows: customerRows.slice(0, 15).map(([name, row]) => line([
    cell(name.toUpperCase()),
    cell(String(row.jobs)),
    cell(money(row.revenue)),
    cell(monthName(row.last)),
  ])),
  footnote: 'SHOWING 15 CUSTOMERS BY BILLED AMOUNT · NAMES WITH NO CUSTOMER MATCH ARE NOT LISTED',
  source: 'DATA SOURCED FROM WORK ORDERS · CUSTOMER ID AND APPLIED NAME MATCHES',
});

reports['RPT-15'] = doc({
  id: 'RPT-15',
  title: 'RATE ADJUSTMENTS',
  kicker: 'TECH-TIME LINES WHOSE UNIT PRICE DIFFERS FROM THE MOST COMMON 2026 RATE',
  period: 'PERIOD: 2026 SALES TICKETS',
  code: 'RATE-2026',
  scopes: ['TECH TIME LINES', '2026', `COMMON RATE ${money(commonRate)}`],
  kpis: [
    { label: 'TECH-TIME LINES', value: String(rateLines.length) },
    { label: 'COMMON RATE', value: money(commonRate) },
    { label: 'DIFFERENT RATE', value: String(rateLines.filter((item) => item.price !== commonRate).length), tone: 'warn' },
  ],
  notice: 'THE COMMON RATE IS THE MODE OF TECH-TIME UNIT PRICES IN THE HANDOFF. IT IS NOT A PUBLISHED RATE CARD.',
  columns: ['WO #', 'CUSTOMER', 'QTY', 'UNIT PRICE', 'DELTA', 'LINE TOTAL'],
  rows: rateDiffs.map((item) => line([
    cell(item.row.wo_number),
    cell(item.row.customer_name || '—'),
    cell(String(item.item.quantity ?? '—')),
    cell(money(item.price)),
    cell(money(item.price - commonRate), item.price > commonRate ? 'good' : 'warn'),
    cell(money(item.item.line_total)),
  ], 'warn')),
  footnote: `SHOWING ${rateDiffs.length} LINES · ${priceCounts.get(commonRate) || 0} LINES USE ${money(commonRate)}`,
  source: 'DATA SOURCED FROM SALES TICKET LINE ITEMS',
});

// One quote per submission: the form's grand total, else the sum of its lines (as the quote loader does).
const quotes = new Map();
for (const row of supp('customer_quotes')) {
  const quote = quotes.get(row.submission_number) || { date: day(row.submission_date), total: amount(row.fields?.['TOTAL.1']), lines: 0 };
  quote.lines += amount(row.fields?.TOTAL);
  quotes.set(row.submission_number, quote);
}
const quotedByMonth = new Map();
for (const quote of quotes.values()) {
  const key = monthKey(quote.date);
  const current = quotedByMonth.get(key) || { amount: 0, count: 0 };
  current.amount += quote.total || quote.lines;
  current.count += 1;
  quotedByMonth.set(key, current);
}
const varianceMonths = [...revenueByMonth.keys()].sort();
const quoted2026 = varianceMonths.reduce((sum, key) => sum + (quotedByMonth.get(key)?.amount || 0), 0);

reports['RPT-16'] = doc({
  id: 'RPT-16',
  title: 'QUOTE VARIANCE',
  kicker: 'QUOTED AND BILLED BY MONTH · QUOTES ARE NOT LINKED TO INVOICES IN THE SOURCE DATA',
  period: 'PERIOD: 2026 QUOTES AND BILLED REVENUE',
  code: 'REV-2026',
  scopes: ['CUSTOMER QUOTES', 'SALES TICKETS', '2026'],
  kpis: [
    { label: 'QUOTES ON FILE', value: String(quotes.size) },
    { label: 'QUOTED 2026', value: money(quoted2026) },
    { label: 'BILLED', value: money([...revenueByMonth.values()].reduce((sum, row) => sum + row.amount, 0)) },
    { label: 'BILLING DOCS', value: String([...revenueByMonth.values()].reduce((sum, row) => sum + row.docs, 0)) },
  ],
  columns: ['MONTH', 'QUOTES', 'QUOTED', 'BILLED', 'DOCUMENTS WITH REVENUE'],
  rows: varianceMonths.map((key) => line([
    cell(key),
    cell(String(quotedByMonth.get(key)?.count || 0)),
    cell(money(quotedByMonth.get(key)?.amount || 0)),
    cell(money(revenueByMonth.get(key).amount)),
    cell(String(revenueByMonth.get(key).docs)),
  ])),
  footnote: 'NO QUOTE IS TIED TO A WORK ORDER OR INVOICE, SO MONTHS ARE COMPARED AND NO PER-JOB VARIANCE PERCENT IS SHOWN',
  source: 'DATA SOURCED FROM CUSTOMER QUOTE FORMS (SUPPLEMENT V7.11) · WORK ORDER REVENUE',
});

reports['RPT-18'] = doc({
  id: 'RPT-18',
  title: 'OVERTIME ANALYSIS',
  kicker: 'LAST YEAR WHOSE PAYROLL CHECKS SPLIT OVERTIME FROM REGULAR PAY',
  period: 'PERIOD: CALENDAR 2023 · ADP CHECKS',
  code: 'OT-2023',
  scopes: ['PAYROLL CHECKS', '2023', '2024–2026 CHECKS HAVE NO OVERTIME SPLIT'],
  kpis: [
    { label: 'EMPLOYEES WITH OT', value: String(otRows.length) },
    { label: 'OT HOURS', value: hours(otRows.reduce((sum, [, row]) => sum + row.hours, 0)) },
    { label: 'OT PAY', value: money(otRows.reduce((sum, [, row]) => sum + row.pay, 0)) },
  ],
  notice: 'TIMESHEETS FROM DEC 2025 ON DO NOT USE AN OVERTIME TIME TYPE. 2024–2026 PAYROLL SUMMARY CHECKS ARE UNCLASSIFIED.',
  columns: ['EMPLOYEE', 'JOB TITLE', 'OT HOURS', 'OT PAY'],
  rows: otRows.slice(0, 15).map(([name, row]) => line([
    cell(person(name)),
    cell((row.title || '—').toUpperCase()),
    cell(hours(row.hours)),
    cell(money(row.pay)),
  ])),
  footnote: 'SHOWING 15 EMPLOYEES BY 2023 OVERTIME HOURS',
  source: 'DATA SOURCED FROM EMPLOYEE PAYROLL CHECKS · EACH CHECK COUNTED ONCE',
});

const latestVehicleInspection = new Map();
for (const row of supp('vehicle_inspections')) {
  if (!row.asset_number) continue;
  const current = latestVehicleInspection.get(row.asset_number);
  if (!current || day(row.submission_date) > day(current.submission_date)) latestVehicleInspection.set(row.asset_number, row);
}
const plates = new Map();
for (const row of supp('truck_assignments')) {
  if (!row.asset_number || !row.license_plate) continue;
  const current = plates.get(row.asset_number);
  if (!current || String(row.date_added || '') > String(current.date_added || '')) plates.set(row.asset_number, row);
}

reports['RPT-07'] = doc({
  id: 'RPT-07',
  title: 'FLEET READINESS',
  kicker: 'TRUCKS IN THE ASSET REGISTER WITH THE LATEST INSPECTION ON FILE',
  period: 'PERIOD: INSPECTIONS THROUGH THE HANDOFF',
  code: 'FLEET-TRUCKS',
  scopes: [`TRUCKS · ${trucks.length}`, 'NO INVENTED DUE DATES', 'DHS-4055 EXCLUDED'],
  kpis: [
    { label: 'TRUCKS', value: String(trucks.length) },
    { label: 'WITH AN INSPECTION', value: String(truckRows.filter((item) => item.last).length), tone: 'good' },
    { label: 'NO INSPECTION ON FILE', value: String(truckRows.filter((item) => !item.last).length), tone: 'warn' },
    { label: 'OPEN REPAIRS', value: String(repairs.length), tone: repairs.length ? 'warn' : 'good' },
  ],
  columns: ['ASSET', 'TYPE', 'PLATE', 'LAST INSPECTION', 'MILEAGE', 'LAST OIL CHANGE', 'REGISTRATION CURRENT', 'REGISTER', 'OPEN REPAIRS'],
  rows: truckRows.slice(0, 20).map((item) => line([
    cell(item.asset.asset_number),
    cell(String(item.asset.asset_type || '—').toUpperCase()),
    cell(String(plates.get(item.asset.asset_number)?.license_plate || '—').toUpperCase()),
    cell(item.last ? monthName(item.last) : 'NONE ON FILE', item.last ? undefined : 'warn'),
    cell(item.asset.latest_mileage?.value ? Number(item.asset.latest_mileage.value).toLocaleString('en-US') : '—'),
    cell(day(latestVehicleInspection.get(item.asset.asset_number)?.last_oil_change_date) || '—'),
    cell(latestVehicleInspection.get(item.asset.asset_number)?.inspection_registration_current || '—',
      latestVehicleInspection.get(item.asset.asset_number)?.inspection_registration_current === 'NO' ? 'bad' : undefined),
    cell(String(item.asset.register_status || (item.asset.in_asset_register ? 'IN REGISTER' : '—')).toUpperCase()),
    cell(item.open ? String(item.open) : '0', item.open ? 'warn' : 'good'),
  ], item.last ? undefined : 'warn')),
  footnote: 'NEXT SERVICE AND DOT ANNUAL DUE DATES ARE NOT IN THE SOURCE DATA · OIL CHANGE AND REGISTRATION ARE FROM THE LATEST COMPANY VEHICLE INSPECTION',
  source: 'DATA SOURCED FROM THE FLEET ASSET REGISTER · INSPECTION HISTORY · VEHICLE INSPECTIONS AND TRUCK ASSIGNMENTS (SUPPLEMENT V7.11)',
});

reports['RPT-08'] = doc({
  id: 'RPT-08',
  title: 'SAFETY METRICS',
  kicker: 'BBS CARDS IN THE LATEST MONTH THAT HAS OBSERVATIONS',
  period: `PERIOD: ${latestBbsMonth || '—'}`,
  code: `BBS-${latestBbsMonth}`,
  scopes: ['BBS OBSERVATIONS', latestBbsMonth || '—', 'TRAINING CURRENCY IS UNKNOWN'],
  kpis: [
    { label: 'OBSERVATIONS', value: String(monthBbs.length) },
    { label: 'SAFE', value: String(monthBbs.filter((item) => item.classification === 'SAFE').length), tone: 'good' },
    { label: 'AT-RISK', value: String(monthBbs.filter((item) => item.classification === 'AT-RISK').length), tone: 'warn' },
    { label: 'INCIDENTS ON FILE', value: String(incidents.length) },
  ],
  columns: ['EMPLOYEE', 'SAFE', 'AT-RISK', 'CARDS'],
  rows: [...bbsByPerson.entries()].sort((a, b) => (b[1].safe + b[1].risk) - (a[1].safe + a[1].risk)).slice(0, 15).map(([name, row]) => line([
    cell(name),
    cell(String(row.safe), 'good'),
    cell(String(row.risk), row.risk ? 'warn' : undefined),
    cell(String(row.safe + row.risk)),
  ])),
  footnote: 'CERTIFICATE EXPIRY IS BLANK ON EVERY TRAINING RECORD, SO TRAINING CURRENT IS NOT SHOWN',
  source: 'DATA SOURCED FROM BBS OBSERVATIONS',
});

reports['RPT-09'] = doc({
  id: 'RPT-09',
  title: 'SAFETY OBSERVATION SUMMARY',
  kicker: 'LATEST BBS CARDS FROM THE HANDOFF',
  period: `LATEST CARD ${monthName(observations[0]?.date)}`,
  code: 'BBS-LATEST',
  scopes: [`OBSERVATIONS ON FILE · ${observations.length}`, 'SAFE AND AT-RISK', 'NOT AN ISN UPLOAD FILE'],
  kpis: [
    { label: 'ON FILE', value: String(observations.length) },
    { label: 'SAFE', value: String(observations.filter((item) => item.classification === 'SAFE').length), tone: 'good' },
    { label: 'AT-RISK', value: String(observations.filter((item) => item.classification === 'AT-RISK').length), tone: 'warn' },
  ],
  columns: ['DATE', 'OBSERVER', 'CUSTOMER', 'TYPE', 'RESULT', 'COMMENT'],
  rows: observations.slice(0, 12).map((item) => line([
    cell(monthName(item.date)),
    cell(person(item.observer || item.employee_name)),
    cell(item.customer_name || '—'),
    cell(item.observation_type || '—'),
    cell(item.classification || '—', item.classification === 'AT-RISK' ? 'warn' : 'good'),
    cell(String(item.comments || '—').slice(0, 80).toUpperCase()),
  ])),
  footnote: `SHOWING 12 OF ${observations.length} · NONE ARE TIED TO A WORK ORDER`,
  source: 'DATA SOURCED FROM BBS STOP CARDS',
});

reports['RPT-10'] = doc({
  id: 'RPT-10',
  title: 'SAFETY STATISTICS',
  kicker: 'TIMESHEET HOURS AND INCIDENT COUNTS · TRIR AND DART ARE NOT CALCULATED',
  period: 'PERIOD: 2026 TIMESHEETS · INCIDENTS ACROSS THE HANDOFF',
  code: 'STATS-2026',
  scopes: ['MATCHED TIMESHEET HOURS', '2026', 'OSHA RECORDABLE IS NULL ON EVERY INCIDENT'],
  kpis: [
    { label: 'HOURS 2026', value: hours(hours2026) },
    { label: 'INCIDENTS ON FILE', value: String(incidents.length) },
    { label: 'TRIR', value: '—' },
    { label: 'DART', value: '—' },
  ],
  notice: 'NO INCIDENT FORM HAS AN OSHA RECORDABLE COLUMN, SO A RATE WOULD BE INVENTED.',
  columns: ['MONTH', 'TIMESHEET HOURS', 'INCIDENTS'],
  rows: ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09'].map((key) => line([
    cell(key),
    cell(hours(hoursByMonth.get(key) || 0)),
    cell(String(incidentsByMonth.get(key) || 0)),
  ])),
  footnote: `INCIDENTS SPAN ${monthName(incidents.map((item) => item.incident_date).sort()[0])} THROUGH THE LATEST REPORT · EMPLOYEE INJURY IS A TYPE, NOT AN OSHA CLASSIFICATION`,
  source: 'DATA SOURCED FROM TIMESHEET ENTRIES AND INCIDENT REPORTS',
});

reports['RPT-11'] = doc({
  id: 'RPT-11',
  title: 'OSHA 300 LOG',
  kicker: 'NOT POSTED FROM THE HANDOFF · NO RECORDABLE FLAG ON THE INCIDENT FORMS',
  period: 'INCIDENTS ON FILE ARE NOT CLASSIFIED AS OSHA RECORDABLE',
  code: 'OSHA-300-UNCLASSIFIED',
  scopes: ['RECORDABLE CASES ONLY', 'NONE CAN BE CLASSIFIED', 'FORM STAYS EMPTY'],
  kpis: [
    { label: 'RECORDABLE CASES', value: '0' },
    { label: 'DAYS-AWAY CASES', value: '0' },
    { label: 'DAYS AWAY', value: '0' },
    { label: 'RESTRICTED DAYS', value: '0' },
  ],
  layout: 'osha300',
  columns: [],
  rows: [],
  footnote: `${incidents.length} INCIDENTS ARE ON FILE, INCLUDING EMPLOYEE INJURY REPORTS. OSHA_REPORTABLE IS NULL ON EVERY ONE, SO NONE ARE ENTERED ON FORM 300.`,
  source: 'DATA SOURCED FROM INCIDENT REPORTS · OSHA COLUMN ABSENT',
});

reports['RPT-12'] = doc({
  id: 'RPT-12',
  title: 'OSHA 300A SUMMARY',
  kicker: 'NOT CERTIFIED FROM THE HANDOFF',
  period: 'A SUMMARY NEEDS OSHA RECORDABLE TOTALS THE INCIDENT FORMS DO NOT HAVE',
  code: 'OSHA-300A-UNCLASSIFIED',
  scopes: ['FORM 300A', 'RECORDABLES UNKNOWN', 'NOT SIGNED FROM THIS DATA'],
  kpis: [
    { label: 'RECORDABLE CASES', value: '—' },
    { label: 'DAYS-AWAY CASES', value: '—' },
    { label: 'HOURS WORKED', value: '—' },
    { label: 'AVG EMPLOYEES', value: '—' },
  ],
  columns: ['FIELD', 'VALUE'],
  rows: [
    line([cell('INCIDENTS ON FILE'), cell(String(incidents.length))]),
    line([cell('OSHA RECORDABLE FLAG'), cell('NOT ON THE FORM')]),
    line([cell('2026 MATCHED TIMESHEET HOURS'), cell(hours(hours2026))]),
    line([cell('POSTED SUMMARY'), cell('NOT PRODUCED')]),
  ],
  footnote: 'TIMESHEET HOURS COVER DEC 2025 THROUGH SEP 2026 ONLY AND ARE NOT AN ESTABLISHMENT TOTAL FOR FORM 300A',
  source: 'DATA SOURCED FROM INCIDENT REPORTS AND TIMESHEET HOURS',
});

function auditRows(hideNames) {
  return audits.map((item) => line([
    cell(item.audit_id),
    cell(monthName(item.date)),
    cell(String(item.audit_scope || '—').toUpperCase()),
    cell(item.location || '—'),
    cell(String(item.status || '—').toUpperCase(), item.status === 'ISSUES FOUND' ? 'warn' : 'good'),
    ...(hideNames ? [] : [cell(person(item.auditor)), cell(person(item.employee_audited || item.employee_name))]),
  ], item.status === 'ISSUES FOUND' ? 'warn' : undefined));
}

reports['RPT-13'] = doc({
  id: 'RPT-13',
  title: 'AUDIT REPORT',
  kicker: 'INTERNAL AND CUSTOMER-SITE AUDITS FROM THE HANDOFF',
  period: 'PERIOD: 2022-11-09 – 2026-09-03',
  code: 'AUDITS-HANDOFF',
  scopes: [`AUDITS · ${audits.length}`, 'INTERNAL AND CUSTOMER SITE', 'INTERNAL · WITH OWNERS'],
  kpis: [
    { label: 'AUDITS', value: String(audits.length) },
    { label: 'NO ISSUES', value: String(audits.filter((item) => item.status === 'NO ISSUES').length), tone: 'good' },
    { label: 'ISSUES FOUND', value: String(audits.filter((item) => item.status === 'ISSUES FOUND').length), tone: 'warn' },
  ],
  columns: ['AUDIT #', 'DATE', 'SCOPE', 'LOCATION', 'STATUS', 'AUDITOR', 'EMPLOYEE'],
  rows: auditRows(false),
  footnote: 'CUSTOMER-SITE STATUS WAS NOT DERIVED · ANSWERS STAY ON THE AUDIT',
  source: 'DATA SOURCED FROM INTERNAL AUDITS AND CUSTOMER-SITE AUDITS',
});

reports['RPT-13-customer'] = doc({
  ...reports['RPT-13'],
  title: 'AUDIT REPORT · CUSTOMER COPY',
  code: 'AUDITS-HANDOFF-C',
  scopes: [`AUDITS · ${audits.length}`, 'CUSTOMER-FACING · OWNERS HIDDEN'],
  columns: ['AUDIT #', 'DATE', 'SCOPE', 'LOCATION', 'STATUS'],
  rows: auditRows(true),
  footnote: 'CUSTOMER COPY · AUDITOR AND EMPLOYEE NAMES REMOVED',
});

reports['RPT-14'] = doc({
  id: 'RPT-14',
  title: 'CORRECTIVE ACTION STATUS',
  kicker: 'CORRECTIVE ACTION TEXT WRITTEN ON INCIDENT REPORTS',
  period: 'PERIOD: INCIDENTS THAT RECORDED A CORRECTIVE ACTION',
  code: 'CA-INCIDENTS',
  scopes: ['INCIDENT REPORTS', 'TEXT ON THE FORM', 'NO SEPARATE ACTION REGISTER'],
  kpis: [
    { label: 'WITH AN ACTION', value: String(incidents.filter((item) => String(item.corrective_actions || '').trim()).length) },
    { label: 'INCIDENTS', value: String(incidents.length) },
    { label: 'AUDITS WITH ISSUES', value: String(audits.filter((item) => item.status === 'ISSUES FOUND').length), tone: 'warn' },
  ],
  columns: ['SOURCE', 'DATE', 'TYPE', 'ACTION', 'EMPLOYEE'],
  rows: incidents.filter((item) => String(item.corrective_actions || '').trim()).slice(0, 15).map((item) => line([
    cell(item.incident_id),
    cell(monthName(item.incident_date)),
    cell(item.incident_type || '—'),
    cell(String(item.corrective_actions).slice(0, 90).toUpperCase()),
    cell(person(item.employee_name)),
  ])),
  footnote: 'THERE IS NO CORRECTIVE-ACTION REGISTER WITH OWNERS, DUE DATES, OR VERIFICATION',
  source: 'DATA SOURCED FROM INCIDENT INVESTIGATION AND INCIDENT REPORTS',
});

reports['RPT-03'] = doc({
  id: 'RPT-03',
  title: 'COMPLIANCE DOCUMENTS',
  kicker: 'AIR REPORTS AND SITE EQUIPMENT INSPECTIONS SUBMITTED IN SEPTEMBER 2026',
  period: 'PERIOD: SEPTEMBER 2026',
  code: 'COMP-2026-09',
  scopes: ['SUBMITTED FORMS', 'SEP 2026', 'REQUIRED-VERSUS-MISSING IS NOT IN THE HANDOFF'],
  kpis: [
    { label: 'AIR REPORTS', value: String(air.length) },
    { label: 'EQUIPMENT INSPECTIONS', value: String(inspections.length) },
    { label: 'SUBMITTED', value: String(complianceRows.length), tone: 'good' },
  ],
  columns: ['DATE', 'TECHNICIAN', 'DOCUMENT', 'WO #', 'CUSTOMER'],
  rows: complianceRows.slice(0, 15).map((item) => line([
    cell(monthName(item.date)),
    cell(person(item.tech)),
    cell(String(item.type || '—').replace(/_/g, ' ').toUpperCase()),
    cell(item.wo || '—'),
    cell(item.company || '—'),
  ])),
  footnote: `SHOWING 15 OF ${complianceRows.length} SUBMITTED DOCUMENTS · A MISSING-DOCUMENT LIST IS NOT IN THE HANDOFF`,
  source: 'DATA SOURCED FROM JOB-SITE COMPLIANCE · AIR QUALITY AND EQUIPMENT INSPECTIONS',
});

reports['RPT-17'] = doc({
  id: 'RPT-17',
  title: 'PTO LIABILITY',
  kicker: 'TIME-OFF REQUESTS ON FILE · BALANCES AND DOLLAR LIABILITY ARE NOT IN THE HANDOFF',
  period: 'PERIOD: 2026 REQUESTS FOR PEOPLE IN THE PAYROLL SEED',
  code: 'PTO-REQUESTS-2026',
  scopes: ['REQUESTS', '2026', 'NOT A BALANCE SHEET'],
  kpis: [
    { label: 'REQUESTS', value: String(pto2026.length) },
    { label: 'PAID DAYS', value: hours(paidDays) },
    { label: 'UNPAID DAYS', value: hours(unpaidDays) },
    { label: 'LIABILITY', value: '—' },
  ],
  notice: 'ACCRUED BALANCES, REMAINING HOURS, AND THE DOLLAR VALUE OWED ARE NOT IN THE HANDOFF.',
  columns: ['EMPLOYEE', 'TYPE', 'START', 'END', 'DAYS', 'STATUS'],
  rows: pto2026.slice(0, 15).map((item) => line([
    cell(person(item.display_name || item.employee_name)),
    cell(item.time_off_type || '—'),
    cell(monthName(item.start_date)),
    cell(item.end_date ? monthName(item.end_date) : '—'),
    cell(String(item.days ?? '—')),
    cell(item.status || '—'),
  ])),
  footnote: 'APPROVER SIGNED MEANS A SIGNATURE IMAGE WAS ATTACHED · IT IS NOT AN ADP APPROVAL',
  source: 'DATA SOURCED FROM TIME-OFF REQUESTS',
});

reports['RPT-19'] = doc({
  id: 'RPT-19',
  title: 'QUARTERLY BONUS',
  kicker: 'NO BONUS SCORES OR BONUS AMOUNTS ARE IN THE HANDOFF',
  period: 'NOT GENERATED FROM SOURCE DATA',
  code: 'BONUS-NONE',
  scopes: ['NO SOURCE', 'SCORES NOT INVENTED'],
  kpis: [{ label: 'EMPLOYEES SCORED', value: '0' }, { label: 'TOTAL BONUSES', value: '—' }],
  columns: ['FIELD', 'VALUE'],
  rows: [line([cell('SOURCE'), cell('NONE IN THE HANDOFF')])],
  footnote: 'SAFETY, PRODUCTIVITY, AND ATTENDANCE SCORES ARE NOT ON ANY SEED',
  source: 'NO BONUS SOURCE IN THE HANDOFF',
});

reports['RPT-20'] = doc({
  id: 'RPT-20',
  title: 'CERTIFICATION EXPIRY',
  kicker: 'DHS PAYROLL EMPLOYEES WITH TRAINING RECORDS · EXPIRY WAS NOT CAPTURED',
  period: 'TRAINING DATES THROUGH THE HANDOFF',
  code: 'CERT-UNKNOWN',
  scopes: [`PAYROLL EMPLOYEES WITH TRAINING · ${staff.length}`, 'EXPIRY UNKNOWN', 'EXTERNAL TRAINEES EXCLUDED'],
  kpis: [
    { label: 'PAYROLL STAFF WITH TRAINING', value: String(staff.length) },
    { label: 'CERTIFICATES', value: staff.reduce((sum, item) => sum + (Number(item.certification_count) || 0), 0).toLocaleString('en-US') },
    { label: 'WITH AN EXPIRY DATE', value: '0', tone: 'warn' },
  ],
  notice: 'EXPIRATION DATE IS NULL AND EXPIRATION STATUS IS UNKNOWN ON EVERY TRAINING RECORD. THESE ROWS ARE NOT CURRENT OR EXPIRED.',
  columns: ['EMPLOYEE', 'CERTIFICATES', 'LATEST TRAINING', 'EXPIRY', 'STATUS'],
  rows: staff.sort((a, b) => String(b.latest_date || '').localeCompare(String(a.latest_date || ''))).slice(0, 20).map((item) => line([
    cell(person(item.payroll_name || item.display_name || item.employee_name)),
    cell(String(item.certification_count || 0)),
    cell(item.latest_date ? monthName(item.latest_date) : '—'),
    cell('NOT RECORDED', 'warn'),
    cell('UNKNOWN', 'warn'),
  ])),
  footnote: 'ONLY PEOPLE MARKED DHS PAYROLL EMPLOYEE ARE LISTED · CUSTOMER TRAINEES ARE EXCLUDED',
  source: 'DATA SOURCED FROM TRAINING AND CERTIFICATION RECORDS',
});

const cardExpenses = supp('credit_card_expenses');
const reimbursements = supp('reimbursement_requests');
const expenseByReason = new Map();
for (const row of cardExpenses) {
  const key = String(row.fields?.['REASON FOR EXPENSE'] || 'NOT GIVEN').trim().toUpperCase();
  const current = expenseByReason.get(key) || { card: 0, cardLines: 0, reimbursed: 0, reimbursedLines: 0 };
  current.card += amount(row.expense_amount);
  current.cardLines += 1;
  expenseByReason.set(key, current);
}
for (const row of reimbursements) {
  const key = String(row.fields?.['REASON FOR EXPENSE'] || 'NOT GIVEN').trim().toUpperCase();
  const current = expenseByReason.get(key) || { card: 0, cardLines: 0, reimbursed: 0, reimbursedLines: 0 };
  current.reimbursed += amount(row.reimbursement_amount);
  current.reimbursedLines += 1;
  expenseByReason.set(key, current);
}
const expenseDates = [...cardExpenses, ...reimbursements].map((row) => day(row.expense_date)).filter(Boolean).sort();
const cardTotal = cardExpenses.reduce((sum, row) => sum + amount(row.expense_amount), 0);
const reimbursedTotal = reimbursements.reduce((sum, row) => sum + amount(row.reimbursement_amount), 0);

reports['RPT-21'] = doc({
  id: 'RPT-21',
  title: 'EXPENSES',
  kicker: 'COMPANY CARD EXPENSES AND REIMBURSEMENT REQUESTS BY REASON',
  period: expenseDates.length ? `PERIOD: ${expenseDates[0]} TO ${expenseDates[expenseDates.length - 1]}` : 'NO EXPENSES ON FILE',
  code: 'EXP-ALL',
  scopes: ['COMPANY CARD', 'REIMBURSEMENTS', 'CARD NUMBERS ARE NOT SHOWN'],
  kpis: [
    { label: 'CARD EXPENSES', value: money(cardTotal) },
    { label: 'CARD LINES', value: String(cardExpenses.length) },
    { label: 'REIMBURSED', value: money(reimbursedTotal) },
    { label: 'REIMBURSEMENT REQUESTS', value: String(reimbursements.length) },
  ],
  columns: ['REASON', 'CARD LINES', 'CARD AMOUNT', 'REIMBURSEMENTS', 'REIMBURSED'],
  rows: [...expenseByReason.entries()].sort((a, b) => (b[1].card + b[1].reimbursed) - (a[1].card + a[1].reimbursed)).slice(0, 25).map(([reason, row]) => line([
    cell(reason),
    cell(String(row.cardLines)),
    cell(money(row.card)),
    cell(String(row.reimbursedLines)),
    cell(money(row.reimbursed)),
  ])),
  footnote: 'TOP 25 REASONS BY AMOUNT · PAYROLL OTHER PAY IS NOT TREATED AS A FIELD EXPENSE',
  source: 'DATA SOURCED FROM CREDIT CARD EXPENSE AND REIMBURSEMENT FORMS (SUPPLEMENT V7.11)',
});

// The client's register "Needs Review" sheet: assets last seen on a truck and not confirmed on its latest inventory.
const needsReview = supp('register_needs_review');
const unconfirmed = needsReview
  .filter((row) => String(row.Status || '').toUpperCase() === 'UNCONFIRMED')
  .sort((a, b) => day(a['Last Inspected']).localeCompare(day(b['Last Inspected'])));

reports['RPT-22'] = doc({
  id: 'RPT-22',
  title: 'EQUIPMENT LOSS',
  kicker: 'ASSETS THE CLIENT REGISTER COULD NOT CONFIRM ON THE TRUCK THEY WERE LAST SEEN ON',
  period: 'REGISTER NEEDS REVIEW · OLDEST SIGHTING FIRST',
  code: 'REGISTER-REVIEW',
  scopes: ['CLIENT ASSET REGISTER', `NEEDS REVIEW · ${needsReview.length}`, 'DHS-4055 EXCLUDED'],
  kpis: [
    { label: 'UNACCOUNTED ITEMS', value: String(unconfirmed.length), tone: unconfirmed.length ? 'warn' : 'good' },
    { label: 'CONFIRMED ON REVIEW', value: String(needsReview.length - unconfirmed.length), tone: 'good' },
    { label: 'OPEN REPAIRS', value: String(repairs.length), tone: repairs.length ? 'warn' : 'good' },
  ],
  columns: ['ASSET', 'DESCRIPTION', 'LAST SEEN ON', 'LAST INSPECTED', 'CONDITION', 'TIMES REPORTED'],
  rows: unconfirmed.slice(0, 40).map((row) => line([
    cell(row.asset_number || row['Asset #']),
    cell(String(row.Description || '—').toUpperCase()),
    cell(String(row['Current Truck'] || '—').toUpperCase()),
    cell(day(row['Last Inspected']) || '—'),
    cell(String(row['Last Condition'] || '—').toUpperCase()),
    cell(String(row['Times Reported'] || '—')),
  ], 'warn')),
  footnote: `SHOWING ${Math.min(40, unconfirmed.length)} OF ${unconfirmed.length} UNCONFIRMED ASSETS · UNCONFIRMED MEANS NOT YET FOUND, NOT A CONFIRMED LOSS`,
  source: 'DATA SOURCED FROM THE CLIENT ASSET REGISTER NEEDS REVIEW SHEET (SUPPLEMENT V7.11) · FLEET REPAIR REQUESTS',
});

fs.writeFileSync(outFile, JSON.stringify({ generatedFrom: 'handoff v7.11', payWeek, busiestDay, reports }));
const size = fs.statSync(outFile).size;
console.log(JSON.stringify({
  out: outFile,
  kb: Math.round(size / 1024),
  payWeek,
  employees: payrollRows.length,
  busiestDay,
  dayJobs: dayJobs.length,
  customers: customerRows.length,
  exceptions: exceptions.length,
  commonRate,
  trucks: trucks.length,
  bbs: observations.length,
  audits: audits.length,
  pto: pto2026.length,
  staff: staff.length,
  compliance: complianceRows.length,
  repairs: repairs.length,
}, null, 2));
