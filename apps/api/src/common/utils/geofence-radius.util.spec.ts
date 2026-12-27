import { effectiveRadius, parseRadiusFt } from './geofence-radius.util';

describe('parseRadiusFt', () => {
  it('reads feet, miles, meters and km; a bare number is feet', () => {
    expect(parseRadiusFt('1000')).toBe(1000);
    expect(parseRadiusFt('1,000 FT')).toBe(1000);
    expect(parseRadiusFt('5 MI')).toBe(26400);
    expect(parseRadiusFt('0.5 mi')).toBe(2640);
    expect(parseRadiusFt('150 m')).toBe(492);
    expect(parseRadiusFt('1 km')).toBe(3281);
  });
  it('gives null for empty, unknown units or zero', () => {
    expect(parseRadiusFt(null)).toBeNull();
    expect(parseRadiusFt('abc')).toBeNull();
    expect(parseRadiusFt('5 yards')).toBeNull();
    expect(parseRadiusFt('0')).toBeNull();
  });
});

describe('effectiveRadius', () => {
  it('takes the most specific readable radius, else 500 ft', () => {
    expect(effectiveRadius('0.1 MI', '300', '1000', '2000').ft).toBe(528);
    expect(effectiveRadius(null, '300', '1000', '2000').ft).toBe(300);
    expect(effectiveRadius(null, 'n/a', '1000 ft', null)).toEqual({ raw: '1000 ft', ft: 1000 });
    expect(effectiveRadius(null, null, null, '200 m').ft).toBe(656);
    expect(effectiveRadius()).toEqual({ raw: '500 FT', ft: 500 });
  });
});
