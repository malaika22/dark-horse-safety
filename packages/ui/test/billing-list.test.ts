import { billingListHref, billingListOf, billingListWords, ticketHref } from "../../../apps/dashboard/features/operations/billing-list";

describe("a ticket opened from the Billing page", () => {
  const list = { q: "acme", view: "hours", hours: "", sort: "variance", dir: "desc", cycle: "current", pageSize: "25" };

  it("carries the list in its address, and reads the same list back", () => {
    const href = ticketHref("t1", list);
    expect(href).toBe("/operations/sales-tickets/t1?tab=billing&q=acme&view=hours&sort=variance&dir=desc&cycle=current&pageSize=25");
    expect(billingListOf(href.split("?")[1]!)).toEqual({ q: "acme", view: "hours", sort: "variance", dir: "desc", cycle: "current", pageSize: "25" });
  });

  it("keeps the tab that is open on Next", () => {
    expect(ticketHref("t2", { cycle: "all" }, "time")).toBe("/operations/sales-tickets/t2?tab=time&cycle=all");
    expect(ticketHref("t2", { cycle: "all" }, "")).toBe("/operations/sales-tickets/t2?cycle=all");
  });

  it("was not opened from the list when the address names no cycle", () => {
    expect(billingListOf("tab=billing")).toBeNull();
    expect(ticketHref("t1")).toBe("/operations/sales-tickets/t1?tab=billing");
  });

  it("goes back to the page of the list that holds the ticket", () => {
    const at = (position: number, settings = list) => Object.fromEntries(new URL(billingListHref(settings, position), "http://x").searchParams);
    expect(at(1)).toEqual({ q: "acme", view: "hours", sort: "variance", dir: "desc", pageSize: "25" });
    expect(at(25).page).toBeUndefined();
    expect(at(26).page).toBe("2");
    expect(at(0).page).toBeUndefined();
    expect(at(1, { ...list, cycle: "all" }).cycle).toBe("all");
  });

  it("keeps a status from before the views, for the server to read", () => {
    expect(billingListOf("tab=billing&status=OVER_BILLED&cycle=all")).toEqual({ status: "OVER_BILLED", cycle: "all" });
  });

  it("says what the list holds", () => {
    expect(billingListWords({ view: "all", hours: null })).toBe("tickets");
    expect(billingListWords({ view: "hours", hours: "over" })).toBe("tickets whose hours don't match (more billed than worked)");
    expect(billingListWords({ view: "ready", hours: null }, "acme")).toBe("tickets ready to invoice found for “acme”");
  });
});
