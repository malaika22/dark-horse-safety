import { calibrationHref, inspectionHref, missingHref, repairHref } from '../assets/asset-record';
import { checkoutBlocks, type FleetAssetRow } from '../assets/assets.service';
import { truckProblems } from '../trucks/trucks.snapshot';

/**
 * The answer to "can this truck or this item go out?", in the same words for the fleet pages and for dispatch.
 * It reads the rows of the one asset readiness rule (AssetsService.catalog) and decides no status of its own.
 */
export type Outcome = 'BLOCK' | 'WARNING' | 'NOT_CHECKED' | 'OK';
export type Check = {
  key: string;
  /** The record it is about; with the key it says which check this is, also in the history of an override. */
  ref: string;
  about: 'JOB' | 'PERSON' | 'TRUCK' | 'ASSET';
  outcome: Outcome;
  /** One plain sentence. */
  text: string;
  /** The record behind it. */
  href: string | null;
  /** A block no reason gets past. */
  final?: true;
};
export type Readiness = { name: string; outcome: Outcome; checks: Check[] };

const ORDER: Outcome[] = ['BLOCK', 'WARNING', 'NOT_CHECKED', 'OK'];
export const checkId = (check: Pick<Check, 'key' | 'ref'>) => `${check.key}:${check.ref}`;
/** What stops first, then warnings, then what nobody could check. */
export const byOutcome = (checks: Check[]) => [...checks].sort((a, b) => ORDER.indexOf(a.outcome) - ORDER.indexOf(b.outcome));
export const outcomeOf = (checks: Check[]): Outcome => byOutcome(checks)[0]?.outcome ?? 'NOT_CHECKED';

export type AssetRow = Pick<FleetAssetRow, 'assetCode' | 'exceptions' | 'inspectionId' | 'calibrationId' | 'repairId' | 'calibration'>;

const answer = (name: string, checks: Check[]): Readiness => ({ name, outcome: outcomeOf(checks), checks: byOutcome(checks) });
const encoded = (name: string) => encodeURIComponent(name);

/** What the asset rule holds against one truck or item. A form that failed it and put it out of service is said once. */
function problems(row: AssetRow, about: 'TRUCK' | 'ASSET'): Check[] {
  const name = row.assetCode;
  const page = `/fleet/${about === 'TRUCK' ? 'trucks' : 'assets'}/${encoded(name)}`;
  const inspection = row.inspectionId ? inspectionHref(row.inspectionId) : page;
  const calibration = row.calibrationId ? calibrationHref(name) : page;
  const words: Record<string, [text: string, href: string]> = {
    MISSING: [`${name} is reported missing.`, missingHref(name)],
    UNCONFIRMED: [`Nobody has confirmed where ${name} is.`, missingHref(name)],
    OUT_OF_SERVICE: [`${name} is out of service.`, page],
    FAILED_INSPECTION: [`${name} failed its last inspection.`, inspection],
    CALIBRATION_FAILED: [`${name} failed its last calibration.`, calibration],
    CALIBRATION_EXPIRED: [`The calibration of ${name} is overdue.`, calibration],
    OPEN_REPAIR: [about === 'TRUCK' ? `${name} is in the shop: it has an open repair request.` : `${name} has an open repair request.`, row.repairId ? repairHref(row.repairId) : page],
    LOW_STOCK: [`${name} is under its minimum stock.`, page],
  };
  return Object.keys(truckProblems([row])).map((key) => ({
    key,
    ref: name,
    about,
    // Nobody drives a truck that is in the shop; an item with a repair request can still go out.
    outcome: checkoutBlocks([key]).length || (about === 'TRUCK' && key === 'OPEN_REPAIR') ? 'BLOCK' : 'WARNING',
    text: words[key]?.[0] ?? `${name}: ${key.replace(/_/g, ' ').toLowerCase()}.`,
    href: words[key]?.[1] ?? page,
  }));
}

/** The latest inspection: passed only when there is one. */
function inspected(row: AssetRow | undefined, name: string, about: 'TRUCK' | 'ASSET'): Check[] {
  if (row?.exceptions.includes('FAILED_INSPECTION')) return [];
  return [
    {
      key: 'INSPECTION',
      ref: name,
      about,
      outcome: row?.inspectionId ? 'OK' : 'NOT_CHECKED',
      text: row?.inspectionId ? `${name} did not fail its last inspection.` : `No inspection of ${name} is on file.`,
      href: row?.inspectionId ? inspectionHref(row.inspectionId) : null,
    },
  ];
}

