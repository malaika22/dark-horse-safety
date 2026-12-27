import { radiusFt } from './mobile-clock.service';

describe('radiusFt', () => {
  it('reads bare numbers and FT as feet, MI as miles, and falls back to 500 ft', () => {
    expect(radiusFt('1000')).toBe(1000);
    expect(radiusFt('1000 FT')).toBe(1000);
    expect(radiusFt('5 MI')).toBe(26400);
    expect(radiusFt('0.5 mi')).toBe(2640);
    expect(radiusFt(null)).toBe(500);
    expect(radiusFt('abc')).toBe(500);
  });
});
