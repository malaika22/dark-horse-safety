import { sortCalibrations } from '../calibration/calibration.service';
import { calStatusOf, type CalStatus } from '../calibration/calibration-status';
import { yardTodayYmd, yardYmd } from '../../common/utils/yard-time.util';
import type { FleetAssetRow } from '../assets/assets.service';

/** Rows a short list names before "View all". */
export const SHORT = 5;
/** Columns of the inspections chart. */
const CHART_MONTHS = 12;

/** One month of the inspections list: every row, and those by result. */
export type InspectionMonth = { id: string; n: number; failed: number; findings: number; noResult: number; done: number; lastDay: string | null };

/**
 * The month the page shows and the months around it. Opens on the latest month with a finished inspection: a
 * re-inspection that is only planned does not make a month, and neither does a date after today.
 */
export function inspectionMonths(rows: InspectionMonth[], asked?: string, today = yardTodayYmd()) {
  const months = rows.filter((row) => row.done && row.id <= today.slice(0, 7)).sort((a, b) => a.id.localeCompare(b.id));
  const latest = months.at(-1) ?? null;
  const picked = months.find((row) => row.id === asked) ?? latest;
  // The last twelve; an older month is shown as the last of its own twelve.
  const at = picked ? months.indexOf(picked) + 1 : 0;
  const end = months.length - at < CHART_MONTHS ? months.length : at;
  return { picked, latest, months: months.map(({ id, n }) => ({ id, n })).reverse(), chart: months.slice(Math.max(0, end - CHART_MONTHS), end) };
}

/** Why a piece of equipment must not be used, most serious first. Not knowing where it is is a list of its own. */
export const UNUSABLE = ['OUT_OF_SERVICE', 'FAILED_INSPECTION', 'CALIBRATION_FAILED'] as const;

/** Equipment that is out of service or failed its latest inspection or calibration, each piece once, and how many per reason. */
export function unusable(catalog: FleetAssetRow[]) {
  const rank = (row: FleetAssetRow) => UNUSABLE.findIndex((key) => row.exceptions.includes(key));
  const rows = catalog.filter((row) => rank(row) >= 0).sort((a, b) => rank(a) - rank(b) || a.assetCode.localeCompare(b.assetCode));
  const counts = Object.fromEntries(UNUSABLE.map((key) => [key, rows.filter((row) => row.exceptions.includes(key)).length])) as Record<(typeof UNUSABLE)[number], number>;
  return { rows, counts };
}

/** Equipment by type, most pieces first. An asset without a type has '' here. */
export function byType(catalog: FleetAssetRow[]) {
  const types = new Map<string, { name: string; ready: number; total: number }>();
  for (const row of catalog) {
    const type = types.get(row.equipmentType) ?? { name: row.equipmentType, ready: 0, total: 0 };
    type.total += 1;
    if (row.status === 'READY') type.ready += 1;
    types.set(row.equipmentType, type);
  }
  return [...types.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

type Calibration = Parameters<typeof sortCalibrations>[0][number];

/** Every asset's latest calibration by status, counted as the Calibration list counts, and the longest overdue first. */
export function calibrationClock(rows: Calibration[], today = yardTodayYmd()) {
  const counts: Record<CalStatus, number> = { OVERDUE: 0, DUE_SOON: 0, CURRENT: 0, NO_INTERVAL: 0, OUT_OF_SERVICE: 0 };
  for (const row of rows) counts[calStatusOf(row, today)] += 1;
  const latest = (key: 'lastCalAt' | 'nextDueAt') => rows.flatMap((row) => (row[key] ? [yardYmd(row[key])] : [])).sort().at(-1) ?? null;
  const lastDue = latest('nextDueAt');
  return {
    total: rows.length,
    counts,
    allPast: lastDue !== null && lastDue < today,
    lastDone: latest('lastCalAt'),
    overdue: sortCalibrations(rows.filter((row) => calStatusOf(row, today) === 'OVERDUE'), 'nextDueAt', 'asc', today),
  };
}
