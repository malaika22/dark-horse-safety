import { newTimes } from './job-edit.service';

const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const job = { serviceDate: day('2027-03-05'), serviceEndDate: day('2027-03-07'), scheduledStart: '2027-03-05T06:00', scheduledEnd: '2027-03-07T14:00' };

describe('the new dates of an edited job', () => {
  it('are none when what was sent is what it has', () => {
    expect(newTimes(job, {})).toBeNull();
    expect(newTimes(job, { serviceDate: '2027-03-05', serviceEndDate: '2027-03-07', scheduledStart: job.scheduledStart, scheduledEnd: job.scheduledEnd })).toBeNull();
  });

  it('move together when only the first day is given', () => {
    expect(newTimes(job, { serviceDate: '2027-03-15' })).toEqual({ serviceDate: day('2027-03-15'), serviceEndDate: day('2027-03-17'), scheduledStart: '2027-03-15T06:00', scheduledEnd: '2027-03-17T14:00' });
  });

  it('can be a time, a shorter job, or the first date of a job without one', () => {
    expect(newTimes(job, { scheduledStart: '2027-03-05T08:00' })).toEqual({ ...job, scheduledStart: '2027-03-05T08:00' });
    expect(newTimes(job, { serviceEndDate: '2027-03-05', scheduledEnd: '2027-03-05T14:00' })).toEqual({ ...job, serviceEndDate: null, scheduledEnd: '2027-03-05T14:00' });
    const none = { serviceDate: null, serviceEndDate: null, scheduledStart: null, scheduledEnd: null };
    expect(newTimes(none, { serviceDate: '2027-03-05' })).toEqual({ ...none, serviceDate: day('2027-03-05') });
    expect(() => newTimes(none, { serviceEndDate: '2027-03-05' })).toThrow('Say when the job starts');
  });

  it('are refused when they contradict each other', () => {
    expect(() => newTimes(job, { serviceEndDate: '2027-03-04' })).toThrow('The end is before the job start');
    expect(() => newTimes(job, { scheduledEnd: '2027-03-05T05:00', serviceEndDate: null })).toThrow('The end is before the job start');
    expect(() => newTimes(job, { scheduledStart: '2027-03-06T06:00' })).toThrow('on another day');
  });
});
