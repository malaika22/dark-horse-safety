import { daysUntil } from '../common/fleet.util';
import { checkoutBlocks, type FleetAssetRow } from './assets.service';

/**
 * What the asset page says about one asset, worked out from the row the shared readiness rule made (AssetsService.catalog)
 * and the records that row was made from. Nothing here decides a status of its own.
 */

/** Dates are ISO text; a plain "YYYY-MM-DD" is a day without a time. */
export type AssetFacts = {
  row: Pick<FleetAssetRow, 'status' | 'statusTone' | 'exceptions'>;
  /** The latest inspection: the one the rule read. */
  inspection: {
    id: string;
    date: string | null;
    form: string;
    result: string;
    /** The client's own word for the result (GOOD, FAIR, OUT OF SERVICE). */
    clientResult: string | null;
    finding: string | null;
    outOfService: boolean;
    person: string | null;
  } | null;
  /** The latest calibration: the one the rule read. */
  calibration: {
    code: string;
    last: string | null;
    due: string | null;
    result: string;
    outOfService: boolean;
    frequencyDays: number | null;
    person: string | null;
  } | null;
  openRepairs: Array<{ id: string; code: string; issue: string; date: string }>;
  repairsOnFile: number;
  /** An open case on Unaccounted Equipment. `unconfirmed`: only the client's register raised it, nobody reported it missing. */
  missing: { date: string; truck: string | null; person: string | null; unconfirmed: boolean; lastInventory: string | null } | null;
  register: { condition: string | null; lastInspected: string | null; reviewNotes: string | null; person: string | null } | null;
  /** What someone set in the app. The note is the reason written when it was taken out of service or retired. */
  app: { status: string; condition: string; note: { text: string; at: string } | null };
  checkout: { to: string; since: string; due: string };
  /** The client's last rental form checked it out and nothing says it came back (the Checkout screen's rule). */
  rentalOut: { date: string; number: string; href: string | null } | null;
  home: string | null;
  /** The truck the last form that names one saw it on. */
  seen: { truck: string; date: string; form: string } | null;
  stock: { quantity: number; minimum: number } | null;
  code: string;
};

export type AssetReason = {
  key: string;
  title: string;
  /** What was found, in the record's own words. */
  found: string | null;
  date: string | null;
  person: string | null;
  source: string;
  href: string | null;
  /** `block`: it can't be used until this is cleared. `warn`: someone should look at it. */
  effect: 'block' | 'warn';
};

export type AssetCheck = {
  key: string;
  label: string;
  state: 'pass' | 'warn' | 'fail' | 'none';
  answer: string;
  detail: string | null;
  date: string | null;
  person: string | null;
  source: string;
  href: string | null;
  /** The tab of the asset page that holds the records, when there is no single record to open. */
  tab?: string;
};

export type AssetEvent = {
  id: string;
  kind: 'REPAIR' | 'MOVE' | 'CHECKOUT' | 'CALIBRATION' | 'INSPECTION' | 'JOB';
  title: string;
  detail: string | null;
  date: string;
  person: string | null;
  result: { label: string; state: AssetCheck['state'] } | null;
  href: string | null;
};

const REGISTER = 'Client asset register';
const day = (value: string | null | undefined) => (value ?? '').slice(0, 10);
const words = (value: string) => value.replace(/_/g, ' ').toLowerCase();
const capital = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const isOut = (condition: string | null | undefined) => (condition ?? '').trim().toUpperCase() === 'OUT OF SERVICE';
export const missingHref = (code: string) => `/fleet/assets?tab=missing&q=${encodeURIComponent(code)}`;
export const inspectionHref = (id: string) => `/fleet/inspections/${id}`;
export const calibrationHref = (code: string) => `/fleet/calibration/${encodeURIComponent(code)}`;
export const repairHref = (id: string) => `/fleet/repair-requests/${id}`;

