/** "Viva. Energy" and "VIVA ENERGY SERVICES, LLC" are the same company: no case, signs, "&" or company endings. */
export function companyKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(
      /\b(llc|inc|incorporated|ltd|limited|co|company|corp|corporation|lp|llp|plc|partners|holdings|services)\b/g,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

type Named = { name: string; legalEntityName?: string | null };

/** The customers whose name is the typed one, compared strictly: one of them is a probable match, several are not. */
export function customersNamed<T extends Named>(typed: string | null | undefined, customers: T[]): T[] {
  return customersByName(customers)(typed ?? '').customers;
}

/** The same for many typed names: the customers are read once. `key` is empty when the name says nothing. */
export function customersByName<T extends Named>(customers: T[]) {
  const byKey = new Map<string, Set<T>>();
  for (const customer of customers)
    for (const key of [companyKey(customer.name), companyKey(customer.legalEntityName ?? '')])
      if (key) byKey.set(key, (byKey.get(key) ?? new Set<T>()).add(customer));
  return (typed: string) => {
    const key = companyKey(typed);
    return { key, customers: [...(byKey.get(key) ?? [])] };
  };
}
