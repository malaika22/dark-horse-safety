import { TimeOffType } from '@prisma/client';
import { balanceFor, requestDays, searchDays } from './time-off.service';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { formFields } = require('../../../scripts/v8-steps/time-off.cjs');

const iso = (d: Date) => d.toISOString().slice(0, 10);

describe('time off form fields (loader and v8 step)', () => {
  const base = { start_date: '2024-07-16', end_date: null, return_date: null, days: 1, status: 'APPROVER_SIGNED', time_off_type: 'PTO - PAID', qa_flags: [], review_required: false };

  it('does not read NO_APPROVAL_FIELD or NOT_SIGNED as approved', () => {
    expect(formFields({ ...base, status: 'NO_APPROVAL_FIELD' }).status).toBe('PENDING');
    expect(formFields({ ...base, status: 'NOT_SIGNED' }).status).toBe('PENDING');
    expect(formFields(base).status).toBe('APPROVED');
  });

  it('ends the day before the return date, or on it when the day count needs it', () => {
    const f = formFields({ ...base, return_date: '2024-07-23', days: 5 });
    expect(iso(f.endDate)).toBe('2024-07-22');
    expect(f.endLabel).toBe('2024-07-22');
    expect(iso(formFields({ ...base, return_date: '2024-07-17', days: 2 }).endDate)).toBe('2024-07-17');
    // Never before the start, never past the return date.
    expect(iso(formFields({ ...base, return_date: '2024-07-10', days: 1 }).endDate)).toBe('2024-07-16');
    expect(iso(formFields({ ...base, return_date: '2024-07-17', days: 15 }).endDate)).toBe('2024-07-17');
    // A given end date is kept as delivered.
    expect(formFields({ ...base, end_date: '2024-07-18', return_date: '2024-07-30' }).endLabel).toBe('2024-07-18');
  });

  it('maps FUNERAL to bereavement and keeps the form text, part-day and flags', () => {
    const f = formFields({ ...base, time_off_type: 'FUNERAL', all_day: false, part_day_detail: '9am-10am', comments: null, review_required: true, qa_flags: ['end_before_start'] });
    expect(f.type).toBe('BEREAVEMENT');
    expect(f.durationMode).toBe('PARTIAL');
    expect(f.partDayDetail).toBe('9am-10am');
    expect(f.formType).toBe('FUNERAL');
    expect(f.reason).toBeNull();
    expect(f.formFlags).toEqual(['end_before_start', 'review_required']);
  });
});

describe('time off service helpers', () => {
  const none = { ptoBalance: 0, ptoAnnual: 0, ptoUsed: 0, sickBalance: 0, sickAnnual: 0, sickUsed: 0 };

  it('checks no balance when none is on file or the leave uses none', () => {
    expect(balanceFor(none, TimeOffType.PTO).hours).toBeNull();
    expect(balanceFor({ ...none, ptoBalance: 80 }, TimeOffType.UNPAID).hours).toBeNull();
    expect(balanceFor({ ...none, ptoAnnual: 80 }, TimeOffType.PTO).hours).toBe(0);
    // Days used from the forms alone are no balance.
    expect(balanceFor({ ...none, ptoUsed: 3 }, TimeOffType.PTO)).toEqual({ hours: null, note: 'No PTO balance on file' });
    expect(balanceFor({ ...none, sickBalance: 16 }, TimeOffType.SICK).hours).toBe(16);
  });

  it('reads a searched date the way the list shows it', () => {
    expect(searchDays('Jun 6, 2024')?.map(iso)).toEqual(['2024-06-06']);
    expect(searchDays('june 6', 2026)?.map(iso)).toContain('2020-06-06');
    expect(searchDays('Feb 30, 2024')).toEqual([]);
    expect(searchDays('Smith')).toBeNull();
  });

  it('shows the stored day count when it fits the dates', () => {
    const d = (s: string) => new Date(`${s}T00:00:00Z`);
    expect(requestDays(d('2024-07-16'), d('2024-07-22'), 5)).toBe(5);
    expect(requestDays(d('2024-07-16'), d('2024-07-16'), 5)).toBe(1);
  });
});