/** The rule's status in words. The rule files a missing asset under "checked out"; this page says what it is. */
export function assetStatus(facts: Pick<AssetFacts, 'row' | 'app'>) {
  const { row, app } = facts;
  if (app.status === 'RETIRED') return { key: 'RETIRED', label: 'Retired', tone: 'danger' };
  if (row.status === 'CHECKED_OUT' && row.exceptions.includes('MISSING')) return { key: 'MISSING', label: 'Missing', tone: 'danger' };
  if (row.status === 'NEEDS_REVIEW' && row.exceptions[0] === 'UNCONFIRMED') return { key: 'UNCONFIRMED', label: 'Not confirmed', tone: 'warning' };
  return { key: row.status, label: capital(words(row.status)), tone: row.status === 'CHECKED_OUT' ? 'info' : row.statusTone };
}

export function calibrationOverdue(calibration: AssetFacts['calibration'], now = new Date()) {
  const left = calibration?.due ? daysUntil(new Date(calibration.due), now) : null;
  return left != null && left < 0;
}

/** Where the due date comes from: none of the client's forms gives one. */
export function dueBasis(calibration: NonNullable<AssetFacts['calibration']>) {
  const { last, due, frequencyDays, code } = calibration;
  if (!due) return 'No form or calibration record gives a due date';
  const gap = last ? Math.round((Date.parse(day(due)) - Date.parse(day(last))) / 86_400_000) : null;
  if (!frequencyDays || gap !== frequencyDays) return 'Due date on the calibration record';
  return code.startsWith('CAL-H-')
    ? `Due date worked out: last calibration plus the usual ${frequencyDays} days. No form gives one`
    : `Due date worked out: last calibration plus ${frequencyDays} days`;
}

/** The register has no page of its own: the inspection filed the day the register names, when that is the latest one. */
const registerHref = ({ register, inspection }: AssetFacts) =>
  register?.lastInspected && inspection && day(register.lastInspected) === day(inspection.date) ? inspectionHref(inspection.id) : null;

/** Everything on file that says "out of service": the register or the app's condition, the latest inspection, the app's status. */
function outOfServiceCauses(facts: AssetFacts): AssetReason[] {
  const { app, register, inspection } = facts;
  const causes: AssetReason[] = [];
  if (app.status === 'OUT OF SERVICE' || app.status === 'RETIRED') {
    causes.push({
      key: 'APP_STATUS',
      title: app.status === 'RETIRED' ? 'Retired in the app' : 'Marked out of service in the app',
      found: app.note?.text ?? 'No reason written',
      date: app.note?.at || null,
      person: null,
      source: 'Asset record',
      href: null,
      effect: 'block',
    });
  }
  // A condition set in the app replaces the register's, as in the rule.
  if (app.condition) {
    if (isOut(app.condition)) {
      causes.push({ key: 'CONDITION', title: 'Condition set to "out of service" in the app', found: null, date: null, person: null, source: 'Asset record', href: null, effect: 'block' });
    }
  } else if (register && isOut(register.condition)) {
    causes.push({
      key: 'REGISTER',
      title: `${REGISTER}: last condition "out of service"`,
      found: register.reviewNotes,
      date: register.lastInspected,
      person: register.person,
      source: REGISTER,
      href: registerHref(facts),
      effect: 'block',
    });
  }
  if (inspection?.outOfService) {
    causes.push({
      key: 'INSPECTION',
      title: `${inspection.result === 'FAILED' ? 'Failed ' : ''}${inspection.form}: out of service`,
      found: inspection.finding ?? 'No finding recorded on the form',
      date: inspection.date,
      person: inspection.person,
      source: `Inspection form: ${inspection.form}`,
      href: inspectionHref(inspection.id),
      effect: 'block',
    });
  }
  return causes;
}

