/** The crew table of the HR dashboard: only what is on file, and nothing said about what is not. */

export type CrewJob = {
  employeeId: string | null;
  workOrder: { id: string; code: string; serviceDate: Date | null; customer: { name: string } | null };
};

/**
 * Each person's jobs in the cycle, with forms filed out of all of them. `missing` holds the ids the Compliance docs
 * tile counts as having no filed form, so a person's figure and the tile can't disagree.
 */
export function crewDocs(jobs: CrewJob[], missing: Set<string>) {
  const byPerson = new Map<string, { filed: number; total: number; open: CrewJob['workOrder'][] }>();
  for (const { employeeId, workOrder } of jobs) {
    if (!employeeId) continue;
    const docs = byPerson.get(employeeId) ?? { filed: 0, total: 0, open: [] };
    docs.total += 1;
    if (missing.has(workOrder.id)) docs.open.push(workOrder);
    else docs.filed += 1;
    byPerson.set(employeeId, docs);
  }
  return byPerson;
}

/** What the filed forms say about the bonus. No jobs: nothing is measured, so nothing is said. */
export function docsTrack(docs?: { filed: number; total: number }) {
  if (!docs?.total) return null;
  if (docs.filed === docs.total) return 'ON TRACK';
  return docs.filed / docs.total < 0.5 ? 'AT RISK' : 'PARTIAL';
}

/** From the latest expiry date of each of the person's certificates (a renewed one counts by its new date). */
export function certState(expiries: Date[], today: Date, soon: Date) {
  if (!expiries.length) return 'NO EXPIRY ON FILE';
  const first = Math.min(...expiries.map((d) => d.getTime()));
  if (first < today.getTime()) return 'EXPIRED';
  return first <= soon.getTime() ? 'EXPIRING' : 'NONE EXPIRING SOON';
}
