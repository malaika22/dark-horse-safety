import type { ItemRateMapping, NetSuiteItemMapping } from '@prisma/client';
import { lineUnit } from '../work-orders/work-order-detail';

/** One item in both tables: the same name, whatever its case or spaces. */
export const priceKey = (name: string) => name.trim().replace(/\s+/g, ' ').toUpperCase();

/**
 * The client's catalog lists many NetSuite items twice: Items_RD with the item code ("200-0001 ADVERSE WEATHER TRAINING")
 * and Items918 without it ("ADVERSE WEATHER TRAINING"). Both rows are client data and rightly share one NetSuite ID.
 */
export function sameItemIgnoringCode(a: string, b: string): boolean {
  const bare = (name: string) => priceKey(name).replace(/^[A-Z0-9]+-\d+\s+/, '');
  return bare(a) === bare(b);
}

/** Rows the client's files made (NSI-H- and IRM-H-): their names tie them to the tickets and to the next load. */
export const isClientItem = (code: string) => /^(NSI|IRM)-H-/.test(code);

type Item = Pick<NetSuiteItemMapping, 'id' | 'code' | 'name' | 'category' | 'netsuiteItemId'>;
type Price = Pick<ItemRateMapping, 'id' | 'code' | 'name' | 'netsuiteItemId' | 'unit' | 'effectiveFrom' | 'effectiveDetail'> & {
  dhsRate: { toString(): string };
  netsuiteRate: { toString(): string } | null;
};

/** SAME, DIFFERS, or NO_PRICE: it has a NetSuite ID and NetSuite holds no price for it. Null: nothing to compare. */
export type Compared = 'SAME' | 'DIFFERS' | 'NO_PRICE' | null;

const id = (value: string | null | undefined) => value?.trim() || null;

export function joinPriceList<I extends Item, P extends Price>(
  items: I[],
  prices: P[],
  /** NetSuite's own price by NetSuite ID (the client's NetSuite item export). */
  directory: Map<string, number>,
  /** The customers with a price of their own, by item name. */
  customers: Map<string, Set<string>>,
) {
  const byName = new Map<string, P>();
  const spare: P[] = [];
  for (const price of prices) {
    const key = priceKey(price.name);
    if (byName.has(key)) spare.push(price);
    else byName.set(key, price);
  }
  const row = (item: I | null, price: P | null) => {
    const { name, code } = (item ?? price)!;
    const netsuiteId = id(item?.netsuiteItemId) ?? id(price?.netsuiteItemId);
    const listPrice = price ? Number(price.dhsRate) : null;
    const netsuitePrice = price?.netsuiteRate != null ? Number(price.netsuiteRate) : netsuiteId ? (directory.get(netsuiteId) ?? null) : null;
    const difference = listPrice != null && netsuitePrice != null ? Math.round((netsuitePrice - listPrice) * 100) / 100 : null;
    const compared: Compared = difference != null ? (difference ? 'DIFFERS' : 'SAME') : netsuiteId && netsuitePrice == null ? 'NO_PRICE' : null;
    const category = item?.category?.trim().toUpperCase();
    return {
      id: (item ?? price)!.id,
      name,
      /** Null: the client's files give none. */
      category: category && category !== 'UNCLASSIFIED' ? category : null,
      /** The unit saved with the price, else the one its name states. */
      unit: price?.unit?.trim().toUpperCase() || lineUnit(name),
      listPrice,
      /** "2023 LIST PRICE", or null when the price was set in the app (see priceSince). */
      priceFrom: price?.effectiveDetail?.trim() || null,
      priceSince: price?.effectiveFrom ?? null,
      netsuiteId,
      netsuitePrice,
      /** What NetSuite charges more than the list price; below zero: less. */
      difference,
      compared,
      customerCount: customers.get(priceKey(name))?.size ?? 0,
      itemCode: item?.code ?? null,
      priceCode: price?.code ?? null,
      imported: isClientItem(code),
      item,
      price,
    };
  };
  const rows = items.map((item) => {
    const key = priceKey(item.name);
    const price = byName.get(key) ?? null;
    byName.delete(key);
    return row(item, price);
  });
  // A price whose item is not in the item table is still a price: it gets a row of its own.
  return [...rows, ...[...byName.values(), ...spare].map((price) => row(null, price))];
}

