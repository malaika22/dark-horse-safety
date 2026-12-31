import { changedTime, clockMinutes, shiftInstants, workedHours } from './shift-instants';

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

describe('hours of a changed time', () => {
  const at = (hm: string, d = '2026-11-07') => new Date(`${d}T${hm}:00.000Z`);
  // 22:00 to 06:00 in Texas, the next day.
  const night = { workDate: day('2026-11-07'), clockIn: '22:00', clockOut: '06:00', billable: true, payrollHours: null };

  it('counts past midnight, without the pauses', () => {
    const pause = { startedAt: at('06:00', '2026-11-08'), endedAt: at('06:30', '2026-11-08') };
    expect(changedTime(night, { clockOut: '07:15' }, [pause])).toMatchObject({ clockOut: '07:15', hours: 8.75, workHours: 8.75, billableHours: 8.75, payrollHours: undefined });
    expect(changedTime({ ...night, billable: false, payrollHours: 8 }, {}, [])).toMatchObject({ hours: 8, billableHours: 0, nonBillableHours: 8, payrollHours: 8 });
    expect(changedTime({ ...night, clockOut: null }, {}, [])).toBeNull();
  });

  it('takes off only the part of a pause inside the shift, and one never ended until the end', () => {
    expect(workedHours(at('08:00'), at('16:00'), [{ startedAt: at('07:00'), endedAt: at('09:00') }])).toBe(7);
    expect(workedHours(at('08:00'), at('16:00'), [{ startedAt: at('15:00'), endedAt: null }])).toBe(7);
    expect(workedHours(at('08:00'), at('16:00'), [{ startedAt: at('17:00'), endedAt: at('18:00') }])).toBe(8);
  });
});
