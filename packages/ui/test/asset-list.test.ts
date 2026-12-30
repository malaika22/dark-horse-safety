import { ANY_PROBLEM, NO_TYPE, assetFigures, matchesAsset } from "../../../apps/dashboard/features/fleet/asset-list";

const all = { readinessBelow: "", issue: "", parent: "", location: "", type: "", status: "", q: "" };
const asset = (code: string, status: string, exceptions: string[], more = {}) => ({ assetCode: code, assetLabel: `HOSE ${code}`, equipmentType: "HOSE", status, exceptions, readiness: exceptions.includes("UNCONFIRMED") ? null : 100, parentTruck: "TST-T1", ...more });
const rows = [
  asset("A", "READY", []),
  asset("B", "NEEDS_REVIEW", ["UNCONFIRMED"], { parentTruck: "TST-T2" }),
  // Two problems on one asset: one row, counted under both.
  asset("C", "OUT_OF_SERVICE", ["OUT_OF_SERVICE", "UNCONFIRMED"]),
  asset("D", "NEEDS_REVIEW", ["CALIBRATION_EXPIRED"], { readiness: 55, equipmentType: "", parentTruck: null }),
] as never[];
const codes = (view: object) => (rows as Array<{ assetCode: string }>).filter((row) => matchesAsset(row as never, { ...all, ...view })).map((row) => row.assetCode);

describe("the asset list", () => {
  it("filters by problem, status, type and search together", () => {
    expect(codes({ issue: ANY_PROBLEM })).toEqual(["B", "C", "D"]);
    expect(codes({ issue: "UNCONFIRMED" })).toEqual(["B", "C"]);
    expect(codes({ issue: "UNUSABLE" })).toEqual(["C"]);
    expect(codes({ issue: "UNCONFIRMED", status: "OUT_OF_SERVICE" })).toEqual(["C"]);
    expect(codes({ type: NO_TYPE })).toEqual(["D"]);
    // Not scored is not a low score.
    expect(codes({ readinessBelow: "80" })).toEqual(["D"]);
    expect(codes({ q: " hose b " })).toEqual(["B"]);
  });

  it("shows on each figure what the list gives once it is chosen", () => {
    for (const view of [all, { ...all, issue: "UNCONFIRMED" }, { ...all, status: "NEEDS_REVIEW" }, { ...all, parent: "TST-T1", issue: ANY_PROBLEM }]) {
      const figures = assetFigures(rows, view);
      expect(figures.total).toBe(codes({ ...view, status: "" }).length);
      for (const status of ["READY", "NEEDS_REVIEW", "OUT_OF_SERVICE", "CHECKED_OUT"]) expect(figures.status(status)).toBe(codes({ ...view, status }).length);
      for (const issue of [ANY_PROBLEM, "UNCONFIRMED", "OUT_OF_SERVICE", "MISSING"]) expect(figures.issue(issue)).toBe(codes({ ...view, issue }).length);
    }
    expect(assetFigures(rows, all)).toMatchObject({ total: 4, problems: 4, trucks: 2 });
  });
});
