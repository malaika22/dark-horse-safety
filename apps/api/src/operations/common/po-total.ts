import type { Prisma } from '@prisma/client';

type Num = Prisma.Decimal | number | string | null | undefined;

/** One PurchaseOrder row as the client sent it. */
export type PoLine = { quantity?: Num; unitPrice?: Num; lineTotal?: Num };

/** POs at or over this subtotal need an approver (list KPI and the add form use the same value). */
export const PO_APPROVAL_THRESHOLD = 3000;

const num = (v: Num) => (v == null || v === '' ? null : Number(v));
const cents = (v: number) => Math.round(v * 100) / 100;

/**
 * Money of each line of one PO: the line's total, else quantity x unit price.
 * Old client forms repeat the whole PO's TOTAL on every item row and put the item's price in COST OF ITEM
 * (unitPrice), e.g. 2025 67000524-PO: 4 rows of $532.65 = 187.30 + 92.35 + 15 + 238. When two or more lines carry
 * the same total and that total is the sum of their prices, each of those lines is worth its price instead.
 */
export function poLineAmounts(lines: PoLine[]): number[] {
  const priced = lines.filter((l) => num(l.lineTotal) != null);
  const repeated = num(priced[0]?.lineTotal);
  const price = (l: PoLine) => (num(l.unitPrice) ?? 0) * (num(l.quantity) ?? 1);
  const once =
    priced.length > 1 &&
    priced.every((l) => num(l.lineTotal) === repeated) &&
    Math.abs(priced.reduce((s, l) => s + price(l), 0) - repeated!) < 0.005;
  return lines.map((l) =>
    num(l.lineTotal) == null
      ? (num(l.quantity) ?? 0) * (num(l.unitPrice) ?? 0)
      : once
        ? price(l)
        : num(l.lineTotal)!,
  );
}

/** Total of one PO, counting a repeated form total once (see poLineAmounts). */
export function poTotal(lines: PoLine[]): number {
  return cents(poLineAmounts(lines).reduce((s, v) => s + v, 0));
}
