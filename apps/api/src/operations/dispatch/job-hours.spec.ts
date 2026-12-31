import { clockTime, hoursWords, meet, spanOf } from './job-hours';

const date = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const span = (day: string, startTime: string | null, endTime: string | null, job = {}) => spanOf({ day, startTime, endTime, job });
/** Mar 10 to Mar 12. */
const threeDays = { serviceDate: date('2030-03-10'), serviceEndDate: date('2030-03-12') };

describe('the hours of a job', () => {
  it('reads a time however it was saved, and never guesses one', () => {
    expect(['06:00', '6:05', '2030-03-10T06:00', '6:00 AM', '12:30 am', '1:15 PM', '2030-03-10 18:00:00'].map(clockTime)).toEqual(['06:00', '06:05', '06:00', '06:00', '00:30', '13:15', '18:00']);
    expect(['', null, 'SOON', '25:00', '2030-03-10'].map(clockTime)).toEqual([null, null, null, null, null]);
  });

  it('ends the next morning when the end is before the start; the same time twice is no end', () => {
    expect(span('2030-03-10', '22:00', '06:00')).toEqual({ from: '2030-03-10', to: '2030-03-11', start: '2030-03-10T22:00', end: '2030-03-11T06:00' });
    expect(span('2030-12-31', '22:00', '06:00').to).toBe('2031-01-01');
    expect(span('2030-03-10', '06:00', '06:00').end).toBeNull();
  });

  it("runs to the job's last day, and keeps its length when it is moved", () => {
    expect(span('2030-03-10', '06:00', '14:00', threeDays).end).toBe('2030-03-12T14:00');
    expect(span('2030-03-11', '06:00', '14:00', threeDays).to).toBe('2030-03-12');
    expect(span('2030-04-01', '06:00', '14:00', threeDays).to).toBe('2030-04-03');
    // Only the planned end names the last day.
    expect(span('2030-03-10', '22:00', '06:00', { serviceDate: date('2030-03-10'), scheduledEnd: '2030-03-11T06:00' }).end).toBe('2030-03-11T06:00');
    expect(span('2030-03-10', null, null, { serviceDate: date('2030-03-10'), serviceEndDate: date('2030-03-01') }).to).toBe('2030-03-10');
  });

  it('compares real moments: back to back is no overlap, a missing time is unsure, another day says nothing', () => {
    const morning = span('2030-03-10', '06:00', '11:00');
    const how = (...other: Parameters<typeof span>) => [meet(morning, span(...other)), meet(span(...other), morning)];
    expect(how('2030-03-10', '11:00', '15:00')).toEqual(['BESIDE', 'BESIDE']);
    expect(how('2030-03-10', '10:59', '15:00')).toEqual(['OVERLAP', 'OVERLAP']);
    expect(how('2030-03-10', '07:00', '08:00')).toEqual(['OVERLAP', 'OVERLAP']);
    expect(how('2030-03-09', '22:00', '06:00')).toEqual(['BESIDE', 'BESIDE']);
    expect(how('2030-03-09', '22:00', '06:01')).toEqual(['OVERLAP', 'OVERLAP']);
    expect(how('2030-03-10', '12:00', null)).toEqual(['UNSURE', 'UNSURE']);
    expect(how('2030-03-08', null, null, { serviceDate: date('2030-03-08'), serviceEndDate: date('2030-03-10') })).toEqual(['UNSURE', 'UNSURE']);
    expect(how('2030-03-11', null, null)).toEqual(['APART', 'APART']);
    expect(meet(span('2030-03-10', '06:00', '14:00', threeDays), span('2030-03-11', '08:00', '09:00'))).toBe('OVERLAP');
  });

  it('says the hours, the days when they matter, and what is missing', () => {
    const words = (...of: Parameters<typeof span>) => hoursWords(span(...of), '2030-03-10');
    expect(words('2030-03-10', '06:00', '11:00')).toBe('6:00 AM to 11:00 AM');
    expect(words('2030-03-10', null, '11:00')).toBe('until 11:00 AM, no start time');
    expect(words('2030-03-10', null, null)).toBe('no hours set');
    expect(words('2030-03-09', '22:00', '06:00')).toBe('Mar 9 10:00 PM to Mar 10 6:00 AM');
    expect(words('2030-03-10', null, null, threeDays)).toBe('Mar 10 to Mar 12, no hours set');
  });
});
