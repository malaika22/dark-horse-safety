/**
 * Duplicate customers: which typed-name customers (code NM-, no NetSuite id) are the same company as another live
 * customer. load-handoff-v8.cjs mergeDuplicateCustomers merges them (rows moved, the typed one archived). Only
 * unambiguous pairs:
 *  - name: the same name once case, spacing, punctuation and "&" / "and" are ignored. Into the group's one NetSuite
 *    customer; a group of typed names only goes into the one with the most work orders (then the lowest code).
 *    A group with two or more NetSuite customers is left alone (NetSuite duplicates).
 *  - core: the client's alias rule (dhs_customer_name_aliases.json `rule`, "high" confidence): the typed name without
 *    its company suffixes has 5+ characters and equals the core of exactly one NetSuite customer.
 */
const text = (v) => (v === null || v === undefined ? '' : String(v).trim());
const nameKey = (name) => text(name).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '');
const SUFFIX = /\b(llc|inc|lp|ltd|co|corp|company|operating|energy|resources?|services?|production|oil|gas|e ?& ?p|usa|holdings?|partners)\b/g;
const coreKey = (name) => text(name).toLowerCase().replace(SUFFIX, ' ').replace(/[^a-z0-9]+/g, '');

/** customers: live ones, { id, code, name, netsuiteId, workOrders }. Returns [{ src, dst, rule }] (ids). */
function pickMerges(customers) {
  const typed = (c) => c.code.startsWith('NM-') && !c.netsuiteId;
  const groups = new Map();
  for (const c of customers) {
    const key = nameKey(c.name);
    if (key) groups.set(key, [...(groups.get(key) || []), c]);
  }
  const merges = [];
  const merged = new Set();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const netsuite = group.filter((c) => c.netsuiteId);
    const sources = group.filter(typed);
    let dst = null;
    if (netsuite.length === 1) dst = netsuite[0];
    else if (!netsuite.length && sources.length === group.length) {
      dst = [...sources].sort((a, b) => (b.workOrders || 0) - (a.workOrders || 0) || a.code.localeCompare(b.code))[0];
    }
    if (!dst) continue;
    for (const src of sources) {
      if (src.id === dst.id) continue;
      merges.push({ src: src.id, dst: dst.id, rule: 'name' });
      merged.add(src.id);
    }
  }
  const cores = new Map();
  for (const c of customers.filter((c) => c.netsuiteId)) {
    const key = coreKey(c.name);
    if (key.length >= 5) cores.set(key, cores.has(key) ? null : c);
  }
  for (const src of customers.filter(typed)) {
    const dst = !merged.has(src.id) && cores.get(coreKey(src.name));
    if (dst) merges.push({ src: src.id, dst: dst.id, rule: 'core' });
  }
  return merges;
}

module.exports = { pickMerges, nameKey, coreKey };
