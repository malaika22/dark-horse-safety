export type ListChoice = { value: string; label: string; n: number };

/**
 * The number next to every filter choice of a list: the rows it gives with the other filters that are on. `values`: what a
 * row counts under for each filter. `all`: the rows with every filter but the `figures`, the ones on top of the list.
 */
export function countChoices<T, K extends string>(
  rows: T[],
  asked: Partial<Record<NoInfer<K>, string>>,
  values: Record<K, (row: T) => Array<{ value: string; label: string }>>,
  figures: NoInfer<K>[],
) {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const keys = Object.keys(values) as K[];
  const counted = Object.fromEntries(keys.map((key) => [key, new Map<string, ListChoice>()])) as Record<K, Map<string, ListChoice>>;
  let all = 0;
  for (const row of rows) {
    const failed = keys.filter((key) => asked[key] && !values[key](row).some(({ value }) => same(value, asked[key]!)));
    if (failed.every((key) => figures.includes(key))) all += 1;
    for (const key of keys) {
      // A choice also counts a row that only its own filter leaves out.
      if (!failed.every((other) => other === key)) continue;
      // Once each: a contact can be linked to its main customer twice.
      for (const [id, own] of new Map(values[key](row).map((one) => [one.value.toLowerCase(), one]))) {
        const choice = counted[key].get(id) ?? { ...own, n: 0 };
        choice.n += 1;
        counted[key].set(id, choice);
      }
    }
  }
  return {
    all,
    choices: Object.fromEntries(keys.map((key) => [key, [...counted[key].values()].sort((a, b) => a.label.localeCompare(b.label))])) as Record<K, ListChoice[]>,
  };
}
