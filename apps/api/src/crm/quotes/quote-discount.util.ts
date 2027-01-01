const cents = (n: number) => Math.round(n * 100) / 100;

/** The discount the quote form stored in its notes ("Discount: 10%"), 0 to 100. The office's [INTERNAL] part is not read. */
export function quoteDiscountPct(notes?: string | null) {
  const pct = Number(notes?.split(/\[INTERNAL\]/i)[0]?.match(/^Discount:\s*([\d.]+)%/im)?.[1]);
  return Number.isFinite(pct) ? Math.min(100, pct) : 0;
}

/**
 * Is the discount already off the saved total? Quotes saved before the total took it off hold the plain sum of
 * their lines; those keep the total they were sent with until they are saved again.
 */
export const discountTaken = (amount: unknown, items: number, pct: number) => pct > 0 && cents(Number(amount) - items) !== 0;

/** What the saved total holds besides the lines and the discount (5 imported quotes). */
export function otherCharges(amount: unknown, items: number, pct: number) {
  const off = discountTaken(amount, items, pct) ? cents(items * (pct / 100)) : 0;
  return cents(Number(amount) - items + off);
}

/** The total to save, before tax. */
export const quoteAmount = (items: number, pct: number, other = 0) => cents(items - cents(items * (pct / 100)) + other);
