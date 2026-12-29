/**
 * Which row of a filed form is about which asset. The client's file of answers leaves the asset number out, so a row is
 * given to an asset only when one of these says so:
 *  - the client's hydro-date file, which has the same rows with the number on each (truck inventories);
 *  - the form has one row and names one asset;
 *  - the pre-job form's fixed list of descriptions, when one row and one asset on the form are of that kind.
 * Everything else stays "not known": the page says so and shows the whole form.
 */
export type FormRow = { key: string; fields: Record<string, unknown> };
export type AssetOnForm = { assetCode: string; assetLabel: string };

/** "file.csv|12" to "file.csv|13": the inspection file counts its header line, the hydro-date file does not. */
export const nextLine = (key: string) => key.replace(/\d+$/, (row) => String(Number(row) + 1));

const plain = (value: unknown) => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** The asset register's name for a kind of asset, and how the pre-job form's list says it. */
const WORDING = new Map(
  (
    [
      ['Gas Monitor – BW MaxXT II', 'BW MAX XT II'],
      ['Gas Monitor – mPower 4-Gas Personal', 'MPOWER PERSONAL 4 GAS'],
      ['Sampling Probe – 6 ft', '6FT PROBE'],
      ['Colorimetric Tube Pump (RAE)', 'RAE TUBE PULLER'],
      ['Diffusion Ball', 'DIFFUSION BALL'],
      ['SCBA Cylinder (Scott)', 'SCOTT SCBA - CYLINDER'],
      ['SCBA Harness / Backpack (Scott)', 'SCOTT SCBA - HARNESS'],
      ['Work Unit Cylinder (Scott)', 'SCOTT WORK UNIT - CYLINDER'],
      ['Work Unit Harness (Scott)', 'SCOTT WORK UNIT - HARNESS'],
      ['Facepiece – Small (Scott)', 'SCOTT MASK - SMALL'],
      ['Facepiece – Medium (Scott)', 'SCOTT MASK - MEDIUM'],
      ['Facepiece – Large (Scott)', 'SCOTT MASK - LARGE'],
      ['Air Cylinder – 4500 PSI', '4500 PSI CYLINDER'],
      ['Air Hose – 25 ft', '25 FT HOSE'],
      ['Air Hose – 50 ft', '50 FT HOSE'],
      ['Air Hose – 100 ft', '100 FT HOSE'],
      ['Refill Hose', 'REFILL HOSE'],
      ['Manifold', 'MANIFOLD'],
      ['High-Pressure Regulator', 'HIGH PRESSURE REGULATOR'],
      ['Bottle Rack', 'BOTTLE RACK'],
      ['Fire Extinguisher – 20 lb', '20# FIRE EXTINGUISHER'],
      ['Lifeline – 50/100 ft', '50/100FT LIFELINE'],
      ['Safety Harness – Standard', 'HARNESS - STANDARD'],
      ['Safety Harness – XL', 'HARNESS - XLARGE'],
      ['Infrared Thermometer', 'INFRARED THERMOMETER'],
      ['Company Phone – iPhone', 'IPHONE'],
    ] as const
  ).map(([register, form]) => [plain(register), plain(form)]),
);
const kindOfAsset = (label: string) => WORDING.get(plain(label.split(' · ').pop()));
/** "2 - 25 FT HOSE" is the second of its kind. */
const kindOfRow = ({ fields }: FormRow) =>
  typeof fields['ASSET DESCRIPTION'] === 'string' ? plain(fields['ASSET DESCRIPTION'].replace(/^\d+\s+-\s+/, '')) : '';

/** The one row about this asset, or null. `numbers`: the asset number of a row, where the client's files give it. */
export function rowOfAsset(rows: FormRow[], assets: AssetOnForm[], numbers: Map<string, string>, asset: AssetOnForm): FormRow | null {
  const only = <T>(found: T[]) => (found.length === 1 ? found[0] : null);
  // An asset written on two rows of one form: one of them is wrong, and the form does not say which.
  if (numbers.size) return only(rows.filter((row) => numbers.get(row.key) === asset.assetCode.toUpperCase()));
  if (rows.length === 1 && assets.length === 1) return rows[0];
  const kind = kindOfAsset(asset.assetLabel);
  if (!kind || assets.filter((other) => kindOfAsset(other.assetLabel) === kind).length !== 1) return null;
  return only(rows.filter((row) => kindOfRow(row) === kind));
}

/** The answers of a form split in two: what stands on every row (the form's own questions), and what only this row says. */
export function splitRow(rows: FormRow[], row: FormRow | null) {
  const shared: Record<string, unknown> = {};
  for (const [question, answer] of Object.entries(rows[0]?.fields ?? {}))
    if (rows.every((other) => other.fields[question] === answer)) shared[question] = answer;
  const own = Object.fromEntries(Object.entries(row?.fields ?? {}).filter(([question]) => !(question in shared)));
  return { shared, own };
}
