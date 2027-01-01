/** A value to pick in a filter, and how many rows it gives with every other filter as it is. */
export type Choice = { value: string; label: string; n: number };

/**
 * Filters a list that is worked out in memory, and counts every value of every filter with the same rule, so a number on
 * the page is always the number of rows it opens. `valuesOf`: what a row answers to in each filter.
 * shortcut: reads every row on each request, move a list to SQL once it passes some ten thousand rows.
 */
export function listView<Row, Key extends string>(
  rows: Row[],
  picked: Partial<Record<NoInfer<Key>, string | undefined>>,
  valuesOf: Record<Key, (row: Row) => Array<string | { value: string; label: string }>>,
) {
  const keys = Object.keys(valuesOf) as Key[];
  const read = rows.map((row) => ({
    row,
    values: Object.fromEntries(
      keys.map((key) => [key, valuesOf[key](row).map((one) => (typeof one === 'string' ? { value: one, label: one } : one))]),
    ) as Record<Key, Array<{ value: string; label: string }>>,
  }));
  const fits = ({ values }: (typeof read)[number], but?: Key) =>
    keys.every((key) => key === but || !picked[key] || values[key].some(({ value }) => value === picked[key]));
  const choices = Object.fromEntries(
    keys.map((key) => {
      const found = new Map<string, Choice>();
      for (const one of read) {
        if (!fits(one, key)) continue;
        for (const { value, label } of one.values[key]) {
          const choice = found.get(value) ?? { value, label, n: 0 };
          choice.n += 1;
          found.set(value, choice);
        }
      }
      return [key, [...found.values()].sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }))];
    }),
  ) as Record<Key, Choice[]>;
  return { rows: read.filter((one) => fits(one)).map(({ row }) => row), choices };
}

/** Does any of these hold the typed text? An empty search finds everything. */
export function holdsText(q: string | undefined, values: Array<string | null | undefined>) {
  const text = (q ?? '').trim().toLowerCase();
  return !text || values.some((value) => value?.toLowerCase().includes(text));
}
