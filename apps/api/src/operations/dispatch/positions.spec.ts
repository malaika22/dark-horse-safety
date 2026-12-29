import { lastPositions, milesBetween, placeOf, type Sent } from './positions';

const time = (clock: string) => new Date(`2031-03-04T${clock}:00.000Z`);
const [from, to] = [time('06:00'), time('23:00')];
const SITE = { lat: 31.5, lng: -102.5 };
const HOME = { lat: 31.9, lng: -102.1 };
const sent = (source: Sent['source'], clock: string, more: Partial<Sent> = {}): Sent => ({ source, personId: 'one', at: time(clock), place: SITE, jobId: 'job', ...more });
const pick = (rows: Sent[], homes: Parameters<typeof lastPositions>[1] = []) => lastPositions(rows, homes, from, to);
const newest = (...rows: Sent[]) => pick(rows).last.get('one')?.source;

describe('the last place a phone sent', () => {
  it('is the newest one, whatever sent it and in whatever order', () => {
    expect(newest(sent('PHOTO', '12:00'), sent('FORM', '15:00'), sent('CLOCK_IN', '07:00'))).toBe('FORM');
    const { last } = pick([sent('PHOTO', '12:00'), sent('CHECK_IN', '09:00', { personId: 'two' })]);
    expect([...last].map(([id, { source }]) => [id, source])).toEqual([['one', 'PHOTO'], ['two', 'CHECK_IN']]);
  });

  it('leaves out a place that is missing or broken, and keeps the one before it', () => {
    expect([placeOf(null, null), placeOf(0, 0), placeOf(91, 10), placeOf(10, -181), placeOf(NaN, 1), placeOf(31.5, undefined), placeOf('31', '-102')]).toEqual(Array(7).fill(null));
    expect(placeOf(0, -102.5)).toEqual({ lat: 0, lng: -102.5 });
    expect(newest(sent('CLOCK_IN', '07:00'), sent('PHOTO', '12:00', { place: null }))).toBe('CLOCK_IN');
  });

  it('leaves out another day', () => {
    expect(newest(sent('PHOTO', '05:59'), sent('FORM', '23:00'))).toBeUndefined();
    expect(newest(sent('PHOTO', '06:00'))).toBe('PHOTO');
  });

  it('never gives a place where this person clocked in from home, whatever was sent from there', () => {
    const homes = [{ personId: 'one', place: HOME }];
    const near = { lat: HOME.lat + 0.001, lng: HOME.lng };
    const away = pick([sent('CLOCK_IN', '07:00', { place: HOME }), sent('PHOTO', '12:00'), sent('CLOCK_OUT', '18:00', { place: near })], homes);
    expect(away.last.get('one')?.source).toBe('PHOTO');
    const only = pick([sent('CLOCK_IN', '07:00', { place: HOME })], homes);
    expect([only.last.size, [...only.nearHome]]).toEqual([0, ['one']]);
    // Somebody else may work there.
    expect(pick([sent('CLOCK_IN', '07:00', { place: HOME, personId: 'two' })], homes).last.has('two')).toBe(true);
  });

  it('counts a form for no job only while the person is clocked in', () => {
    const form = (clock: string) => sent('FORM', clock, { jobId: null });
    expect(newest(form('12:00'))).toBeUndefined();
    const shift = sent('CLOCK_IN', '05:00', { place: null, until: time('13:00') });
    expect(newest(shift, form('12:00'))).toBe('FORM');
    expect(newest(shift, form('14:00'))).toBeUndefined();
    expect(newest({ ...shift, until: null }, form('14:00'))).toBe('FORM');
  });

  it('measures in miles', () => {
    expect(milesBetween(SITE, SITE)).toBe(0);
    expect(milesBetween(SITE, { lat: 32.5, lng: -102.5 })).toBeCloseTo(69.1, 0);
  });
});
