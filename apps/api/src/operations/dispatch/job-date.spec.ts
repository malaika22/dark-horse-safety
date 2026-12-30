import { dateRefusal } from './job-date.service';
import { addDaysYmd, daysBetween, daysToMove, jobDays, shiftJob } from './job-date';

const at = (iso: string) => new Date(iso);

describe('the dates of a job moved by whole days', () => {
  it('moves days as days and hours as text, and leaves out what was never set', () => {
    expect(
      shiftJob({ serviceDate: at('2027-02-27T00:00:00.000Z'), serviceEndDate: null, scheduledStart: '2027-02-27T06:00', scheduledEnd: '2027-02-28T14:30' }, 3),
    ).toEqual({ serviceDate: at('2027-03-02T00:00:00.000Z'), serviceEndDate: null, scheduledStart: '2027-03-02T06:00', scheduledEnd: '2027-03-03T14:30' });
    // A time without a day has no day to move.
    expect(shiftJob({ serviceDate: at('2027-02-27T00:00:00.000Z'), scheduledStart: '06:00' }, 1)).toMatchObject({ scheduledStart: '06:00', scheduledEnd: null });
  });

  // Texas turns the clock on March 14 and November 7, 2027.
  it.each([
    ['into summer time', '2027-03-13T12:00:00.000Z', 2, '2027-03-15T11:00:00.000Z'],
    ['back over it', '2027-03-15T11:00:00.000Z', -2, '2027-03-13T12:00:00.000Z'],
    ['into winter time', '2027-11-06T11:00:00.000Z', 1, '2027-11-07T12:00:00.000Z'],
  ])('keeps 6 am at 6 am %s', (_, from, days, to) => {
    expect(shiftJob({ serviceDate: at(from) }, days).serviceDate).toEqual(at(to));
  });

  it('keeps an evening on its yard day, although it is the next day in UTC', () => {
    const evening = at('2027-06-02T02:30:15.000Z'); // June 1, 9:30 pm in Texas
    expect(jobDays({ serviceDate: evening })).toEqual({ start: '2027-06-01', end: '2027-06-01' });
    expect(shiftJob({ serviceDate: evening }, 1).serviceDate).toEqual(at('2027-06-03T02:30:15.000Z'));
  });

  it('counts days across a clock change and a year', () => {
    expect(addDaysYmd('2027-03-13', 2)).toBe('2027-03-15');
    expect(daysBetween('2027-11-06', '2027-11-08')).toBe(2);
    expect(daysBetween('2027-12-31', '2028-01-01')).toBe(1);
  });
});

describe('from which day to which day a job runs', () => {
  it('reads the last day from the end date or the end time, whichever is later', () => {
    const day = at('2027-05-03T00:00:00.000Z');
    expect(jobDays({ serviceDate: day })).toEqual({ start: '2027-05-03', end: '2027-05-03' });
    expect(jobDays({ serviceDate: day, serviceEndDate: at('2027-05-05T00:00:00.000Z'), scheduledEnd: '2027-05-04T10:00' })).toEqual({ start: '2027-05-03', end: '2027-05-05' });
    expect(jobDays({ serviceDate: null, scheduledStart: '2027-05-03T06:00' })).toEqual({ start: '2027-05-03', end: '2027-05-03' });
    expect(jobDays({ serviceDate: null })).toBeNull();
  });

  it('moves by the days of the card, or brings the job to a card that was elsewhere', () => {
    const job = { start: '2027-05-03', end: '2027-05-05' };
    expect(daysToMove(job, '2027-05-04', '2027-05-11')).toBe(7);
    expect(daysToMove(job, '2027-05-20', '2027-05-10')).toBe(7);
  });
});

it('leaves a started, finished, cancelled or client job on its date', () => {
  const job = { code: 'QA-1', status: 'OPEN', recordKind: null };
  expect(dateRefusal(job)).toBeNull();
  expect(dateRefusal({ ...job, status: 'IN_PROGRESS' })).toBe('Work on QA-1 has started, so the job keeps its date.');
  for (const status of ['ON_HOLD', 'COMPLETE', 'ARCHIVED']) expect(dateRefusal({ ...job, status })).toMatch(/QA-1 is/);
  expect(dateRefusal({ ...job, recordKind: 'work_order' })).toBeTruthy();
});
