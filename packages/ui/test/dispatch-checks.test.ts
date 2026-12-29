import { canOverride, checksSentence, groupChecks, isBlocked, notAboutJob, type DispatchCheck } from "../../../apps/dashboard/lib/dispatch-checks";

const check = (outcome: DispatchCheck["outcome"], about: DispatchCheck["about"] = "PERSON"): DispatchCheck => ({ key: outcome, about, outcome, text: `${outcome}.`, href: null });

describe("the checks before a job is dispatched", () => {
  it("only a block stops the choice; not checked is never counted as passed", () => {
    const quiet = [check("WARNING"), check("NOT_CHECKED"), check("OK")];
    expect(isBlocked(quiet)).toBe(false);
    expect(isBlocked([...quiet, check("BLOCK")])).toBe(true);
    const { blocks, notChecked, passed } = groupChecks([...quiet, check("BLOCK")]);
    expect([blocks, notChecked, passed].map(checksSentence)).toEqual(["BLOCK.", "NOT_CHECKED.", "OK."]);
  });

  it("a reason gets past a block, but not past somebody who no longer works here", () => {
    expect([[check("WARNING")], [check("BLOCK")], [check("BLOCK"), { ...check("BLOCK"), final: true as const }]].map(canOverride)).toEqual([false, true, false]);
  });

  it("shows the job's own checks once, not under every person", () => {
    expect(notAboutJob([check("WARNING", "JOB"), check("OK"), check("BLOCK", "TRUCK")]).map(({ about }) => about)).toEqual(["PERSON", "TRUCK"]);
  });
});
