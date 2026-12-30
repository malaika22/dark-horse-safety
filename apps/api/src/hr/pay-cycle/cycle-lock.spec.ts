import { lockProblems, type LockEntry } from './cycle-lock';

const TODAY = '2001-01-18';
const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const entry = (more: Partial<LockEntry> = {}): LockEntry => ({
  id: 'e1',
  workDate: day('2001-01-09'),
  status: 'APPROVED',
  clockIn: '07:00',
  clockOut: '15:00',
  gpsFlagged: false,
  missingDocs: false,
  docsRequired: 0,
  docsSubmitted: 0,
  payrollBlockCount: 0,
  workOrderCode: null,
  ...more,
});
const check = (
  entries: LockEntry[],
  waiting: { edits?: number; jobs?: string[] } = {},
) => lockProblems('c1', entries, { edits: 0, jobs: [], ...waiting }, TODAY);
const ids = (...entries: LockEntry[]) => check(entries).map((p) => p.id);

describe('what stops a pay cycle from being locked', () => {
  it('is nothing when all time is approved, rejected or locked before, or there is none', () => {
    expect(check([])).toEqual([]);
    expect(
      ids(
        entry(),
        // Hours typed by the office, without clock times.
        entry({ clockIn: null, clockOut: null }),
        entry({ status: 'LOCKED' }),
        entry({ status: 'REJECTED', clockOut: null, gpsFlagged: true }),
      ),
    ).toEqual([]);
  });

  it('counts each entry once as at work, without a clock-out or not approved', () => {
    const today = { workDate: day(TODAY), clockOut: null };
    expect(ids(entry({ ...today, status: 'PENDING' }))).toEqual(['open']);
    expect(ids(entry({ status: 'PENDING', clockOut: null }))).toEqual([
      'clock-out',
    ]);
    // Approved by hand while the clock-out was missing.
    expect(ids(entry({ clockOut: '' }))).toEqual(['clock-out']);
    expect(ids(entry({ status: 'MISSING_CO', clockOut: null }))).toEqual([
      'clock-out',
    ]);
    // The office filled in the clock-out: what is left is the approval.
    expect(ids(entry({ status: 'MISSING_CO' }))).toEqual(['approval']);
    expect(ids(entry({ status: 'PENDING' }))).toEqual(['approval']);
  });

  it('counts GPS flags and entries marked with a missing form', () => {
    expect(check([entry({ gpsFlagged: true })])).toMatchObject([
      { id: 'gps', href: '/hr/time-entries?tab=gps-flags' },
    ]);
    for (const mark of [
      { missingDocs: true },
      { docsRequired: 2, docsSubmitted: 1 },
      { payrollBlockCount: 1 },
    ])
      expect(check([entry(mark)])).toMatchObject([
        { id: 'document', href: '/hr/payroll?cycle=c1&status=BLOCK' },
      ]);
  });

  it('says how many, in words, with the page that solves it', () => {
    const pending = entry({ status: 'PENDING' });
    expect(check([pending, pending], { edits: 1, jobs: ['w1'] })).toEqual([
      {
        id: 'approval',
        count: 2,
        label: '2 time entries are not approved',
        href: '/hr/time-entries?cycle=c1&status=TO_APPROVE',
      },
      {
        id: 'edit',
        count: 1,
        label: '1 time edit request is waiting',
        href: '/hr/time-entries?tab=edit-requests&status=OPEN',
      },
      {
        id: 'form',
        count: 1,
        label: '1 job has a required form missing',
        href: '/operations/work-orders/w1',
      },
    ]);
    expect(check([], { jobs: ['w1', 'w2'] })).toMatchObject([
      { count: 2, href: '/operations/work-orders?exceptions=MISSING%20FORMS' },
    ]);
  });
});