/** Why the asset is not ready: every exception the readiness rule raised, with the record that raised it. */
export function assetReasons(facts: AssetFacts, now = new Date()): AssetReason[] {
  const { row, inspection, calibration, missing, stock, code, seen } = facts;
  const has = (key: string) => row.exceptions.includes(key);
  const reasons: AssetReason[] = [];
  if (has('OUT_OF_SERVICE')) reasons.push(...outOfServiceCauses(facts));
  if (has('MISSING') && missing) {
    reasons.push({
      key: 'MISSING',
      title: missing.truck ? `Missing: last seen on ${missing.truck}` : 'Missing',
      found: seen && missing.truck && seen.truck !== missing.truck.toUpperCase()
        ? `It may be on ${seen.truck}: the ${words(seen.form)} of ${seen.date} lists it there`
        // Said once: the register's own line above already carries its note.
        : reasons.some((reason) => reason.key === 'REGISTER') ? null : (facts.register?.reviewNotes ?? null),
      date: missing.date,
      person: missing.person,
      source: 'Unaccounted equipment',
      href: missingHref(code),
      effect: 'block',
    });
  }
  if (has('UNCONFIRMED') && missing) {
    const elsewhere = seen && seen.truck !== missing.truck?.toUpperCase();
    reasons.push({
      key: 'UNCONFIRMED',
      title: 'Location not confirmed',
      found: [
        missing.truck && `It wasn't on ${missing.truck}'s last inventory${missing.lastInventory ? ` (${missing.lastInventory})` : ''}`,
        elsewhere && `The ${words(seen.form)} of ${seen.date} lists it on ${seen.truck}`,
      ].filter(Boolean).join('. ') || null,
      date: missing.date,
      person: missing.person,
      source: REGISTER,
      href: missingHref(code),
      effect: 'block',
    });
  }
  // One form that both failed and says "out of service" is one reason, not two.
  if (has('FAILED_INSPECTION') && inspection && !reasons.some((reason) => reason.key === 'INSPECTION')) {
    reasons.push({
      key: 'INSPECTION',
      title: `Failed ${inspection.form}`,
      found: inspection.finding ?? 'No finding recorded on the form',
      date: inspection.date,
      person: inspection.person,
      source: `Inspection form: ${inspection.form}`,
      href: inspectionHref(inspection.id),
      effect: 'block',
    });
  }
  if (has('CALIBRATION_FAILED') && calibration) {
    reasons.push({
      key: 'CALIBRATION_FAILED',
      title: calibration.result === 'FAILED' ? 'Failed its last calibration' : 'Calibration record marked out of service',
      found: null,
      date: calibration.last,
      person: calibration.person,
      source: 'Calibration record',
      href: calibrationHref(calibration.code),
      effect: 'block',
    });
  }
  if (has('CALIBRATION_EXPIRED') && calibration && calibrationOverdue(calibration, now)) {
    reasons.push({
      key: 'CALIBRATION_OVERDUE',
      title: 'Calibration overdue: a warning, it can still be checked out',
      found: dueBasis(calibration),
      date: calibration.due,
      person: null,
      source: 'Calibration record',
      href: calibrationHref(calibration.code),
      effect: 'warn',
    });
  }
  if (has('OPEN_REPAIR')) {
    for (const repair of facts.openRepairs) {
      reasons.push({ key: `REPAIR:${repair.id}`, title: 'Open repair', found: repair.issue, date: repair.date, person: null, source: `Repair request ${repair.code}`, href: repairHref(repair.id), effect: 'warn' });
    }
  }
  if (has('LOW_STOCK') && stock) {
    reasons.push({ key: 'LOW_STOCK', title: `Low stock: ${stock.quantity} on hand, the minimum is ${stock.minimum}`, found: null, date: null, person: null, source: 'Asset record', href: null, effect: 'warn' });
  }
  return reasons;
}

/** Why check-out would be refused (the check-out endpoint's own test), or null when it is open. */
export function checkoutOff({ row }: Pick<AssetFacts, 'row'>) {
  return checkoutBlocks(row.exceptions).join(', ') || null;
}

