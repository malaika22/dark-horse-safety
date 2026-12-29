import { readFileSync, readdirSync } from "fs";
import { join } from "path";

// A merge once left the customer page with two Forms tabs. Reads the pages as text: no page needs to run for this.
const FEATURES = join(__dirname, "../../../apps/dashboard/features");

describe("the tabs of the record pages", () => {
  const pages = readdirSync(FEATURES, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith("-detail-page.tsx"))
    .map((file) => ({ file, tabs: readFileSync(join(FEATURES, file), "utf8").split("<RecordTabs")[1] ?? "" }))
    .filter(({ tabs }) => tabs);

  it("each have their own id", () => {
    expect(pages.length).toBeGreaterThanOrEqual(7);
    for (const { file, tabs } of pages) {
      const ids = [...tabs.matchAll(/\bid: "([\w-]+)",\s*label:/g)].map((match) => match[1]);
      expect([file, ids.length > 1, ids.filter((id, index) => ids.indexOf(id) !== index)]).toEqual([file, true, []]);
    }
  });
});
