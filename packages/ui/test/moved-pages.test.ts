import { existsSync, readFileSync, readdirSync } from "fs";
import { join } from "path";
import nextConfig from "../../../apps/dashboard/next.config";

// Reads the files as text: no page needs to run for this.
const DASHBOARD = join(__dirname, "../../../apps/dashboard");
const config = readFileSync(join(DASHBOARD, "next.config.ts"), "utf8");
/** The pages merged into another one, as a tab or as the problem filter of Assets: ["/hr/gps-flag-review", "/hr/time-entries?tab=gps-flags"]. */
const moved = [...config.matchAll(/\["(\/[\w/:-]+)", "(\/[^"]+\?(?:tab|issue)=([\w-]+))"\]/g)].map((match) => ({ from: match[1]!, to: match[2]!.split("?")[0]!, tab: match[3]! }));
/** Two lists that became one list with a filter for the kind; their single records keep their address. */
const FILED_FORMS = "/safety/filed-forms";
const merged = ["/safety/permits", "/safety/compliance-documents"];
const files = readdirSync(join(DASHBOARD, "features"), { recursive: true, encoding: "utf8" }).filter((file) => /\.tsx?$/.test(file));
const texts = files.map((file) => ({ file, text: readFileSync(join(DASHBOARD, "features", file), "utf8") }));
// The API sends links too: what stops a lock, checks on a crew, waiting requests.
const API = join(DASHBOARD, "../api/src");
const apiTexts = readdirSync(API, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".ts") && !file.endsWith(".spec.ts"))
  .map((file) => ({ file: `api/${file}`, text: readFileSync(join(API, file), "utf8") }));

const page = (address: string) => existsSync(join(DASHBOARD, "app/(app)", address.replace(/:(\w+)/g, "[$1]"), "page.tsx"));
/** The first redirect that fits, as Next picks it, without the settings that keep their names. */
const opens = async (address: string) => {
  const url = new URL(address, "http://localhost");
  for (const { source, destination, has = [] } of await nextConfig.redirects!()) {
    if (source !== url.pathname) continue;
    const found = has.map((one) => new RegExp(`^${one.value}$`).exec(url.searchParams.get(one.key ?? "") ?? ""));
    if (found.includes(null)) continue;
    return Object.entries(Object.assign({}, ...found.map((match) => match!.groups)) as Record<string, string>).reduce((to, [name, value]) => to.replace(`:${name}`, value), destination);
  }
  return null;
};

