import { lineUnit, type BillDocument } from '../work-orders/work-order-detail';

/** Jobs this many days after a quote may have come from it. */
export const POSSIBLE_JOB_DAYS = 365;

/** Both days "YYYY-MM-DD". */
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export const mayHaveComeFrom = (quoteDay: string, jobDay: string | null) => {
  if (!jobDay) return false;
  const days = daysBetween(quoteDay, jobDay);
  return days >= 0 && days <= POSSIBLE_JOB_DAYS;
};

/** "DHS-1024 AIR TRUCK (RENTAL PER DAY)" and "Air Truck" are the same item: no code, no brackets, no plural. */
export function itemKey(name: string) {
  const plain = name
    .toUpperCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/^\s*(DHS-\d+|\d{3}-\d{4})[A-Z]?\s+/, '')
    .replace(/[^A-Z0-9#]+/g, ' ')
    .replace(/ RENTALS?(?= |$)/g, '')
    .trim();
  if (/\bMILE(AGE|S)?\b/.test(plain)) return 'MILEAGE';
  return plain
    .split(' ')
    .filter(
      (word, i, all) =>
        !(i > 0 && i === all.length - 1 && /^[A-Z]$/.test(word)),
    )
    .map((word) => (word.length > 3 ? word.replace(/([^S])S$/, '$1') : word))
    .join(' ');
}

/** Mileage and technician time are on most tickets at one price, so they say little about which quote a job is from. */
export const isEverydayItem = (name: string) =>
  itemKey(name) === 'MILEAGE' ||
  lineUnit(name) === 'HOUR' ||
  /\bTECH|\bLABOR/i.test(name);

export type SameItem = { item: string; samePrice: boolean; everyday: boolean };

/** The quote's items that were also charged on a job, each once, telling ones first. */
export function sameItems(
  quoteLines: { item: string; rate: unknown }[],
  documents: Pick<BillDocument, 'lines'>[],
): SameItem[] {
  const prices = new Map<string, Set<number | null>>();
  // What the office took off or put on says nothing about the items that were done.
  for (const line of documents.flatMap((d) => d.lines).filter((l) => !l.office)) {
    const key = itemKey(line.item);
    prices.set(key, (prices.get(key) ?? new Set()).add(line.unitPrice));
  }
  const found = new Map<string, SameItem>();
  for (const { item, rate } of quoteLines) {
    const key = itemKey(item);
    const charged = key ? prices.get(key) : undefined;
    if (!charged) continue;
    const samePrice =
      charged.has(Number(rate)) || Boolean(found.get(key)?.samePrice);
    found.set(key, {
      item: found.get(key)?.item ?? item,
      samePrice,
      everyday: isEverydayItem(item),
    });
  }
  return [...found.values()].sort(
    (a, b) =>
      Number(a.everyday) - Number(b.everyday) ||
      Number(b.samePrice) - Number(a.samePrice),
  );
}

/**
 * The one rule that says a job on file belongs to a quote, for the suggestions and for any automatic step: the same
 * customer, the job on the day of the quote or in the year after, and an item of the quote charged on the job at the same
 * unit price. Mileage and technician time never count alone: with them the match would be one on customer and date.
 * Null when it does not hold.
 */
export function matchJob(
  quote: { customerId: string; day: string; lines: { item: string; rate: unknown }[] },
  job: { customerId: string; day: string | null; documents: Pick<BillDocument, 'lines'>[] },
) {
  if (quote.customerId !== job.customerId || !mayHaveComeFrom(quote.day, job.day)) return null;
  const same = sameItems(quote.lines, job.documents);
  return same.some((item) => item.samePrice && !item.everyday) ? { days: daysBetween(quote.day, job.day!), same } : null;
}

/** Most telling items first, then same price, then the soonest. */
export function byLikelihood<T extends { days: number; same: SameItem[] }>(
  a: T,
  b: T,
) {
  const telling = (j: T) => j.same.filter((s) => !s.everyday);
  return (
    telling(b).length - telling(a).length ||
    telling(b).filter((s) => s.samePrice).length -
      telling(a).filter((s) => s.samePrice).length ||
    a.days - b.days
  );
}

const digits = (phone: string | null | undefined) =>
  (phone ?? '').replace(/\D/g, '');
/** "C-432-555-0100 ext 4" → "4325550100"; null when it holds no full number. */
export const phoneKey = (phone: string | null | undefined) => {
  const all = digits(phone);
  const ten =
    all.length > 10 && all.startsWith('1')
      ? all.slice(1, 11)
      : all.slice(0, 10);
  return ten.length === 10 ? ten : null;
};

type ContactRow = {
  fullName: string;
  email: string | null;
  mobile: string | null;
  officePhone: string | null;
};

/** The customer's contacts with the email or phone typed on the quote. Never by name alone; the same name goes first. */
export function matchContacts<T extends ContactRow>(
  contacts: T[],
  typed: { name: string | null; email: string | null; phone: string | null },
) {
  const email = typed.email?.trim().toLowerCase() || null;
  const phone = phoneKey(typed.phone);
  const name = typed.name?.trim().toLowerCase();
  return contacts
    .flatMap((contact) => {
      const by = [
        ...(email && contact.email?.trim().toLowerCase() === email
          ? ['email' as const]
          : []),
        ...(phone &&
        [contact.mobile, contact.officePhone].some((p) => phoneKey(p) === phone)
          ? ['phone' as const]
          : []),
      ];
      return by.length ? [{ contact, by }] : [];
    })
    .sort(
      (a, b) =>
        Number(b.contact.fullName.trim().toLowerCase() === name) -
          Number(a.contact.fullName.trim().toLowerCase() === name) ||
        b.by.length - a.by.length,
    );
}
