import type { Check, Outcome } from '../../fleet/readiness/readiness';
import { atLevels, CHECK_SETTINGS, levelsFrom, levelsOf } from './check-levels';

const check = (key: string, outcome: Outcome): Check => ({ key, ref: '1', about: 'PERSON', outcome, text: 'QA', href: null });
const at = (saved: object, ...checks: Check[]) => atLevels(checks, levelsFrom(saved)).map(({ key, outcome }) => `${key} ${outcome}`);

describe('off, warn or block', () => {
  it("starts from the owner's table, whatever is saved wrong", () => {
    const standard = { overlap: 'BLOCK', timeOff: 'BLOCK', certificate: 'BLOCK', truckInspection: 'BLOCK', truckInShop: 'BLOCK', truckEquipment: 'WARNING', calibration: 'WARNING', customerPo: 'WARNING', formsBeforeWork: 'WARNING' };
    expect(levelsFrom(null)).toEqual(standard);
    expect(levelsFrom({ overlap: 'MAYBE', other: 'OFF', formsBeforeWork: 'BLOCK' })).toEqual(standard);
    expect(levelsFrom({ overlap: 'OFF' })).toEqual({ ...standard, overlap: 'OFF' });
    expect(levelsOf('formsBeforeWork')).toEqual(['OFF', 'WARNING']);
    expect(new Set(CHECK_SETTINGS.flatMap(({ keys }) => keys)).size).toBe(CHECK_SETTINGS.flatMap(({ keys }) => keys).length);
  });

  it('changes the problem only; off is not shown at all', () => {
    expect(at({ timeOff: 'WARNING' }, check('TIME_OFF', 'BLOCK'), check('ON_LEAVE', 'BLOCK'), check('TIME_OFF', 'OK'))).toEqual(['TIME_OFF WARNING', 'ON_LEAVE WARNING', 'TIME_OFF OK']);
    expect(at({ customerPo: 'BLOCK' }, check('CUSTOMER_PO', 'WARNING'), check('CUSTOMER_PO', 'OK'))).toEqual(['CUSTOMER_PO BLOCK', 'CUSTOMER_PO OK']);
    expect(at({ truckInspection: 'OFF' }, check('FAILED_INSPECTION', 'BLOCK'), check('INSPECTION', 'NOT_CHECKED'))).toEqual([]);
    // Hours that are missing stay a warning.
    expect(at({}, check('OTHER_JOB', 'WARNING'))).toEqual(['OTHER_JOB WARNING']);
  });

  it('leaves what has no setting as it is', () => {
    const all = Object.fromEntries(CHECK_SETTINGS.map(({ id }) => [id, 'OFF']));
    expect(at(all, check('PERSON', 'BLOCK'), check('OUT_OF_SERVICE', 'BLOCK'), check('MISSING', 'BLOCK'))).toEqual(['PERSON BLOCK', 'OUT_OF_SERVICE BLOCK', 'MISSING BLOCK']);
  });
});