export function assetReadinessOf(row: AssetRow): Readiness {
  const name = row.assetCode;
  const checks = [...problems(row, 'ASSET'), ...inspected(row, name, 'ASSET')];
  if (!row.exceptions.some((key) => key.startsWith('CALIBRATION_'))) {
    const known = row.calibration === 'CURRENT' || row.calibration === 'DUE SOON';
    checks.push({
      key: 'CALIBRATION',
      ref: name,
      about: 'ASSET',
      outcome: known ? 'OK' : 'NOT_CHECKED',
      text: known ? `The calibration of ${name} is current.` : row.calibrationId ? `The calibration of ${name} has no due date on file.` : `No calibration of ${name} is on file.`,
      href: row.calibrationId ? calibrationHref(name) : null,
    });
  }
  return answer(name, checks);
}

export type TruckFacts = {
  name: string;
  /** Not one of the fleet's trucks: nothing about it can be checked. */
  known: boolean;
  /** The truck's own asset record, when any form names it. */
  own?: AssetRow;
  /** It has an open repair request itself, as the Trucks page says. */
  inShop: boolean;
  equipment: Array<{ exceptions: string[] }>;
  /** Supplies on it that are out, or under their minimum. */
  shortStock: number;
};

/** "2 failed inspections": the same problems the Trucks page counts. Overdue calibrations have a line of their own. */
const COUNTED: Record<string, [one: string, many: string]> = {
  MISSING: ['missing', 'missing'],
  UNCONFIRMED: ['not confirmed', 'not confirmed'],
  OUT_OF_SERVICE: ['out of service', 'out of service'],
  FAILED_INSPECTION: ['failed inspection', 'failed inspections'],
  CALIBRATION_FAILED: ['failed calibration', 'failed calibrations'],
  OPEN_REPAIR: ['open repair', 'open repairs'],
  LOW_STOCK: ['under its minimum', 'under their minimum'],
};

/** The truck itself can block. What is on it only warns, in one line, and one for calibrations: nearly every truck carries something overdue. */
export function truckReadinessOf(truck: TruckFacts): Readiness {
  const { name, own, equipment } = truck;
  const href = `/fleet/trucks/${encoded(name)}`;
  if (!truck.known) return answer(name, [{ key: 'TRUCK_UNKNOWN', ref: name, about: 'TRUCK', outcome: 'NOT_CHECKED', text: `${name} is not on the fleet list, so it can't be checked.`, href: null }]);
  const row: AssetRow = own ?? { assetCode: name, exceptions: [], inspectionId: null, calibrationId: null, repairId: null, calibration: 'N/A' };
  const exceptions = truck.inShop && !row.exceptions.includes('OPEN_REPAIR') ? [...row.exceptions, 'OPEN_REPAIR'] : row.exceptions;
  const counts = truckProblems(equipment);
  const found = Object.keys(COUNTED).filter((key) => counts[key]).map((key) => `${counts[key]} ${COUNTED[key][counts[key] === 1 ? 0 : 1]}`);
  const overdue = counts.CALIBRATION_EXPIRED ?? 0;
  if (truck.shortStock) found.push(`${truck.shortStock} ${truck.shortStock === 1 ? 'supply' : 'supplies'} short`);
  return answer(name, [
    ...problems({ ...row, exceptions }, 'TRUCK'),
    ...inspected(own, name, 'TRUCK'),
    {
      key: 'TRUCK_EQUIPMENT',
      ref: name,
      about: 'TRUCK',
      outcome: found.length ? 'WARNING' : equipment.length ? 'OK' : 'NOT_CHECKED',
      text: found.length ? `Equipment on ${name}: ${found.join(', ')}.` : equipment.length ? `Nothing ${overdue ? 'else ' : ''}is wrong with the equipment on ${name}.` : `No equipment is listed on ${name}.`,
      href,
    },
    ...(overdue
      ? [{ key: 'TRUCK_CALIBRATION', ref: name, about: 'TRUCK' as const, outcome: 'WARNING' as const, text: `The calibration of ${overdue === 1 ? '1 item' : `${overdue} items`} on ${name} is overdue.`, href }]
      : []),
  ]);
}