/** Each check the readiness rule makes, its answer, and the form, register or record that gave it. */
export function assetChecks(facts: AssetFacts, now = new Date()): AssetCheck[] {
  const { row, inspection, calibration, register, app, checkout, missing, rentalOut, stock } = facts;
  const checks: AssetCheck[] = [];

  if (!calibration) {
    checks.push({ key: 'calibration', label: 'Calibration', state: 'none', answer: 'Not recorded', detail: null, date: null, person: null, source: 'No calibration form names this asset', href: null });
  } else {
    const overdue = calibrationOverdue(calibration, now);
    const failed = calibration.result === 'FAILED';
    const out = !failed && calibration.outOfService;
    const done = calibration.result === 'NOT_DONE' ? 'result not recorded' : failed ? 'failed' : 'passed';
    checks.push({
      key: 'calibration',
      label: 'Calibration',
      state: failed || out ? 'fail' : overdue ? 'warn' : calibration.due ? 'pass' : 'none',
      answer: failed ? (overdue ? 'Failed, and overdue' : 'Failed') : out ? 'Marked out of service' : overdue ? 'Overdue' : calibration.due ? 'Current' : 'No recorded due date',
      detail: calibration.last ? `Last calibration ${done}` : null,
      date: calibration.last,
      person: calibration.person,
      source: `Calibration record. ${dueBasis(calibration)}`,
      href: calibrationHref(calibration.code),
    });
  }

  checks.push(
    inspection
      ? {
          key: 'inspection',
          label: 'Inspection',
          state: inspection.result === 'FAILED' ? 'fail' : inspection.result.startsWith('PASS') ? 'pass' : 'none',
          answer: inspectionAnswer(inspection.result),
          detail: inspection.clientResult ? `Marked "${words(inspection.clientResult)}"` : null,
          date: inspection.date,
          person: inspection.person,
          source: `Latest inspection: ${inspection.form}`,
          href: inspectionHref(inspection.id),
        }
      : { key: 'inspection', label: 'Inspection', state: 'none', answer: 'Not recorded', detail: null, date: null, person: null, source: 'No inspection form names this asset', href: null },
  );

  const repair = facts.openRepairs[0];
  checks.push({
    key: 'repair',
    label: 'Repair',
    state: repair ? 'warn' : 'pass',
    answer: repair ? (facts.openRepairs.length > 1 ? `${facts.openRepairs.length} open` : 'Open') : 'None open',
    detail: repair?.issue ?? null,
    date: repair?.date ?? null,
    person: null,
    source: repair ? `Repair request ${repair.code}` : `Repair requests (${facts.repairsOnFile} on record)`,
    href: repair ? repairHref(repair.id) : null,
    ...(!repair && facts.repairsOnFile ? { tab: 'repairs' } : {}),
  });

  const cause = outOfServiceCauses(facts)[0];
  const condition = app.condition || register?.condition;
  checks.push({
    key: 'service',
    label: 'In service',
    // Out with a person when a record already says "out of service": the rule keeps it as checked out.
    state: cause ? (row.exceptions.includes('OUT_OF_SERVICE') ? 'fail' : 'warn') : condition || inspection?.clientResult ? 'pass' : 'none',
    answer: cause ? 'Out of service' : condition ? `Condition: ${words(condition)}` : inspection?.clientResult ? 'Nothing says it is out of service' : 'Not recorded',
    detail: null,
    date: cause ? cause.date : app.condition ? null : register?.condition ? register.lastInspected : (inspection?.date ?? null),
    person: null,
    source: cause ? cause.source : app.condition ? 'Asset record' : register?.condition ? REGISTER : inspection ? `Latest inspection: ${inspection.form}` : 'Not in the client asset register',
    href: cause ? cause.href : app.condition ? null : register?.condition ? registerHref(facts) : inspection ? inspectionHref(inspection.id) : null,
  });

  const place = { key: 'checkout', label: 'Checkout', person: null };
  if (missing) {
    checks.push({ ...place, state: missing.unconfirmed ? 'warn' : 'fail', answer: missing.unconfirmed ? 'Location not confirmed' : 'Missing', detail: missing.truck ? `Last seen on ${missing.truck}` : null, date: missing.date, person: missing.person, source: missing.unconfirmed ? REGISTER : 'Missing or not confirmed', href: missingHref(facts.code) });
  } else if (checkout.to) {
    checks.push({ ...place, state: 'warn', answer: 'Checked out', detail: null, date: checkout.since || null, person: checkout.to, source: 'Check-out in the app', href: '/fleet/checkout' });
  } else if (rentalOut) {
    checks.push({ ...place, state: 'warn', answer: 'Out on the last rental form', detail: 'No return form after it', date: rentalOut.date, source: `Rental form ${rentalOut.number}`, href: rentalOut.href });
  } else {
    checks.push({ ...place, state: 'pass', answer: 'In', detail: facts.home ? `On ${facts.home}` : null, date: null, source: 'Asset record: not checked out, no open missing case', href: null });
  }

  if (stock) {
    const low = stock.quantity < stock.minimum;
    checks.push({ key: 'stock', label: 'Stock', state: low ? 'fail' : 'pass', answer: `${stock.quantity} on hand`, detail: `Minimum ${stock.minimum}`, date: null, person: null, source: 'Asset record', href: null });
  }
  return checks;
}

