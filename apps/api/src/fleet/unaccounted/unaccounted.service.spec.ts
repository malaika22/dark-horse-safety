import {
  effectiveStatus,
  locateDaysLeft,
  statusWhere,
  yardQuarter,
} from './unaccounted.service';
import { ruleAppliesTo } from '../equipment-rules/equipment-rules.service';

describe('unaccounted equipment helpers', () => {
  it('takes the quarter from the yard day, not UTC', () => {
    expect(yardQuarter('2026-12-31')).toEqual({
      label: 'Q4 2026',
      from: '2026-10-01',
      to: '2026-12-31',
    });
    expect(yardQuarter('2027-01-01')).toEqual({
      label: 'Q1 2027',
      from: '2027-01-01',
      to: '2027-03-31',
    });
    expect(yardQuarter('2024-02-10').to).toBe('2024-03-31');
    // 7 pm Dec 31 in Texas is already Jan 1 in UTC: still Q4.
    expect(
      yardQuarter(
        new Date('2027-01-01T01:00:00Z').toLocaleDateString('en-CA', {
          timeZone: 'America/Chicago',
        }),
      ).label,
    ).toBe('Q4 2026');
  });

  it('counts the locate window in yard days', () => {
    // Reported 11 pm Texas on Dec 1 (05:00 UTC Dec 2): the window starts on the Texas day Dec 1.
    expect(
      locateDaysLeft(new Date('2026-12-02T05:00:00Z'), 14, '2026-12-01'),
    ).toBe(14);
    expect(
      locateDaysLeft(new Date('2026-12-02T05:00:00Z'), 14, '2026-12-15'),
    ).toBe(0);
    expect(
      locateDaysLeft(new Date('2026-12-02T05:00:00Z'), 14, '2026-12-16'),
    ).toBe(-1);
    // A client date-only value keeps its UTC day.
    expect(
      locateDaysLeft(new Date('2026-08-05T00:00:00Z'), 14, '2026-08-19'),
    ).toBe(0);
  });

  it('works out overdue on read and leaves other statuses alone', () => {
    expect(effectiveStatus('LOCATING', -1)).toBe('OVERDUE');
    expect(effectiveStatus('OVERDUE', 3)).toBe('LOCATING');
    expect(effectiveStatus('CHARGE_PENDING', -9)).toBe('CHARGE_PENDING');
    expect(effectiveStatus('WRITTEN_OFF', -9)).toBe('WRITTEN_OFF');
  });

  it('lists every row not recovered by default, like the Items KPI', () => {
    expect(statusWhere()).toEqual({ status: { not: 'RECOVERED' } });
    expect(statusWhere('open')).toEqual({
      status: { in: ['LOCATING', 'OVERDUE'] },
    });
    expect(statusWhere('RECOVERED')).toEqual({ status: 'RECOVERED' });
    expect(statusWhere('ALL')).toEqual({});
  });
});

describe('equipment rule job type match', () => {
  it('matches one of the work order job types exactly', () => {
    expect(ruleAppliesTo('CONFINED SPACE', 'MAINTENANCE; Confined Space')).toBe(
      true,
    );
    expect(ruleAppliesTo('TRAINING', 'TRAINING & COMPLIANCE')).toBe(false);
    expect(ruleAppliesTo('HOT WORK', null)).toBe(false);
  });
});