describe("pages that became a tab of another page", () => {
  it("are gone, and their address opens a tab that exists", () => {
    expect(moved.length).toBeGreaterThanOrEqual(10);
    for (const { from, to, tab } of moved) {
      expect([from, page(from)]).toEqual([from, false]);
      expect([to, page(to)]).toEqual([to, true]);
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

  it("include the customers' requirements, on the customer's page when asked for one", async () => {
    expect(await opens("/crm/requirements?status=EXPIRED&sort=dueDate")).toBe("/crm/accounts?tab=requirements");
    expect(await opens("/crm/requirements?customerId=c-1&status=EXPIRED")).toBe("/crm/accounts/c-1?tab=rules&customerId=");
    expect(await opens("/crm/requirements/r-1/edit")).toBeNull();
    for (const form of ["new", "[id]/edit"]) expect(existsSync(join(DASHBOARD, "app/(app)/crm/requirements", form, "page.tsx"))).toBe(true);
  });

  it("include the route rules, with the locations", async () => {
    expect(await opens("/crm/route-rules?customer=c-1&gps=1&view=map")).toBe("/crm/locations?tab=rules");
    expect(await opens("/crm/route-rules/r-1/edit")).toBeNull();
    for (const form of ["new", "[id]/edit"]) expect(existsSync(join(DASHBOARD, "app/(app)/crm/route-rules", form, "page.tsx"))).toBe(true);
  });

  it("include NetSuite and the invoice preview; an invoice has its own page", async () => {
    for (const from of ["/operations/netsuite", "/operations/netsuite/:id/error", "/operations/invoices/:id"]) expect([from, page(from)]).toEqual([from, false]);
    expect(await opens("/operations/netsuite")).toBe("/operations/billing");
    expect(page("/operations/billing/invoices/:id")).toBe(true);
    expect(texts.filter(({ text }) => text.includes("/operations/netsuite")).map(({ file }) => file)).toEqual([]);
  });

  it("include Mobile Sync; one sync error keeps its page", () => {
    expect(moved).toContainEqual({ from: "/settings/mobile-sync", to: "/settings/integrations", tab: "mobile-sync" });
    expect(existsSync(join(DASHBOARD, "app/(app)/settings/mobile-sync/errors/[code]/page.tsx"))).toBe(true);
  });

  it("include Run History; one failed run keeps its page", () => {
    expect(moved).toContainEqual({ from: "/reports/runs", to: "/reports", tab: "runs" });
    expect(existsSync(join(DASHBOARD, "app/(app)/reports/runs/[id]/page.tsx"))).toBe(true);
  });

  it("include Sales Calendar, the calendar view of Sales", () => {
    expect(moved.filter(({ to }) => to === "/crm/sales").map(({ from, tab }) => [from, tab])).toEqual([["/crm/calendar-settings", "calendar"], ["/crm/sales-calendar", "calendar"]]);
  });

  it("include the page of one ticket's billing and its invoice; the list of differences stays", () => {
    const to = "/operations/sales-tickets/:id";
    expect(moved.filter((one) => one.to === to)).toEqual([{ from: "/operations/billing/:id", to, tab: "billing" }, { from: "/operations/invoices/:id", to, tab: "billing" }]);
    expect(page("/operations/billing")).toBe(true);
  });

  it("have no link or menu entry left", () => {
    const gone = [...moved.map(({ from }) => from), ...merged];
    const left = [...texts, ...apiTexts].flatMap(({ file, text }) => gone.filter((from) => (from.endsWith("/:id") ? new RegExp(`["'\`]${from.slice(0, -3)}(\\$\\{|"\\s*\\+)`) : new RegExp(`["'\`]${from}["'\`?]`)).test(text)).map((from) => `${file}: ${from}`));
    expect(left).toEqual([]);
  });
});

describe("a customer's expenses, now in the list of all expenses", () => {
  const sources = ["/crm/accounts/:id/expenses", "/crm/accounts/:id/expenses/new", "/crm/accounts/:id/expenses/:expense"];

  it("open the same customer, the form and the same expense there", async () => {
    const all = await nextConfig.redirects!();
    // In this order: Next takes the first that fits, and "new" would also fit as an expense.
    expect(all.filter(({ source }) => sources.includes(source)).map(({ source, destination }) => [source, destination])).toEqual([
      [sources[0], "/operations/expenses?customer=:id&period=all"],
      [sources[1], "/operations/expenses?customer=:id&period=all&new=1"],
      [sources[2], "/operations/expenses?customer=:id&period=all&open=:expense"],
    ]);
    expect(page("/operations/expenses")).toBe(true);
    expect(existsSync(join(DASHBOARD, "app/(app)/crm/accounts/[id]/expenses"))).toBe(false);
    // Its working function has no other place, so it stays.
    expect(existsSync(join(DASHBOARD, "app/(app)/crm/accounts/[id]/card-reconciliation/page.tsx"))).toBe(true);
  });

  it("have no link left", () => {
    expect([...texts, ...apiTexts].filter(({ text }) => /\/crm\/accounts\/[^"'`\s]*\/expenses/.test(text)).map(({ file }) => file)).toEqual([]);
  });
});

describe("the JSA / PTW Review and Compliance Documents lists, now Safety Forms", () => {
  it("are gone; single records are not", () => {
    for (const from of merged) {
      expect([from, existsSync(join(DASHBOARD, "app/(app)", from, "page.tsx"))]).toEqual([from, false]);
      expect([from, existsSync(join(DASHBOARD, "app/(app)", from, "[id]/page.tsx"))]).toEqual([from, true]);
    }
    expect(existsSync(join(DASHBOARD, "app/(app)", FILED_FORMS, "page.tsx"))).toBe(true);
  });

  it("open the forms they listed, with their filters", async () => {
    const addresses = {
      "/safety/permits": "kind=jsa,permit",
      "/safety/permits?q=28000431&page=2": "kind=jsa,permit",
      "/safety/permits?type=PTW": "kind=permit&type=",
      "/safety/permits?type=JSA&chip=not-completed": "kind=jsa&type=&problem=not-completed",
      "/safety/permits?chip=pending": "kind=jsa,permit&problem=waiting",
      "/safety/permits?chip=expiring": "kind=jsa,permit&due=ending",
      "/safety/permits?chip=rejected": "kind=jsa,permit&status=REJECTED",
      "/safety/compliance-documents": "kind=air,site,submittal",
      "/safety/compliance-documents?chip=expiring": "kind=air,site,submittal&problem=expiring",
      "/safety/compliance-documents?chip=mismatch&expiringWithin=60": "kind=air,site,submittal&problem=mismatch&due=60",
      // Neither ever had a form in it.
      "/safety/compliance-documents?chip=missing": "kind=air,site,submittal",
    };
    for (const [address, settings] of Object.entries(addresses)) expect([address, await opens(address)]).toEqual([address, `${FILED_FORMS}?${settings}`]);
    expect(await opens("/safety/permits/SFS-1")).toBeNull();
  });
});
