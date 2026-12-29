import type { FleetAssetRow } from '../assets/assets.service';
import { byType, calibrationClock, inspectionMonths, unusable, type InspectionMonth } from './fleet-summary';

const month = (id: string, done = 10): InspectionMonth => ({ id, n: 10, failed: 0, findings: 0, noResult: 0, done, lastDay: done ? `${id}-20` : null });
const months = (year: number, count = 12) => Array.from({ length: count }, (_, i) => month(`${year}-${String(i + 1).padStart(2, '0')}`));
const asset = (assetCode: string, exceptions: string[], equipmentType = '', status = 'READY') => ({ assetCode, exceptions, equipmentType, status }) as unknown as FleetAssetRow;

describe('the months of the inspections', () => {
  const today = '2026-12-10';

  it('opens on the latest month with a finished inspection, not on a planned or a future one', () => {
    const { picked, latest } = inspectionMonths([month('2026-08'), month('2026-09'), month('2026-11', 0), month('2027-01')], undefined, today);
    expect([picked?.id, latest?.id]).toEqual(['2026-09', '2026-09']);
  });

  it('falls back to it when the month asked for has nothing', () => {
    expect(inspectionMonths([month('2026-08'), month('2026-09')], '2026-08', today).picked?.id).toBe('2026-08');
    expect(inspectionMonths([month('2026-09')], '2020-01', today).picked?.id).toBe('2026-09');
    expect(inspectionMonths([], 'x', today)).toEqual({ picked: null, latest: null, months: [], chart: [] });
  });

  it('charts the last twelve, and ends at an older month', () => {
    const rows = [...months(2024), ...months(2025), ...months(2026, 9)];
    const ends = (asked?: string) => { const { chart } = inspectionMonths(rows, asked, today); return [chart.length, chart[0]?.id, chart.at(-1)?.id]; };
    expect(ends()).toEqual([12, '2025-10', '2026-09']);
    expect(ends('2025-10')).toEqual([12, '2025-10', '2026-09']);
    expect(ends('2025-09')).toEqual([12, '2024-10', '2025-09']);
    expect(ends('2024-02')).toEqual([2, '2024-01', '2024-02']);
  });
});

it('counts a piece that is out of service and failed once, the most serious first', () => {
  const { rows, counts } = unusable([asset('DHS-9103', ['CALIBRATION_FAILED']), asset('DHS-9102', ['CALIBRATION_EXPIRED', 'UNCONFIRMED']), asset('DHS-9101', ['OUT_OF_SERVICE', 'FAILED_INSPECTION'])]);
  expect(rows.map((row) => row.assetCode)).toEqual(['DHS-9101', 'DHS-9103']);
  expect(counts).toEqual({ OUT_OF_SERVICE: 1, FAILED_INSPECTION: 1, CALIBRATION_FAILED: 1 });
});

it('groups equipment by type, most pieces first', () => {
  expect(byType([asset('a', [], ''), asset('b', [], 'HOSE'), asset('c', [], 'HOSE', 'NEEDS_REVIEW')])).toEqual([
    { name: 'HOSE', ready: 1, total: 2 },
    { name: '', ready: 1, total: 1 },
  ]);
});

describe('the calibration clock', () => {
  const at = (ymd: string | null) => (ymd ? new Date(`${ymd}T00:00:00Z`) : null);
  const row = (id: string, nextDueAt: string | null, lastCalAt: string | null = null, result = 'PASS') =>
    ({ id, status: 'CURRENT', result, nextDueAt: at(nextDueAt), lastCalAt: at(lastCalAt) }) as unknown as Parameters<typeof calibrationClock>[0][number];

  it('says when every due date is past, and lists the longest overdue first', () => {
    const clock = calibrationClock([row('b', '2026-05-01', '2025-05-01'), row('a', '2024-01-01', '2023-01-01'), row('c', null, '2026-06-01'), row('d', '2026-04-01', null, 'FAILED')], '2026-09-10');
    expect(clock).toMatchObject({ total: 4, allPast: true, lastDone: '2026-06-01', counts: { OVERDUE: 2, DUE_SOON: 0, CURRENT: 0, NO_INTERVAL: 1, OUT_OF_SERVICE: 1 } });
    expect(clock.overdue.map(({ id }) => id)).toEqual(['a', 'b']);
  });

  it('does not say so while one is still good, or when none has a due date', () => {
    expect(calibrationClock([row('a', '2024-01-01'), row('b', '2027-01-01')], '2026-09-10').allPast).toBe(false);
    expect(calibrationClock([row('a', null)], '2026-09-10').allPast).toBe(false);
  });
});
