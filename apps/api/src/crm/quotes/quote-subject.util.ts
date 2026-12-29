import { isEverydayItem, itemKey } from './quote-jobs.util';

/** The item's name without the client's item code: "300-0001 SITE SAFETY" → "SITE SAFETY". */
export const itemName = (item: string) =>
  item.replace(/^\s*(DHS-\d+|\d{3}-\d{4})[A-Z]?\s+(?=\S)/, '').trim();

/** What a quote is for in one line: the job information typed on the form, else its first items, telling ones first. */
export function quoteSubject(
  jobInformation: string | null | undefined,
  items: string[],
) {
  // "N/A" says nothing, alone or before the real text ("N/a - increase the count").
  const typed = (jobInformation ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(n\/a|none)(\s*[-,:.]\s*|$)/i, '');
  if (typed) return typed;
  const byKey = new Map(
    items.map((item) => [
      itemKey(item),
      item
        .replace(/\([^)]*\)/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    ]),
  );
  const names = [...byKey.values()]
    .filter(Boolean)
    .sort((a, b) => Number(isEverydayItem(a)) - Number(isEverydayItem(b)))
    .map(itemName);
  const [one, two] = names;
  const more = names.length - 2;
  return !one
    ? null
    : !two
      ? one
      : more > 0
        ? `${one}, ${two} and ${more} more`
        : `${one} and ${two}`;
}
