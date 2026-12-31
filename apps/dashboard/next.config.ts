import type { NextConfig } from "next";

const REVIEW = "/operations/review";
/** Closeout Review, Form Corrections and Additional Form Requests are one page now. An address with a status or a record opens the same thing there; the first that fits wins. */
const toReview = (
  [
    ["/hr/closeout-review", `${REVIEW}/closeouts/:record`, "id", "(?<record>.+)"],
    ["/hr/closeout-review", `${REVIEW}?type=closeout&state=held`, "status", "HELD"],
    ["/hr/closeout-review", `${REVIEW}?type=closeout&state=returned`, "status", "RETURNED"],
    ["/hr/closeout-review", `${REVIEW}?type=closeout`],
    ["/operations/form-corrections", "/forms/:record", "submission", "(?<record>.+)"],
    ["/operations/form-corrections", `${REVIEW}?type=correction&state=returned`, "status", "OPEN|NEEDS[ _]INFO"],
    ["/operations/form-corrections", `${REVIEW}?type=correction&state=approved`, "status", "APPROVED"],
    ["/operations/form-corrections", `${REVIEW}?type=correction&state=all`, "status", "REJECTED"],
    ["/operations/form-corrections", `${REVIEW}?type=correction`],
    ["/operations/form-corrections/:id", `${REVIEW}?type=correction&state=all`],
    ["/operations/additional-form-requests", `${REVIEW}?type=request&state=returned`, "status", "NEEDS[ _]INFO"],
    ["/operations/additional-form-requests", `${REVIEW}?type=request&state=approved`, "status", "APPROVED|FORM[ _]ADDED"],
    ["/operations/additional-form-requests", `${REVIEW}?type=request&state=denied`, "status", "DENIED"],
    ["/operations/additional-form-requests", `${REVIEW}?type=request`],
    ["/operations/additional-form-requests/:id", `${REVIEW}/requests/:id`],
  ] satisfies Array<[string, string, string?, string?]>
).map(([source, destination, key, value]) => ({ source, destination, permanent: false, ...(key ? { has: [{ type: "query" as const, key, value }] } : {}) }));

const FILED = "/safety/filed-forms";
/** The filters of the JSA / PTW Review and Compliance Documents by their new names, picked one from each list; the first redirect that fits wins, so the bare ones come last. */
type OldFilter = [key: string, value: string, becomes: string];
const old = (key: string, ...values: Array<[value: string, becomes: string]>): Array<OldFilter | null> => [...values.map(([value, becomes]): OldFilter => [key, value, becomes]), null];
const toSafetyForms = [
  {
    source: "/safety/permits",
    kinds: "jsa,permit",
    filters: [
      old("type", ["JSA", "kind=jsa&type="], ["PTW", "kind=permit&type="]),
      old("chip", ["pending", "problem=waiting"], ["not-completed", "problem=not-completed"], ["active", "due=active"], ["expiring", "due=ending"], ["rejected", "status=REJECTED"]),
    ],
  },
  {
    source: "/safety/compliance-documents",
    kinds: "air,site,submittal",
    filters: [
      old("chip", ["action", "problem=action"], ["expiring", "problem=expiring"], ["mismatch", "problem=mismatch"]),
      old("expiringWithin", ["(?<within>expired|30|60|90)", "due=:within"]),
    ],
  },
].flatMap(({ source, kinds, filters: [first, second] }) =>
  first!.flatMap((a) =>
    second!.map((b) => {
      const found = [a, b].filter((one) => one !== null);
      const becomes = found.map(([, , one]) => one).join("&");
      return {
        source,
        destination: `${FILED}?${[becomes.includes("kind=") ? "" : `kind=${kinds}`, becomes].filter(Boolean).join("&")}`,
        permanent: false,
        ...(found.length ? { has: found.map(([key, value]) => ({ type: "query" as const, key, value })) } : {}),
      };
    }),
  ),
);