export const inspectionAnswer = (result: string) =>
  result === 'FAILED' ? 'Failed' : result === 'PASS' ? 'Passed' : result === 'PASS_WITH_FINDINGS' ? 'Passed with findings' : 'No result on the form';

export const resultState = (result: string): AssetCheck['state'] => (result === 'FAILED' ? 'fail' : result.startsWith('PASS') ? 'pass' : 'none');

/** On one day the rarer event reads first. */
const KIND_ORDER: AssetEvent['kind'][] = ['REPAIR', 'MOVE', 'CHECKOUT', 'CALIBRATION', 'INSPECTION', 'JOB'];

/** The newest events of every kind in one list; nothing dated after today. */
export function latestEvents(events: AssetEvent[], today: string, count = 5) {
  return events
    .filter((event) => event.date && day(event.date) <= today)
    .sort((a, b) => day(b.date).localeCompare(day(a.date)) || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
    .slice(0, count);
}

export type Sighting = { date: string; truck: string; form: string; number: string };

/** The forms that name the truck the asset was on, newest first (the client's inspection_history). */
export const sightings = (history: unknown): Sighting[] =>
  rows(history)
    .map((line) => ({ date: day(str(line.date)), truck: str(line.on_truck).toUpperCase(), form: str(line.source_form), number: str(line.submission_number) }))
    .filter((line) => line.date && line.truck)
    .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));

/**
 * Where the asset is and since when. `home` is the truck it is listed on; the last form that names a truck, or a later
 * move made in the app, says where it was really seen. The two can differ.
 */
export function whereabouts(home: string | null, seen: Sighting[], moved: { to: string; date: string } | null) {
  const last = seen[0];
  if (moved && (!last || day(moved.date) >= last.date)) {
    return { listed: home, seenOn: moved.to, since: moved.date, last: null, times: 0, differs: Boolean(home && moved.to && home.toUpperCase() !== moved.to.toUpperCase()) };
  }
  if (!last) return home ? { listed: home, seenOn: null, since: null, last: null, times: 0, differs: false } : null;
  const left = seen.findIndex((line) => line.truck !== last.truck);
  const run = left < 0 ? seen : seen.slice(0, left);
  return {
    listed: home,
    seenOn: last.truck,
    since: run[run.length - 1].date,
    last: { date: last.date, form: last.form, number: last.number },
    times: new Set(run.map((line) => line.number || line.date)).size,
    differs: Boolean(home && home.toUpperCase() !== last.truck),
  };
}

