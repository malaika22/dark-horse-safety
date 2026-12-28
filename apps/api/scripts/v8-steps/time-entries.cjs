/**
 * Handoff time entries, corrected from dhs_timesheet_entries_seed.json (the loaders read it with a few losses):
 *  - importKey: each loaded row gets its seed entry_id (the links loader's "HANDOFF-GAP|<entry_id>" admin note moves here);
 *  - work date: rows that give only a weekday (day_slot) go on that weekday of their pay week, not on the week start;
 *  - hours: the client's 2 decimals (the column was rounded to 1);
 *  - VACATION / HOLIDAY / SICK / OFFICE time types (loaded as REGULAR) become NON_BILLABLE with the type as the reason;
 *  - a WO field that holds no WO ("Na", "X", "OFFICE", ".", "'-") is not billable;
 *  - the client's qa_flags are kept on the row;
 *  - an xlsx row that repeats another entry (same tech, day and hours) is marked duplicateOfId, so it is not counted twice;
 *  - cycle label: the pay cycle the work date falls in (not "HANDOFF" or "YYYY-00");
 *  - mobile clock-ins made before the yard-clock fix (#86) saved UTC clock times and the UTC day: moved to Texas time.
 * Rows an admin has corrected keep their hours and billable flag. Idempotent; deletes nothing. `run(prisma)` returns counts.
 */
const fs = require('fs');
const path = require('path');

