import { checksSentence, groupChecks, isBlocked, notAboutJob, type DispatchCheck } from "../../../apps/dashboard/lib/dispatch-checks";

const check = (outcome: DispatchCheck["outcome"], about: DispatchCheck["about"] = "PERSON"): DispatchCheck => ({ key: outcome, about, outcome, text: `${outcome}.`, href: null });

describe("the checks before a job is dispatched", () => {
  it("only a block stops the choice; not checked is never counted as passed", () => {
    const quiet = [check("WARNING"), check("NOT_CHECKED"), check("OK")];
    expect(isBlocked(quiet)).toBe(false);
    expect(isBlocked([...quiet, check("BLOCK")])).toBe(true);
    const { blocks, notChecked, passed } = groupChecks([...quiet, check("BLOCK")]);
    expect([blocks, notChecked, passed].map(checksSentence)).toEqual(["BLOCK.", "NOT_CHECKED.", "OK."]);
  });

  it("shows the job's own checks once, not under every person", () => {
    expect(notAboutJob([check("WARNING", "JOB"), check("OK"), check("BLOCK", "TRUCK")]).map(({ about }) => about)).toEqual(["PERSON", "TRUCK"]);
  });
});
