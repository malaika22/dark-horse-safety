import type { Check } from '../../fleet/readiness/readiness';

/** What a problem does when somebody is put on a job. OFF: the check is not made and not shown. */
export const LEVELS = ['OFF', 'WARNING', 'BLOCK'] as const;
export type Level = (typeof LEVELS)[number];
export const LEVEL_WORDS: Record<Level, string> = { OFF: 'Off', WARNING: 'Warn', BLOCK: 'Block' };

type Setting = { id: string; label: string; note?: string; standard: Level; keys: string[]; levels?: Level[] };

/**
 * The checks an admin can turn off, make a warning or make a block; `standard` is the owner's table. Not here, so
 * always a block: somebody who no longer works here, and a truck that is missing, not confirmed, out of service or
 * failed its calibration.
 */
export const CHECK_SETTINGS = [
  { id: 'overlap', label: 'On another job at the same time', note: 'When the hours of one of the two jobs are missing, it only warns.', standard: 'BLOCK', keys: ['OTHER_JOB'] },
  { id: 'timeOff', label: 'Approved time off, or on leave', standard: 'BLOCK', keys: ['TIME_OFF', 'ON_LEAVE'] },
  { id: 'certificate', label: 'Certificate expired', standard: 'BLOCK', keys: ['CERTIFICATE'] },
  { id: 'truckInspection', label: 'Truck failed its last inspection', standard: 'BLOCK', keys: ['FAILED_INSPECTION', 'INSPECTION'] },
  { id: 'truckInShop', label: 'Truck is in the shop', standard: 'BLOCK', keys: ['OPEN_REPAIR'] },
  { id: 'truckEquipment', label: 'Something is wrong with equipment on the truck', standard: 'WARNING', keys: ['TRUCK_EQUIPMENT'] },
  { id: 'calibration', label: 'Calibration overdue on the truck', note: 'Checking equipment out only ever warns about this.', standard: 'WARNING', keys: ['CALIBRATION_EXPIRED', 'TRUCK_CALIBRATION'] },
  { id: 'customerPo', label: 'Customer PO missing', standard: 'WARNING', keys: ['CUSTOMER_PO'] },
  // The technician sends these from the site, after being sent there, so they can't stop the sending.
  { id: 'formsBeforeWork', label: 'Forms due before work are not in', note: 'They are sent from the site, so they never block here. Refusing to start work is set in CRM, Required Forms.', standard: 'WARNING', keys: ['FORMS_BEFORE_WORK'], levels: ['OFF', 'WARNING'] },
] as const satisfies readonly Setting[];
export type SettingId = (typeof CHECK_SETTINGS)[number]['id'];
export const SETTING_IDS = CHECK_SETTINGS.map(({ id }) => id);

const settings: readonly Setting[] = CHECK_SETTINGS;
export const levelsOf = (id: SettingId): readonly Level[] => settings.find((one) => one.id === id)!.levels ?? LEVELS;

export type Levels = Record<SettingId, Level>;
/** What is saved over the standard ones. Anything unknown in it is left out. */
export function levelsFrom(saved: unknown): Levels {
  const own = (saved && typeof saved === 'object' ? saved : {}) as Record<string, unknown>;
  return Object.fromEntries(CHECK_SETTINGS.map(({ id, standard }) => [id, levelsOf(id).find((level) => level === own[id]) ?? standard])) as Levels;
}

/** The checks as the admin set them. Only the problem itself changes: what is fine, not checked or merely unsure stays so. */
export function atLevels(checks: Check[], levels: Levels): Check[] {
  return checks.flatMap((check) => {
    const setting = settings.find(({ keys }) => keys.includes(check.key));
    if (!setting) return [check];
    const level = levels[setting.id as SettingId];
    if (level === 'OFF') return [];
    return [check.outcome === setting.standard ? { ...check, outcome: level } : check];
  });
}