const nextConfig: NextConfig = {
  transpilePackages: [
    "@dark-horse-safety/ui",
    "@dark-horse-safety/theme",
    "@dark-horse-safety/types",
    "@dark-horse-safety/api-client",
  ],
  // Pages that were merged or taken out of the menu open the page that replaces them; ?rep=, ?from= and the like carry over.
  redirects: () =>
    Promise.resolve([
      // Certifications opened on everybody's completed records, and left both out of its address.
      ...[["people", "result"], ["people"], ["result"]].map((missing) => ({
        source: "/safety/certifications",
        missing: missing.map((key) => ({ type: "query" as const, key })),
        destination: `/hr/training?tab=records&${missing.map((key) => (key === "people" ? "people=all" : "result=certified")).join("&")}`,
        permanent: false,
      })),
      // A problem in the address (?issue=) stays; without one, everything with a problem shows, as on the old page.
      { source: "/fleet/asset-readiness", has: [{ type: "query" as const, key: "issue" }], destination: "/fleet/assets", permanent: false },
      // The mapping pages' status filter, by its new name. An empty status takes the old one off the address.
      ...[
        ["/crm/netsuite-item-mapping", "UNMATCHED", "/crm/price-list?netsuite=no"],
        ["/crm/netsuite-item-mapping", "PENDING", "/crm/price-list?netsuite=yes"],
        ["/crm/item-rate-mapping", "MAPPED", "/crm/price-list?compare=same"],
        ["/crm/item-rate-mapping", "REVIEW", "/crm/price-list?compare=differs"],
        ["/crm/item-rate-mapping", "UNMAPPED", "/crm/price-list?price=set&netsuite=no"],
        ["/crm/netsuite-customer-mapping", "UNMATCHED", "/crm/accounts?netsuite=no"],
        ["/crm/netsuite-customer-mapping", "PENDING", "/crm/accounts?netsuite=yes"],
        ["/crm/netsuite-customer-mapping", "MAPPED", "/crm/accounts?netsuite=yes"],
        ["/crm/netsuite-customer-mapping", "FAILED", "/crm/accounts?netsuite=yes"],
      ].map(([source, value, destination]) => ({
        source: source!,
        has: [{ type: "query" as const, key: "status", value: value! }],
        destination: `${destination}&status=`,
        permanent: false,
      })),
      // Asked for one customer, their requirements are on the customer's own page.
      {
        source: "/crm/requirements",
        has: [{ type: "query" as const, key: "customerId", value: "(?<customer>.+)" }],
        destination: "/crm/accounts/:customer?tab=rules&customerId=",
        permanent: false,
      },
      ...[
        ["/crm/pricing-rules", "/crm/price-list?tab=customer-prices"],
        ["/crm/requirements", "/crm/accounts?tab=requirements"],
        // Its customer, site, radius, GPS, view and sort settings keep their names.
        ["/crm/route-rules", "/crm/locations?tab=rules"],
        ["/crm/netsuite-item-mapping", "/crm/price-list"],
        ["/crm/item-rate-mapping", "/crm/price-list?price=set"],
        ["/crm/netsuite-customer-mapping", "/crm/accounts"],
        ["/crm/rep-dashboard", "/crm"],
        ["/crm/sales-summary", "/crm"],
        ["/crm/eod-reports", "/crm/accountability?tab=daily"],
        ["/crm/calendar-settings", "/crm/sales?tab=calendar"],
        // One customer's expenses, in the list of all of them. ?new= and ?activityId= keep their names.
        ["/crm/accounts/:id/expenses", "/operations/expenses?customer=:id&period=all"],
        ["/crm/accounts/:id/expenses/new", "/operations/expenses?customer=:id&period=all&new=1"],
        ["/crm/accounts/:id/expenses/:expense", "/operations/expenses?customer=:id&period=all&open=:expense"],
        // ?view=, ?date= and ?rep= keep their names.
        ["/crm/sales-calendar", "/crm/sales?tab=calendar"],
        ["/hr/supervisor-routing", "/hr/employees"],
        // The status, person, year and record id of these keep their names on the new page.
        ["/hr/time-edit-requests", "/hr/time-entries?tab=edit-requests"],
        ["/hr/time-edit-requests/forms/:id", "/hr/time-entries/forms/:id"],
        ["/hr/gps-flag-review", "/hr/time-entries?tab=gps-flags"],
        // Two steps of one page; ?cycle= and the filters carry over.
        ["/hr/payroll-review", "/hr/payroll?tab=review"],
        ["/hr/payroll-export", "/hr/payroll?tab=export"],
        ["/hr/payroll-export/off-cycle", "/hr/payroll?tab=off-cycle"],
        ["/hr/sse-programme", "/hr/training?tab=sse"],
        ["/safety/certifications", "/hr/training?tab=records"],
        ["/hr/pay-cycle", "/settings/payroll-rules?tab=pay-cycles"],
        ["/settings/time-categories", "/settings/payroll-rules?tab=time-categories"],
        ["/settings/on-call-rules", "/hr/on-call-rotation?tab=rules"],
        // ?open= (one device) and ?q= carry over; a sync error keeps its own page.
        ["/settings/mobile-sync", "/settings/integrations?tab=mobile-sync"],
        // ?report= and ?q= carry over; a failed run keeps its own page.
        ["/reports/runs", "/reports?tab=runs"],
        ["/reports/catalogue", "/reports"],
        ["/settings/forms/rules", "/crm/form-rules"],
        // The form pages of Settings are the tabs of Safety, Form templates.
        ["/settings/forms", "/safety/forms?tab=old-forms"],
        ["/settings/forms/archived", "/safety/forms?tab=old-forms"],
        ["/settings/forms/submissions", "/safety/forms?tab=filed"],
        ["/settings/forms/builder", "/safety/forms?tab=templates"],
        ["/settings/forms/builder/template/vendor-po", "/operations/purchase-orders"],
        ["/settings/forms/builder/template/:kind", "/safety/forms?tab=filed&kind=:kind"],
        ["/settings/forms/builder/print/:number", "/safety/forms?tab=filed&q=:number"],
        ["/crm/form-rules/new", "/crm/form-rules?rule=new"],
        ["/crm/form-rules/:id/edit", "/crm/form-rules?rule=:id"],
        ["/settings/business-rules", "/settings"],
        ["/settings/data-retention", "/settings"],
        ["/settings/global-defaults", "/settings"],
        ["/settings/record-statuses", "/settings"],
        ["/settings/notification-recipients", "/settings/notifications"],
        ["/fleet/asset-readiness", "/fleet/assets?issue=ANY"],
        ["/fleet/unaccounted", "/fleet/assets?tab=missing"],
        // A ticket's id, or its job's: the job's opens its ticket when it has one. ?q=, ?status=, ?sort=, ?dir= and ?cycle= of the billing list carry over, so Next stays in it.
        ["/operations/billing/:id", "/operations/sales-tickets/:id?tab=billing"],
        ["/operations/invoices/:id", "/operations/sales-tickets/:id?tab=billing"],
        // This page still exists: it returns when dispatch checks equipment rules.
        ["/fleet/required-equipment-rules", "/fleet/assets"],
        // NetSuite is not connected: what these showed of a ticket is on Billing.
        ["/operations/netsuite", "/operations/billing"],
        ["/operations/netsuite/:id/error", "/operations/billing"],
      ].map(([source, destination]) => ({ source: source!, destination: destination!, permanent: false })),
      ...toReview,
      ...toSafetyForms,
    ]),
};

export default nextConfig;
