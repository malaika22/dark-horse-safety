import type { FleetAssetRow } from './assets.service';
import { assetList, type AssetView } from './asset-list';

const asset = (code: string, status: string, exceptions: string[], more: Partial<FleetAssetRow> = {}) =>
  ({
    assetCode: code, assetLabel: `HOSE ${code}`, name: `Hose ${code}`, equipmentType: 'HOSE', status, exceptions, blockingDispatch: exceptions.some((key) => key !== 'CALIBRATION_EXPIRED'),
    readiness: exceptions.includes('UNCONFIRMED') ? null : 100, parentTruck: 'TST-T1', location: null, condition: 'GOOD', ...more,
  }) as FleetAssetRow;
const rows = [
  asset('A', 'READY', [], { calibrationDueOn: '2027-03-01', lastInspectedOn: '2026-01-01' }),
  asset('B', 'NEEDS_REVIEW', ['UNCONFIRMED'], { parentTruck: 'TST-T2' }),
  // Two problems on one asset: one row, counted under both.
  asset('C', 'OUT_OF_SERVICE', ['OUT_OF_SERVICE', 'UNCONFIRMED']),
  asset('D', 'NEEDS_REVIEW', ['CALIBRATION_EXPIRED'], { readiness: 55, equipmentType: '', parentTruck: null, location: 'CHECKED OUT · A. TECH', calibrationDueOn: '2026-01-01' }),
];
const codes = (view: AssetView, sort?: string) => assetList(rows, view, sort).rows.map((row) => row.assetCode);

describe('the asset list', () => {
  it('filters by problem, status, type, truck and search together', () => {
    expect(codes({ issue: 'ANY' })).toEqual(['B', 'C', 'D']);
    expect(codes({ issue: 'UNUSABLE' })).toEqual(['C']);
    expect(codes({ issue: 'BLOCKED' })).toEqual(['B', 'C']);
    expect(codes({ issue: 'UNCONFIRMED', status: 'OUT_OF_SERVICE' })).toEqual(['C']);
    expect(codes({ type: 'NONE' })).toEqual(['D']);
    // Who has it is not where it belongs.
    expect(codes({ truck: 'NONE' })).toEqual(['D']);
    expect(codes({ q: ' hose b ' })).toEqual(['B']);
  });

  it('shows on every filter value the number of rows it gives, and the statuses add up to the list', () => {
    for (const view of [{}, { issue: 'UNCONFIRMED' }, { status: 'NEEDS_REVIEW' }, { truck: 'TST-T1', issue: 'ANY' }] as AssetView[]) {
      const { choices } = assetList(rows, view);
      for (const key of ['status', 'issue', 'type', 'truck', 'condition'] as const)
        for (const choice of choices[key]) expect([key, choice.value, choice.n]).toEqual([key, choice.value, codes({ ...view, [key]: choice.value }).length]);
      expect(choices.status.reduce((sum, choice) => sum + choice.n, 0)).toBe(codes({ ...view, status: undefined }).length);
    }
  });

  it('puts what needs attention first, and what has no date last', () => {
    expect(codes({})).toEqual(['B', 'C', 'D', 'A']);
    expect(codes({}, 'calibration')).toEqual(['D', 'A', 'B', 'C']);
    expect(codes({}, 'truck')).toEqual(['A', 'C', 'B', 'D']);
  });
});
