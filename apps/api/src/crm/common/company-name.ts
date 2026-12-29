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
  const key = companyKey(typed ?? '');
  if (!key) return [];
  return customers.filter((c) => companyKey(c.name) === key || companyKey(c.legalEntityName ?? '') === key);
}