type InspectionLine = { inspectedAt: Date | null; result: string; inspectorName: string | null };

/** Every inspection added up: by result, by year (newest first), and the people who last filled one in. `lines` come newest first. */
export function inspectionHistory(lines: InspectionLine[]) {
  const results: Record<string, number> = {};
  const years = new Map<string, { year: string; passed: number; failed: number; other: number }>();
  const people = new Map<string, { person: string; date: string | null; count: number }>();
  for (const line of lines) {
    results[line.result] = (results[line.result] ?? 0) + 1;
    const date = line.inspectedAt?.toISOString() ?? null;
    if (date) {
      const year = date.slice(0, 4);
      const sum = years.get(year) ?? { year, passed: 0, failed: 0, other: 0 };
      sum[line.result === 'FAILED' ? 'failed' : line.result.startsWith('PASS') ? 'passed' : 'other'] += 1;
      years.set(year, sum);
    }
    const name = line.inspectorName?.trim();
    if (name) {
      const known = people.get(name.toUpperCase());
      if (known) known.count += 1;
      else people.set(name.toUpperCase(), { person: name, date, count: 1 });
    }
  }
  return { results, years: [...years.values()].sort((a, b) => b.year.localeCompare(a.year)), people: [...people.values()].slice(0, 3) };
}

export type AppMove = { place: string; from: string; to: string; who: string; when: string; why: string };

/** A move made in the app is written on both the truck it left and the one it reached: it is shown once, newest first. */
export function appMoves(entries: AppMove[]) {
  const kept: AppMove[] = [];
  for (const move of [...entries].sort((a, b) => b.when.localeCompare(a.when))) {
    const twin = kept.some(
      (other) =>
        other.place !== move.place && other.from === move.from && other.to === move.to && other.who === move.who && other.why === move.why &&
        Math.abs(Date.parse(other.when) - Date.parse(move.when)) < 10_000,
    );
    if (!twin) kept.push(move);
  }
  return kept;
}

export type CalibrationLine = {
  id: string;
  /** Set when the calibration has its own page; the client's older ones are lines on the asset only. */
  code: string | null;
  date: string;
  result: string;
  person: string | null;
  customer: string | null;
  form: string | null;
  number: string | null;
};

/**
 * Every calibration of the asset: the calibration records, and the client's history lines behind and before them.
 * The client's latest line is the one its record was made from, so the two are one row.
 */
export function mergeCalibrations(
  records: Array<{ code: string; date: string; result: string; person: string | null }>,
  history: unknown,
): CalibrationLine[] {
  const lines = rows(history).map((line, index) => ({
    id: `form-${str(line.submission_number)}-${index}`,
    code: null,
    date: day(str(line.date)),
    result: str(line.result).toUpperCase().startsWith('FAIL') ? 'FAILED' : 'PASS',
    person: str(line.technician) || null,
    customer: str(line.customer_name) || null,
    form: str(line.source_form) || null,
    number: str(line.submission_number) || null,
  }));
  const used = new Set<string>();
  const merged = records.map((record): CalibrationLine => {
    const line = lines.find((item) => !used.has(item.id) && item.date === day(record.date));
    if (line) used.add(line.id);
    return { ...(line ?? { customer: null, form: null, number: null }), id: record.code, code: record.code, date: record.date, result: record.result, person: record.person ?? line?.person ?? null };
  });
  return [...merged, ...lines.filter((line) => !used.has(line.id))].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

/** The rows of a list kept inside the client's asset record. */
export function rows(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === 'object') : [];
}
export const str = (value: unknown) => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '');

/** One line naming what nobody has given for this asset, instead of a row of dashes. */
export function notRecorded(has: Record<string, unknown>) {
  return Object.entries(has)
    .filter(([, value]) => value === null || value === undefined || value === '' || value === 0 || value === false)
    .map(([label]) => label);
}
