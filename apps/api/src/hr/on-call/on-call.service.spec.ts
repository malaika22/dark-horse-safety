import { planRotation } from './on-call.service';

const days = (from: string, n: number) =>
  Array.from({ length: n }, (_, i) => new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));

describe('planRotation', () => {
  it('rotates through the pool from the start index, with no invented conflicts or backups', () => {
    const rows = planRotation(days('2026-07-08', 3), ['a', 'b', 'c'], { start: 1 });
    expect(rows.map((r) => r.employeeId)).toEqual(['b', 'c', 'a']);
    expect(rows.every((r) => r.backupId === null)).toBe(true);
  });

  it('skips a tech who is off and leaves a day nobody can take empty', () => {
    const rows = planRotation(days('2026-07-01', 2), ['a', 'b'], {
      off: (id, day) => id === 'a' || (id === 'b' && day === '2026-07-02'),
    });
    expect(rows.map((r) => r.employeeId)).toEqual(['b', null]);
  });

  it('applies max consecutive days and the rest gap', () => {
    const solo = planRotation(days('2026-07-01', 4), ['a'], { maxConsecutive: 2, minGap: 1 });
    expect(solo.map((r) => r.employeeId)).toEqual(['a', 'a', null, 'a']);
    // a needs 2 free days, so b carries on its stretch; with a 1-day cap nobody can take day 3.
    const pair = planRotation(days('2026-07-01', 3), ['a', 'b'], { minGap: 2 });
    expect(pair.map((r) => r.employeeId)).toEqual(['a', 'b', 'b']);
    const capped = planRotation(days('2026-07-01', 3), ['a', 'b'], { minGap: 2, maxConsecutive: 1 });
    expect(capped.map((r) => r.employeeId)).toEqual(['a', 'b', null]);
  });

  it('names the next tech who is not off as backup when the rules require one', () => {
    const rows = planRotation(days('2026-07-01', 1), ['a', 'b', 'c'], { requireBackup: true, off: (id) => id === 'b' });
    expect(rows[0]).toEqual({ date: '2026-07-01', employeeId: 'a', backupId: 'c' });
  });
});
