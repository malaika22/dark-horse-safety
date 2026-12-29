import { clockMinutes, shiftInstants } from './shift-instants';

const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const iso = (r: ReturnType<typeof shiftInstants>) => [r.clockInAt?.toISOString() ?? null, r.clockOutAt?.toISOString() ?? null];

describe('shift instants', () => {
  it('reads the office text as Texas time, in winter and in summer', () => {
    expect(iso(shiftInstants({ workDate: day('2026-11-07'), clockIn: '07:05', clockOut: '17:00' }))).toEqual(['2026-11-07T13:05:00.000Z', '2026-11-07T23:00:00.000Z']);
    expect(iso(shiftInstants({ workDate: day('2026-07-07'), clockIn: '07:05', clockOut: null }))).toEqual(['2026-07-07T12:05:00.000Z', null]);
  });

  it('ends a shift past midnight on the next day', () => {
    expect(iso(shiftInstants({ workDate: day('2026-11-07'), clockIn: '22:00', clockOut: '06:00' }))).toEqual(['2026-11-08T04:00:00.000Z', '2026-11-08T12:00:00.000Z']);
  });

  it('keeps the real end of a shift longer than a day', () => {
    const e = { workDate: day('2026-11-07'), clockIn: '07:00', clockOut: '09:00', clockInAt: new Date('2026-11-07T13:00:12.000Z'), clockOutAt: new Date('2026-11-08T15:00:30.000Z') };
    expect(iso(shiftInstants(e))).toEqual(['2026-11-07T13:00:12.000Z', '2026-11-08T15:00:30.000Z']);
  });

  it('follows the text once the office corrects it', () => {
    const e = { workDate: day('2026-11-07'), clockIn: '06:30', clockOut: '17:00', clockInAt: new Date('2026-11-07T13:00:12.000Z'), clockOutAt: new Date('2026-11-07T23:00:00.000Z') };
    expect(iso(shiftInstants(e))).toEqual(['2026-11-07T12:30:00.000Z', '2026-11-07T23:00:00.000Z']);
  });

  it('gives null for text that is not a clock time', () => {
    expect(['25:00', '', null, 'n/a'].map((v) => clockMinutes(v))).toEqual([null, null, null, null]);
    expect([clockMinutes('7:05 PM'), clockMinutes('12:00 AM')]).toEqual([1145, 0]);
  });
});
