import { joinPriceList, matchesFilter, priceListFigures, sameItemIgnoringCode, sortPriceList, type PriceListFilter } from './price-list.join';

const item = (id: string, name: string, more: object = {}) => ({ id, code: `NSI-H-${id}`, name, category: 'UNCLASSIFIED', netsuiteItemId: null as string | null, ...more });
const price = (id: string, name: string, dhsRate: number, more: object = {}) => ({
  id, code: `IRM-H-${id}`, name, dhsRate, netsuiteItemId: null as string | null, netsuiteRate: null as number | null, unit: null as string | null,
  effectiveFrom: null, effectiveDetail: '2023 LIST PRICE', ...more,
});

const rows = joinPriceList(
  [
    item('1', 'QA AIR TRAILER (PER DAY)', { netsuiteItemId: '11', category: 'FIELD SERVICES' }),
    item('2', 'QA SPECTACLE KIT'),
    item('3', 'QA Harness  Rental', { netsuiteItemId: '33' }),
    item('4', 'QA CLASS', { netsuiteItemId: '44', category: 'TRAINING SERVICES' }),
    item('5', 'QA MASK', { netsuiteItemId: '55' }),
  ],
  [
    price('p1', 'QA AIR TRAILER (PER DAY)', 100, { netsuiteItemId: '11', netsuiteRate: 120.5 }),
    price('p3', ' qa harness rental ', 40, { netsuiteItemId: '33', netsuiteRate: 40, unit: 'WEEK' }),
    price('p5', 'QA MASK', 0, { netsuiteItemId: '55' }),
    price('p6', 'QA PRICE ONLY', 7),
  ],
  new Map([['44', 250]]),
  new Map([['QA HARNESS RENTAL', new Set(['c1', 'c2'])]]),
);
const row = (name: string) => rows.find((one) => one.name === name)!;
const names = (filter: PriceListFilter) => rows.filter((one) => matchesFilter(one, filter)).map((one) => one.name);

describe('the price list as one list', () => {
  it('has every item once, with or without a price, and a price without its item', () => {
    expect(rows.map((one) => one.name)).toEqual(['QA AIR TRAILER (PER DAY)', 'QA SPECTACLE KIT', 'QA Harness  Rental', 'QA CLASS', 'QA MASK', 'QA PRICE ONLY']);
    expect(row('QA SPECTACLE KIT')).toMatchObject({ listPrice: null, netsuitePrice: null, difference: null, compared: null, category: null, customerCount: 0 });
    expect(row('QA PRICE ONLY')).toMatchObject({ id: 'p6', listPrice: 7, itemCode: null, priceCode: 'IRM-H-p6' });
  });

  it('ties a name that differs only in case or spaces', () => {
    expect(row('QA Harness  Rental')).toMatchObject({ listPrice: 40, unit: 'WEEK', compared: 'SAME', customerCount: 2 });
  });

  it('keeps a second price of the same name as a row instead of dropping it', () => {
    const twice = joinPriceList([item('1', 'QA X')], [price('a', 'QA X', 1), price('b', 'qa x', 2)], new Map(), new Map());
    expect(twice.map((one) => one.listPrice)).toEqual([1, 2]);
  });

  it("compares with NetSuite's price, read from its own list when no price was saved with the item", () => {
    expect(row('QA AIR TRAILER (PER DAY)')).toMatchObject({ unit: 'DAY', difference: 20.5, compared: 'DIFFERS' });
    expect(row('QA CLASS')).toMatchObject({ listPrice: null, netsuitePrice: 250, difference: null, compared: null });
    // Free is a price; NetSuite holding none is not "no difference".
    expect(row('QA MASK')).toMatchObject({ listPrice: 0, compared: 'NO_PRICE' });
  });

  it('filters, and every figure is the number its filter shows', () => {
    expect(names({ price: 'none' })).toEqual(['QA SPECTACLE KIT', 'QA CLASS']);
    expect(names({ netsuite: 'no' })).toEqual(['QA SPECTACLE KIT', 'QA PRICE ONLY']);
    expect(names({ q: ' harness rental' })).toEqual(['QA Harness  Rental']);
    expect(names({ q: '44' })).toEqual(['QA CLASS']);
    const figures = priceListFigures(rows, {});
    expect(figures).toMatchObject({ all: 6, withPrice: 4, noPrice: 2, withNetsuite: 4, noNetsuite: 2, differs: 1, same: 1, noNetsuitePrice: 1 });
    expect(figures.categories).toEqual([
      { value: 'FIELD SERVICES', label: 'FIELD SERVICES', n: 1 },
      { value: 'TRAINING SERVICES', label: 'TRAINING SERVICES', n: 1 },
      { value: 'NONE', label: 'NONE', n: 4 },
    ]);
    for (const one of figures.categories) expect(names({ category: one.value })).toHaveLength(one.n);
    expect(priceListFigures(rows, { price: 'none' }).categories.map((one) => one.n)).toEqual([1, 1]);
  });

  it('sorts by amount, with no amount last both ways', () => {
    const order = (desc: boolean) => sortPriceList(rows, 'listPrice', desc).map((one) => one.listPrice);
    expect(order(false)).toEqual([0, 7, 40, 100, null, null]);
    expect(order(true)).toEqual([100, 40, 7, 0, null, null]);
  });
});

describe('sameItemIgnoringCode', () => {
  it('treats the coded Items_RD name and the bare Items918 name as one item', () => {
    expect(sameItemIgnoringCode('200-0001 ADVERSE WEATHER TRAINING', 'ADVERSE WEATHER TRAINING')).toBe(true);
    expect(sameItemIgnoringCode('DHS-1015 AIR TRUCK', 'air truck ')).toBe(true);
  });

  it('keeps different items apart', () => {
    expect(sameItemIgnoringCode('200-0001 ADVERSE WEATHER TRAINING', 'FIRST AID TRAINING')).toBe(false);
  });
});
