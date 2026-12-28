import { poLineAmounts, poTotal } from './po-total';

describe('poTotal', () => {
  it('counts a total that an old form repeats on every item row once (2025 67000524-PO)', () => {
    const lines = [187.3, 92.35, 15, 238].map((unitPrice) => ({
      quantity: null,
      unitPrice,
      lineTotal: '532.65',
    }));
    expect(poTotal(lines)).toBe(532.65);
  });

  it('adds lines that each carry their own total', () => {
    expect(
      poTotal([
        { quantity: 2, unitPrice: 45, lineTotal: 90 },
        { quantity: 1, unitPrice: 3858.74, lineTotal: 3858.74 },
      ]),
    ).toBe(3948.74);
  });

  it('keeps two equal line totals that are not the sum of the prices', () => {
    expect(
      poTotal([
        { quantity: 2, unitPrice: 45, lineTotal: 90 },
        { quantity: 2, unitPrice: 45, lineTotal: 90 },
      ]),
    ).toBe(180);
  });

  it('uses quantity x unit price when a line has no total, and 0 for empty section rows', () => {
    expect(
      poTotal([
        { quantity: 3, unitPrice: 45 },
        { quantity: null, unitPrice: null, lineTotal: null },
      ]),
    ).toBe(135);
    expect(poTotal([])).toBe(0);
  });

  it('gives each line of a repeated-total form its own price (2026 36000678-PO: one of two $250 boards billed)', () => {
    const lines = [
      { unitPrice: '250.00', lineTotal: '500.00' },
      { unitPrice: '250.00', lineTotal: '500.00' },
    ];
    expect(poLineAmounts(lines)).toEqual([250, 250]);
    expect(poTotal(lines)).toBe(500);
  });
});