export type PriceListRow = ReturnType<typeof joinPriceList>[number];
export type PriceListFilter = { q?: string; price?: string; netsuite?: string; compare?: string; category?: string };

/** `category` "NONE": the items without one. */
export const NO_CATEGORY = 'NONE';
const COMPARE: Record<string, Compared> = { same: 'SAME', differs: 'DIFFERS', none: 'NO_PRICE' };

export function matchesFilter(row: Omit<PriceListRow, 'item' | 'price'>, filter: PriceListFilter) {
  const q = priceKey(filter.q ?? '');
  return (
    (!q || [row.name, row.netsuiteId, row.category, row.itemCode, row.priceCode].some((text) => text && priceKey(text).includes(q))) &&
    (!filter.price || (filter.price === 'set') === (row.listPrice != null)) &&
    (!filter.netsuite || (filter.netsuite === 'yes') === (row.netsuiteId != null)) &&
    (!filter.compare || row.compared === COMPARE[filter.compare]) &&
    (!filter.category || (row.category ?? NO_CATEGORY) === filter.category.toUpperCase())
  );
}

/** How many rows each filter gives, so every number on the page is the number its click shows. */
export function priceListFigures(rows: PriceListRow[], filter: PriceListFilter) {
  const { q, category, ...figures } = filter;
  const n = (list: PriceListRow[], one: PriceListFilter) => list.filter((row) => matchesFilter(row, one)).length;
  const base = rows.filter((row) => matchesFilter(row, { q, category }));
  const categories = new Map<string, number>();
  for (const row of rows) if (matchesFilter(row, { q, ...figures })) categories.set(row.category ?? NO_CATEGORY, (categories.get(row.category ?? NO_CATEGORY) ?? 0) + 1);
  return {
    all: base.length,
    withPrice: n(base, { price: 'set' }),
    noPrice: n(base, { price: 'none' }),
    withNetsuite: n(base, { netsuite: 'yes' }),
    noNetsuite: n(base, { netsuite: 'no' }),
    differs: n(base, { compare: 'differs' }),
    same: n(base, { compare: 'same' }),
    noNetsuitePrice: n(base, { compare: 'none' }),
    categories: [...categories]
      .map(([value, count]) => ({ value, label: value, n: count }))
      .sort((a, b) => Number(a.value === NO_CATEGORY) - Number(b.value === NO_CATEGORY) || a.label.localeCompare(b.label)),
  };
}

const SORT: Record<string, (row: PriceListRow) => string | number | null> = {
  name: (row) => row.name,
  category: (row) => row.category,
  code: (row) => row.itemCode ?? row.priceCode,
  listPrice: (row) => row.listPrice,
  netsuitePrice: (row) => row.netsuitePrice,
  // The size of the gap, whichever way it goes.
  difference: (row) => (row.difference == null ? null : Math.abs(row.difference)),
  customers: (row) => row.customerCount,
};

/** Rows with nothing in the sorted column come last, both ways. */
export function sortPriceList(rows: PriceListRow[], sort = 'name', desc = false) {
  const value = Object.hasOwn(SORT, sort) ? SORT[sort] : SORT.name;
  const collator = new Intl.Collator('en', { numeric: true });
  return [...rows].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    if ((x == null) !== (y == null)) return x == null ? 1 : -1;
    const order = typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x ?? ''), String(y ?? ''));
    return (desc ? -order : order) || collator.compare(a.name, b.name) || a.id.localeCompare(b.id);
  });
}
