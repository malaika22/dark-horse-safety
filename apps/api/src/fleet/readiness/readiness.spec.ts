import { assetReadinessOf, truckReadinessOf, type AssetRow, type TruckFacts } from './readiness';

const row = (more: Partial<AssetRow> = {}): AssetRow => ({ assetCode: 'QA-1', exceptions: [], inspectionId: 'i1', calibrationId: 'c1', repairId: null, calibration: 'CURRENT', ...more });
const truck = (more: Partial<TruckFacts> = {}): TruckFacts => ({ name: 'QT-1', known: true, own: row({ assetCode: 'QT-1', calibrationId: null, calibration: 'N/A' }), inShop: false, equipment: [{ exceptions: [] }], shortStock: 0, ...more });
const outcomes = ({ checks }: ReturnType<typeof truckReadinessOf>) => Object.fromEntries(checks.map((check) => [check.key, check.outcome]));

describe('readiness of an item', () => {
  it.each(['MISSING', 'UNCONFIRMED', 'OUT_OF_SERVICE', 'FAILED_INSPECTION', 'CALIBRATION_FAILED'])('%s blocks', (key) => {
    const answer = assetReadinessOf(row({ exceptions: [key] }));
    expect([answer.outcome, answer.checks[0].key]).toEqual(['BLOCK', key]);
  });

  it.each(['CALIBRATION_EXPIRED', 'OPEN_REPAIR', 'LOW_STOCK'])('%s only warns, a gas monitor included', (key) => {
    expect(assetReadinessOf(row({ assetCode: 'QA-MONITOR', exceptions: [key] })).outcome).toBe('WARNING');
  });

  it('says a failed form that put it out of service once', () => {
    expect(outcomes(assetReadinessOf(row({ exceptions: ['OUT_OF_SERVICE', 'FAILED_INSPECTION'] })))).toEqual({ OUT_OF_SERVICE: 'BLOCK', CALIBRATION: 'OK' });
  });

  it('is not checked, never OK, where nothing is on file', () => {
    expect(assetReadinessOf(row({ inspectionId: null, calibrationId: null, calibration: 'N/A' }))).toMatchObject({ outcome: 'NOT_CHECKED', checks: [{ outcome: 'NOT_CHECKED' }, { outcome: 'NOT_CHECKED' }] });
    expect(outcomes(assetReadinessOf(row({ calibration: 'DUE DATE UNKNOWN' })))).toEqual({ INSPECTION: 'OK', CALIBRATION: 'NOT_CHECKED' });
  });
});

describe('readiness of a truck', () => {
  it('blocks for the truck itself: failed inspection, in the shop, out of service', () => {
    const own = (exceptions: string[]) => truckReadinessOf(truck({ own: row({ assetCode: 'QT-1', exceptions }) })).outcome;
    expect([own(['FAILED_INSPECTION']), own(['OUT_OF_SERVICE']), own(['OPEN_REPAIR']), own([])]).toEqual(['BLOCK', 'BLOCK', 'BLOCK', 'OK']);
    expect(outcomes(truckReadinessOf(truck({ own: undefined, inShop: true })))).toEqual({ OPEN_REPAIR: 'BLOCK', INSPECTION: 'NOT_CHECKED', TRUCK_EQUIPMENT: 'OK' });
  });

  it('warns in one line about everything on it, and in one about overdue calibrations', () => {
    const answer = truckReadinessOf(truck({ equipment: [{ exceptions: ['OUT_OF_SERVICE', 'FAILED_INSPECTION'] }, { exceptions: ['CALIBRATION_EXPIRED'] }, { exceptions: ['CALIBRATION_EXPIRED'] }], shortStock: 1 }));
    expect(answer.outcome).toBe('WARNING');
    expect(answer.checks.filter((check) => check.outcome === 'WARNING')).toMatchObject([{ text: 'Equipment on QT-1: 1 out of service, 1 supply short.', href: '/fleet/trucks/QT-1' }, { key: 'TRUCK_CALIBRATION', text: 'The calibration of 2 items on QT-1 is overdue.' }]);
    expect(truckReadinessOf(truck({ equipment: [{ exceptions: ['CALIBRATION_EXPIRED'] }] })).checks.map((check) => check.text)).toEqual(['The calibration of 1 item on QT-1 is overdue.', 'QT-1 did not fail its last inspection.', 'Nothing else is wrong with the equipment on QT-1.']);
  });

  it('is not checked with nothing listed, or when it is no truck of the fleet', () => {
    expect(outcomes(truckReadinessOf(truck({ equipment: [] })))).toEqual({ INSPECTION: 'OK', TRUCK_EQUIPMENT: 'NOT_CHECKED' });
    expect(truckReadinessOf(truck({ known: false }))).toMatchObject({ outcome: 'NOT_CHECKED', checks: [{ key: 'TRUCK_UNKNOWN' }] });
  });
});
