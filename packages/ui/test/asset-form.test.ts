import { dueText, itemName, splitAssetForm } from "../../../apps/dashboard/features/fleet/asset-form";

const answer = (text: string, more = {}) => ({ text, photos: [], ...more });
const row = (id: string, result: string, problem?: true) => [answer(`TST-${id}`, { href: `/fleet/inspections/${id}` }), answer("Hose"), answer(result, problem && { problem })];
const section = (title: string, rows?: unknown[]) => ({ title, items: [], blank: [], notHeld: [], ...(rows ? { table: { columns: [], rows } } : {}) });
const form = {
  sections: [section("Assets inspected", [row("1", "Good"), row("2", "Good"), row("3", "Out of service", true)]), section("Details"), section("Equipment on the form")],
  problems: [
    { kind: "ITEM", text: "1 item did not pass", places: [{ section: 0, row: 2, column: 2, label: "TST-3" }] },
    { kind: "NO", text: "1 answer is No", places: [{ section: 2, item: 0, label: "Checked?" }] },
  ],
};

describe("the client's inspection form on one item's page", () => {
  it("lists the other items, the ones that did not pass first, and leaves that list out of the rest", () => {
    const { others, rest } = splitAssetForm(form as never, "1");
    expect(others.map((item) => [item.code, item.result, item.failed])).toEqual([["TST-3", "Out of service", true], ["TST-2", "Good", false]]);
    expect(rest.sections.map((part) => part.title)).toEqual(["Details", "Equipment on the form"]);
    // A link to a problem still opens its own section, which is now one earlier.
    expect(rest.problems.map((problem) => problem.places.map((place) => place.section))).toEqual([[1]]);
  });
  it("leaves another form as it is", () => {
    const other = { sections: [section("Devices", [[answer("TST-1")]])], problems: [] };
    expect(splitAssetForm(other as never, "1")).toEqual({ others: [], rest: other });
  });
  it("names an item without its kind, and one with no name by its number", () => {
    expect(itemName("Gas Detection · Gas Monitor – Test", "TST-1")).toEqual({ name: "Gas Monitor – Test", kind: "Gas Detection" });
    expect(itemName(null, "TST-1")).toEqual({ name: "TST-1", kind: null });
  });
  it("says a due date in words", () => {
    expect(dueText("Jul 31, 2022", "4 years 4 months overdue")).toBe("Was due Jul 31, 2022, 4 years 4 months ago");
    expect(dueText("Jan 3, 2027", "Due in 5 days")).toBe("Due Jan 3, 2027, in 5 days");
    expect(dueText("Dec 29, 2026", "Due today")).toBe("Due today");
  });
});
