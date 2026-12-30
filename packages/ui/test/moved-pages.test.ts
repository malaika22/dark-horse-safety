import { existsSync, readFileSync, readdirSync } from "fs";
import { join } from "path";

// Reads the files as text: no page needs to run for this.
const DASHBOARD = join(__dirname, "../../../apps/dashboard");
const config = readFileSync(join(DASHBOARD, "next.config.ts"), "utf8");
/** The pages merged into another one, as a tab or as the problem filter of Assets: ["/hr/gps-flag-review", "/hr/time-entries?tab=gps-flags"]. */
const moved = [...config.matchAll(/\["(\/[\w/:-]+)", "(\/[^"]+\?(?:tab|issue)=([\w-]+))"\]/g)].map((match) => ({ from: match[1]!, to: match[2]!.split("?")[0]!, tab: match[3]! }));
const files = readdirSync(join(DASHBOARD, "features"), { recursive: true, encoding: "utf8" }).filter((file) => /\.tsx?$/.test(file));
const texts = files.map((file) => ({ file, text: readFileSync(join(DASHBOARD, "features", file), "utf8") }));
// The API sends links too: what stops a lock, checks on a crew, waiting requests.
const API = join(DASHBOARD, "../api/src");
const apiTexts = readdirSync(API, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".ts") && !file.endsWith(".spec.ts"))
  .map((file) => ({ file: `api/${file}`, text: readFileSync(join(API, file), "utf8") }));

describe("pages that became a tab of another page", () => {
  it("are gone, and their address opens a tab that exists", () => {
    expect(moved.length).toBeGreaterThanOrEqual(10);
    for (const { from, to, tab } of moved) {
      expect([from, existsSync(join(DASHBOARD, "app/(app)", from, "page.tsx"))]).toEqual([from, false]);
      expect([to, existsSync(join(DASHBOARD, "app/(app)", to, "page.tsx"))]).toEqual([to, true]);
      expect([tab, texts.some(({ text }) => text.includes(`"${tab}"`))]).toEqual([tab, true]);
    }
  });

  it("are the ones that Training replaced, too", () => {
    expect(moved).toEqual(
      expect.arrayContaining([
        { from: "/hr/sse-programme", to: "/hr/training", tab: "sse" },
        { from: "/safety/certifications", to: "/hr/training", tab: "records" },
      ]),
    );
  });

  it("include the two that are Assets now", () => {
    expect(moved.filter(({ to }) => to === "/fleet/assets").map(({ from, tab }) => [from, tab])).toEqual([["/fleet/asset-readiness", "ANY"], ["/fleet/unaccounted", "missing"]]);
  });

  it("have no link or menu entry left", () => {
    const left = [...texts, ...apiTexts].flatMap(({ file, text }) => moved.filter(({ from }) => new RegExp(`["'\`]${from}["'\`?]`).test(text)).map(({ from }) => `${file}: ${from}`));
    expect(left).toEqual([]);
  });
});
