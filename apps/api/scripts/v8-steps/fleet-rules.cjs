/**
 * Unaccounted equipment from the client's asset register: every asset with Status "Unconfirmed" (not on its truck's
 * latest inventory; the register's Needs Review sheet and Reports RPT-22 list the same 65) gets one UnaccountedAsset
 * row, so the Unaccounted screen, the asset pages and the Fleet dashboard show them.
 *  - code, name and truck from the register (Asset #, Description, Current Truck);
 *  - marked missing on the day it was last seen ("Last Inspected", date-only at UTC midnight);
 *  - "Last Inspected By" goes in lastSeenBy, not lastHolder: who last recorded it is not who holds it;
 *  - no replacement value (the client data has none), so the screen shows "—";
 *  - the register's notes, condition, times reported and trucks seen on go in the row's history.
 * A code that already has a row (any status, reported in the app or loaded before) is left alone, so a second run
 * changes 0 and a recovered item is never put back. Nothing is deleted. `run(prisma)` returns counts.
 */
const clean = (v) =>
  String(v ?? '')
    .replace(/[·•]/g, ' - ')
    .replace(/[—–−]/g, '-')
    .replace(/×/g, 'x')
    .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, '')
    .trim();
const upper = (v) => clean(v).toUpperCase();

async function run(prisma) {
  const rows = await prisma.$queryRaw`
    SELECT payload->'fields' AS f FROM "HandoffRecord"
    WHERE dataset = 'supp_ref_register_asset_register' AND upper(payload->'fields'->>'Status') = 'UNCONFIRMED'`;
  const codes = [...new Set(rows.map((r) => upper(r.f['Asset #'])).filter(Boolean))];
  const have = new Set(
    (await prisma.unaccountedAsset.findMany({ where: { assetCode: { in: codes } }, select: { assetCode: true } })).map(
      (r) => r.assetCode,
    ),
  );
  const counts = { registerUnconfirmed: rows.length, unaccountedCreated: 0, unaccountedKept: 0, skippedNoDate: 0 };
  const data = [];
  for (const { f } of rows) {
    const code = upper(f['Asset #']);
    if (!code || have.has(code)) {
      counts.unaccountedKept += 1;
      continue;
    }
    const day = /^\d{4}-\d{2}-\d{2}/.exec(String(f['Last Inspected'] || ''))?.[0];
    if (!day) {
      counts.skippedNoDate += 1; // no client date to mark it by
      continue;
    }
    const at = `${day}T00:00:00.000Z`;
    const seen = [
      `LAST SEEN ${day}${f['Last Inspected By'] ? ` BY ${upper(f['Last Inspected By'])}` : ''}`,
      f['Last Condition'] && `CONDITION ${upper(f['Last Condition'])}`,
      f['Times Reported'] && `REPORTED ${upper(f['Times Reported'])} TIMES`,
      f['Trucks Seen On'] && `SEEN ON ${upper(f['Trucks Seen On'])}`,
    ].filter(Boolean);
    const history = [{ at, entry: `CLIENT REGISTER: ${seen.join(' - ')}` }];
    if (f['Review Notes']) history.push({ at, entry: `CLIENT REGISTER: ${upper(f['Review Notes'])}` });
    if (f['History Notes']) history.push({ at, entry: `CLIENT REGISTER: ${upper(f['History Notes'])}` });
    have.add(code);
    data.push({
      assetCode: code,
      assetLabel: upper(f.Description) || upper(f.Category) || code,
      replacementValue: null,
      lastTruck: upper(f['Current Truck']) || null,
      lastHolder: null,
      lastSeenBy: upper(f['Last Inspected By']) || null,
      markedMissingAt: new Date(at),
      status: 'LOCATING',
      history,
    });
  }
  if (data.length) counts.unaccountedCreated = (await prisma.unaccountedAsset.createMany({ data })).count;
  return counts;
}

module.exports = { run };
