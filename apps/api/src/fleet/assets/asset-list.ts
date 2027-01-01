import type { FleetAssetRow } from './assets.service';
import { holdsText, listView } from '../common/list-view';

export type AssetView = { q?: string; status?: string; issue?: string; type?: string; truck?: string; condition?: string };

/** The filter value for assets with no type, truck or condition on file. */
const NONE = 'NONE';
/** What the Fleet dashboard lists as not to be used. */
const UNUSABLE = ['OUT_OF_SERVICE', 'FAILED_INSPECTION', 'CALIBRATION_FAILED'];

/** The truck or yard it belongs to; a checked-out asset's place says who has it, which is no place. */
const placeOf = (row: FleetAssetRow) => row.parentTruck ?? (row.location?.startsWith('CHECKED OUT') ? null : row.location);

const order = (a: string | null, b: string | null) => (a && b ? a.localeCompare(b, 'en', { numeric: true }) : Number(!a) - Number(!b));

const COMPARE: Record<string, (a: FleetAssetRow, b: FleetAssetRow) => number> = {
  // Not scored first: nobody knows where it is.
  attention: (a, b) => (a.readiness ?? -1) - (b.readiness ?? -1),
  name: (a, b) => order(a.name, b.name),
  truck: (a, b) => order(placeOf(a), placeOf(b)),
  // Never inspected is the longest ago.
  inspected: (a, b) => (a.lastInspectedOn ?? '').localeCompare(b.lastInspectedOn ?? ''),
  calibration: (a, b) => order(a.calibrationDueOn, b.calibrationDueOn),
};
export const ASSET_SORTS = Object.keys(COMPARE);

/** The Assets list: the rows that fit, in order, and the number behind every filter. */
export function assetList(items: FleetAssetRow[], view: AssetView, sort = 'attention') {
  const { rows, choices } = listView(
    items.filter((row) => holdsText(view.q, [row.assetLabel, row.name, row.assetCode, row.equipmentType, row.serial, row.model, row.parentTruck, row.location])),
    view,
    {
      status: (row) => [row.status],
      // An asset with two problems answers to both, and to "any problem" once.
      issue: (row) => [
        ...row.exceptions,
        ...(row.exceptions.length ? ['ANY'] : []),
        ...(row.exceptions.some((key) => UNUSABLE.includes(key)) ? ['UNUSABLE'] : []),
        ...(row.blockingDispatch ? ['BLOCKED'] : []),
      ],
      type: (row) => [row.equipmentType || NONE],
      truck: (row) => [placeOf(row) ?? NONE],
      condition: (row) => [row.condition || NONE],
    },
  );
  const compare = COMPARE[sort] ?? COMPARE.attention;
  // The code breaks ties, so paging never repeats or skips a row.
  return { rows: rows.sort((a, b) => compare(a, b) || a.assetCode.localeCompare(b.assetCode)), choices };
}
