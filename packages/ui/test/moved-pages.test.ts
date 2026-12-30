import { existsSync, readFileSync, readdirSync } from "fs";
import { join } from "path";

// Reads the files as text: no page needs to run for this.
const DASHBOARD = join(__dirname, "../../../apps/dashboard");
const config = readFileSync(join(DASHBOARD, "next.config.ts"), "utf8");
/** The pages merged into another one: ["/hr/gps-flag-review", "/hr/time-entries?tab=gps-flags"]. */
const moved = [...config.matchAll(/\["(\/[\w/:-]+)", "(\/[^"]+\?tab=([\w-]+))"\]/g)].map((match) => ({ from: match[1]!, to: match[2]!.split("?")[0]!, tab: match[3]! }));
const files = readdirSync(join(DASHBOARD, "features"), { recursive: true, encoding: "utf8" }).filter((file) => /\.tsx?$/.test(file));
const texts = files.map((file) => ({ file, text: readFileSync(join(DASHBOARD, "features", file), "utf8") }));

describe("pages that became a tab of another page", () => {
  it("are gone, and their address opens a tab that exists", () => {
    expect(moved.length).toBeGreaterThanOrEqual(6);
    for (const { from, to, tab } of moved) {
      expect([from, existsSync(join(DASHBOARD, "app/(app)", from, "page.tsx"))]).toEqual([from, false]);
      expect([to, existsSync(join(DASHBOARD, "app/(app)", to, "page.tsx"))]).toEqual([to, true]);
      expect([tab, texts.some(({ text }) => text.includes(`"${tab}"`))]).toEqual([tab, true]);
    }
  });

  it("have no link or menu entry left", () => {
    const left = texts.flatMap(({ file, text }) => moved.filter(({ from }) => new RegExp(`["'\`]${from}["'\`?]`).test(text)).map(({ from }) => `${file}: ${from}`));
    expect(left).toEqual([]);
  });
});
