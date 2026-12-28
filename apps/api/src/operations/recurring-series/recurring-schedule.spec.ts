import {
  dayRuleLabel,
  longDayLabel,
  nextOccurrenceYmd,
  occurrenceYmd,
} from './recurring-schedule';

describe('recurring schedule', () => {
  it('steps weeks and fortnights by days, across month and year ends', () => {
    expect(occurrenceYmd('2026-12-28', 'WEEKLY', 1)).toBe('2027-01-04');
    expect(occurrenceYmd('2026-12-28', 'FORTNIGHTLY', 2)).toBe('2027-01-25');
  });

  it('keeps the day of month, or the last day of a shorter month, without drifting', () => {
    expect(occurrenceYmd('2027-01-31', 'MONTHLY', 1)).toBe('2027-02-28');
    expect(occurrenceYmd('2027-01-31', 'MONTHLY', 2)).toBe('2027-03-31');
    expect(occurrenceYmd('2026-11-30', 'QUARTERLY', 1)).toBe('2027-02-28');
    expect(occurrenceYmd('2028-02-29', 'ANNUALLY', 1)).toBe('2029-02-28');
  });

  it('next occurrence is the first planned day from today with no work order yet', () => {
    expect(
      nextOccurrenceYmd('2026-12-28', 'MONTHLY', 0, 12, '2026-12-28'),
    ).toBe('2026-12-28');
    expect(nextOccurrenceYmd('2026-12-01', 'WEEKLY', 0, 12, '2026-12-28')).toBe(
      '2026-12-29',
    );
    expect(
      nextOccurrenceYmd('2026-12-28', 'MONTHLY', 1, 12, '2026-12-28'),
    ).toBe('2027-01-28');
    expect(
      nextOccurrenceYmd('2026-01-05', 'WEEKLY', 0, 3, '2026-12-28'),
    ).toBeNull();
    expect(
      nextOccurrenceYmd('2026-12-28', 'MONTHLY', 3, 3, '2026-12-01'),
    ).toBeNull();
  });

  it('labels the day rule from the first day', () => {
    expect(dayRuleLabel('2026-12-28', 'WEEKLY')).toBe('EVERY MONDAY');
    expect(dayRuleLabel('2026-12-28', 'FORTNIGHTLY')).toBe(
      'EVERY OTHER MONDAY',
    );
    expect(dayRuleLabel('2026-12-01', 'MONTHLY')).toBe('SAME DATE · 1ST');
    expect(dayRuleLabel('2026-12-12', 'QUARTERLY')).toBe('SAME DATE · 12TH');
    expect(dayRuleLabel('2026-12-31', 'MONTHLY')).toBe(
      'SAME DATE · 31ST (OR MONTH END)',
    );
    expect(dayRuleLabel('2026-12-28', 'ANNUALLY')).toBe('SAME DATE · DEC 28');
    expect(longDayLabel('2027-01-04')).toBe('JAN 4, 2027');
  });
});