const SEED = path.join(__dirname, '..', '..', 'data', 'handoff', 'seeds', 'dhs_timesheet_entries_seed.json');
const DAYS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
const OFF_TYPES = new Set(['VACATION', 'HOLIDAY', 'SICK', 'OFFICE']);
const NOT_A_WO = /^(na|n\/a|n|x|h|off|office|holiday|yard|\.+|'?-+)$/i;

const ymd = (value) => /^\d{4}-\d{2}-\d{2}/.exec(String(value || ''))?.[0] ?? null;

/** The yard day a seed row was worked: its work_date, else its day_slot inside the pay week, else the week start. */
function workDay(row) {
  const date = ymd(row.work_date);
  if (date) return date;
  const start = ymd(row.pay_week_start);
  if (!start) return null;
  const want = DAYS.indexOf(String(row.day_slot || '').toUpperCase());
  if (want < 0) return start;
  const d = new Date(`${start}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + ((want - d.getUTCDay() + 7) % 7));
  return d.toISOString().slice(0, 10);
}

/** Same mapping load-handoff.cjs used, to find the rows it made. */
function loadedCategory(value) {
  const text = String(value || '').toUpperCase();
  if (text.includes('OVER') || text.includes('OT')) return 'OVERTIME';
  if (text.includes('NON')) return 'NON_BILLABLE';
  if (text.includes('TRAIN')) return 'ON_JOB_TRAINING';
  return 'REGULAR';
}

const loadedDay = (row) => ymd(row.work_date) || ymd(row.pay_week_start);
// The 1-decimal column holds 14.45 as 14.5 (half up) or 14.4 (the float's binary value): both are tried.
const tenthsCandidates = (hours) => {
  const n = Number(hours || 0);
  return [...new Set([Math.round(Math.round(n * 100) / 10), Math.round(Number(n.toFixed(1)) * 10)])];
};
const matchKey = (employeeId, day, clockIn, clockOut, tenths, category) =>
  [employeeId, day, clockIn || '', clockOut || '', tenths, category].join('|');

/** UPDATE "TimeEntry" by id from text arrays, cast per column; only rows whose values differ. */
async function update(prisma, rows, columns) {
  const names = Object.keys(columns);
  let changed = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const params = [chunk.map((r) => r.id), ...names.map((c) => chunk.map((r) => (r[c] == null ? null : Array.isArray(r[c]) ? JSON.stringify(r[c]) : String(r[c]))))];
    const cast = (c, n) => (columns[c] === 'text[]' ? `ARRAY(SELECT jsonb_array_elements_text(v.c${n}::jsonb))` : `v.c${n}::${columns[c]}`);
    changed += await prisma.$executeRawUnsafe(
      `UPDATE "TimeEntry" t SET ${names.map((c, n) => `"${c}" = ${cast(c, n)}`).join(', ')}, "updatedAt" = now()
       FROM unnest(${params.map((_, n) => `$${n + 1}::text[]`).join(', ')}) AS v(id, ${names.map((_, n) => `c${n}`).join(', ')})
       WHERE t.id = v.id AND (${names.map((c, n) => `t."${c}" IS DISTINCT FROM ${cast(c, n)}`).join(' OR ')})`,
      ...params,
    );
  }
  return changed;
}

const YARD_TZ = 'America/Chicago';
// Mobile entries made after this were written in yard time; the UTC test in mobileToYard guards the margin.
const YARD_CLOCK_FIX = new Date('2026-12-29T00:00:00Z');
const clock = (d, timeZone) => d.toLocaleTimeString('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** Mobile clock-in/out strings still on the UTC clock of their own history event, moved to the yard clock and day. */
async function mobileToYard(prisma) {
  const rows = await prisma.timeEntry.findMany({
    where: { source: 'MOBILE', createdAt: { lt: YARD_CLOCK_FIX } },
    select: { id: true, workDate: true, clockIn: true, clockOut: true, editHistory: true },
  });
  let changed = 0;
  for (const t of rows) {
    const history = Array.isArray(t.editHistory) ? t.editHistory : [];
    const at = (what) => {
      const d = new Date(history.find((h) => h && h.what === what)?.at ?? NaN);
      return Number.isNaN(d.getTime()) ? null : d;
    };
    const data = {};
    const inAt = at('Clocked in (mobile)');
    const outAt = at('Clocked out (mobile)');
    // Only a value that still equals the UTC clock of its event (UTC and yard clocks never agree).
    if (inAt && t.clockIn === clock(inAt, 'UTC')) {
      data.clockIn = clock(inAt, YARD_TZ);
      const day = inAt.toLocaleDateString('en-CA', { timeZone: YARD_TZ });
      if (t.workDate.toISOString().slice(0, 10) !== day) data.workDate = new Date(`${day}T00:00:00.000Z`);
    }
    if (outAt && t.clockOut === clock(outAt, 'UTC')) data.clockOut = clock(outAt, YARD_TZ);
    if (!Object.keys(data).length) continue;
    await prisma.timeEntry.update({ where: { id: t.id }, data });
    changed++;
  }
  return changed;
}

async function run(prisma) {
  const counts = { mobileClocksMovedToYard: await mobileToYard(prisma) };
  if (!fs.existsSync(SEED)) return { ...counts, skipped: 'no timesheet seed' };
  const seed = JSON.parse(fs.readFileSync(SEED, 'utf8'));
  const byKey = new Map(seed.map((r) => [r.entry_id, r]));

  // 1. The links loader's gap rows carry their entry_id in the admin note.
  counts.gapKeysMoved = await prisma.$executeRaw`
    UPDATE "TimeEntry" SET "importKey" = substring("adminNote" from 'HANDOFF-GAP\\|(.*)$'), "adminNote" = NULL, "updatedAt" = now()
    WHERE "adminNote" LIKE 'HANDOFF-GAP|%' AND "importKey" IS NULL`;

  // 2. load-handoff.cjs rows: matched by tech, loaded day, clock times, hours and category, one seed row each.
  const employees = await prisma.employee.findMany({ where: { code: { startsWith: 'PAY-' } }, select: { id: true, displayName: true } });
  const employeeIds = new Map(employees.map((e) => [e.displayName, e.id]));
  const keyed = await prisma.timeEntry.findMany({ where: { importKey: { not: null } }, select: { importKey: true } });
  const taken = new Set(keyed.map((r) => r.importKey));
  const waiting = new Map();
  for (const r of seed) {
    const employeeId = r.employee_key ? employeeIds.get(r.employee_key) : null;
    if (!employeeId || taken.has(r.entry_id)) continue;
    for (const tenths of tenthsCandidates(r.total_hours)) {
      const key = matchKey(employeeId, loadedDay(r), r.clock_in, r.clock_out, tenths, loadedCategory(r.time_type));
      waiting.set(key, [...(waiting.get(key) ?? []), r.entry_id]);
    }
  }
  const loose = await prisma.timeEntry.findMany({
    where: { importKey: null, jobSiteLabel: 'HANDOFF', source: 'IMPORTED' },
    select: { id: true, employeeId: true, workDate: true, clockIn: true, clockOut: true, hours: true, category: true },
  });
  const keys = [];
  for (const t of loose) {
    const list = waiting.get(matchKey(t.employeeId, t.workDate.toISOString().slice(0, 10), t.clockIn, t.clockOut, Math.round(Number(t.hours) * 10), t.category)) ?? [];
    const entryId = list.find((id) => !taken.has(id));
    if (entryId) {
      taken.add(entryId);
      keys.push({ id: t.id, importKey: entryId });
    }
  }
  counts.rowKeysSet = await update(prisma, keys, { importKey: 'text' });
  counts.rowsLeftUnmatched = loose.length - keys.length;

  // 3. Values from the seed row.
  const rows = await prisma.timeEntry.findMany({
    where: { importKey: { not: null } },
    select: { id: true, importKey: true, source: true, workDate: true, hours: true, category: true, nonBillableReason: true, billable: true, workOrderCode: true },
  });
  const fixes = [];
  for (const t of rows) {
    const r = byKey.get(t.importKey);
    if (!r) continue;
    const type = String(r.time_type || '').toUpperCase();
    const imported = t.source === 'IMPORTED';
    const off = OFF_TYPES.has(type) && t.category === 'REGULAR';
    const raw = String(r.wo_number || '').trim();
    fixes.push({
      id: t.id,
      workDate: workDay(r) ?? t.workDate.toISOString().slice(0, 10),
      hours: imported && r.total_hours != null ? Number(r.total_hours).toFixed(2) : String(t.hours),
      category: off ? 'NON_BILLABLE' : t.category,
      nonBillableReason: off && !t.nonBillableReason ? type : t.nonBillableReason,
      billable: imported && t.billable && NOT_A_WO.test(raw) ? 'false' : String(t.billable),
      importFlags: r.qa_flags || [],
    });
  }
  counts.seedValuesFixed = await update(prisma, fixes, {
    workDate: 'date',
    hours: 'numeric',
    category: '"TimeEntryCategory"',
    nonBillableReason: 'text',
    billable: 'boolean',
    importFlags: 'text[]',
  });

  // 4. An xlsx row that repeats an entry from the weekly sheets (same tech, day, hours) is kept but counted once.
  const sameEntry = (d) => `w."employeeId" = ${d}."employeeId" AND w."workDate" = ${d}."workDate" AND w.hours = ${d}.hours
    AND w."archivedAt" IS NULL AND w."importKey" IS NOT NULL AND w."importKey" NOT LIKE '%.xlsx#%'`;
  counts.duplicatesMarked = await prisma.$executeRawUnsafe(`
    UPDATE "TimeEntry" d SET "duplicateOfId" = (SELECT min(w.id) FROM "TimeEntry" w WHERE ${sameEntry('d')}), "updatedAt" = now()
    WHERE d."importKey" LIKE '%.xlsx#%' AND d."duplicateOfId" IS NULL AND d."archivedAt" IS NULL
      AND EXISTS (SELECT 1 FROM "TimeEntry" w WHERE ${sameEntry('d')})`);

  // 5. Cycle label = the pay cycle the work date falls in; none set up for that day = no label.
  counts.cycleLabelsSet = await prisma.$executeRaw`
    UPDATE "TimeEntry" t SET "cycleLabel" = c.code, "updatedAt" = now()
    FROM "PayCycle" c
    WHERE t."workDate" BETWEEN c."startDate" AND c."endDate" AND t."cycleLabel" IS DISTINCT FROM c.code`;
  counts.cycleLabelsCleared = await prisma.$executeRaw`
    UPDATE "TimeEntry" t SET "cycleLabel" = '', "updatedAt" = now()
    WHERE (t."cycleLabel" = 'HANDOFF' OR t."cycleLabel" ~ '^[0-9]{4}-00$' OR t."cycleLabel" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
      AND NOT EXISTS (SELECT 1 FROM "PayCycle" c WHERE t."workDate" BETWEEN c."startDate" AND c."endDate")`;
  return counts;
}

module.exports = { run, workDay, mobileToYard };
