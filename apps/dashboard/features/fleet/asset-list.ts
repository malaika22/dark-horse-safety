import type { FleetAsset } from "@/lib/fleet-api";

export type AssetFilterState = {
  readinessBelow: string;
  issue: string;
  parent: string;
  location: string;
  type: string;
};
/** What the list is narrowed to: the status figure, the search and the filters. */
export type AssetView = AssetFilterState & { status: string; q: string };

/** The problem filter for everything with a problem, whichever it is. */
export const ANY_PROBLEM = "ANY";
/** Out of service, or failed the latest inspection or calibration: what the Fleet dashboard lists as not to be used. */
export const UNUSABLE = ["OUT_OF_SERVICE", "FAILED_INSPECTION", "CALIBRATION_FAILED"];
/** The type filter for assets the client gave no type. */
export const NO_TYPE = "NONE";

function hasIssue(row: FleetAsset, issue: string) {
  const problems = row.exceptions ?? [];
  if (issue === ANY_PROBLEM) return problems.length > 0;
  return issue === "UNUSABLE" ? problems.some((key) => UNUSABLE.includes(key)) : problems.includes(issue);
}

export function matchesAsset(row: FleetAsset, view: AssetView) {
  if (view.status && row.status !== view.status) return false;
  if (view.readinessBelow && (row.readiness == null || row.readiness >= Number(view.readinessBelow))) return false;
  if (view.issue && !hasIssue(row, view.issue)) return false;
  if (view.parent && row.parentTruck !== view.parent) return false;
  if (view.location && row.location !== view.location) return false;
  if (view.type && row.equipmentType !== (view.type === NO_TYPE ? "" : view.type)) return false;
  const query = view.q.trim().toLowerCase();
  return !query || [row.assetLabel, row.assetCode, row.equipmentType, row.serial, row.model, row.parentTruck, row.location].some((value) => value?.toLowerCase().includes(query));
}

/** The figures above the list. Each number is what the list shows once it is chosen, with the other filters as they are. */
export function assetFigures(items: FleetAsset[], view: AssetView) {
  const anyStatus = items.filter((row) => matchesAsset(row, { ...view, status: "" }));
  const anyIssue = items.filter((row) => matchesAsset(row, { ...view, issue: "" }));
  const withProblem = anyIssue.filter((row) => hasIssue(row, ANY_PROBLEM));
  return {
    total: anyStatus.length,
    status: (key: string) => anyStatus.filter((row) => row.status === key).length,
    issue: (key: string) => anyIssue.filter((row) => hasIssue(row, key)).length,
    problems: withProblem.reduce((sum, row) => sum + row.exceptions!.length, 0),
    trucks: new Set(withProblem.map((row) => row.parentTruck).filter(Boolean)).size,
  };
}
