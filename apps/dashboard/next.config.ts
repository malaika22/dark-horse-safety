import type { NextConfig } from "next";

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
      ...[
        ["/crm/pricing-rules", "/crm/price-list?tab=customer-prices"],
        ["/crm/netsuite-item-mapping", "/crm/price-list"],
        ["/crm/item-rate-mapping", "/crm/price-list?price=set"],
        ["/crm/netsuite-customer-mapping", "/crm/accounts"],
        ["/crm/rep-dashboard", "/crm"],
        ["/crm/sales-summary", "/crm"],
        ["/crm/eod-reports", "/crm/accountability?tab=daily"],
        ["/crm/calendar-settings", "/crm/sales-calendar"],
        ["/hr/supervisor-routing", "/hr/employees"],
        ["/reports/catalogue", "/reports"],
        ["/settings/forms/rules", "/crm/form-rules"],
        ["/crm/form-rules/new", "/crm/form-rules?rule=new"],
        ["/crm/form-rules/:id/edit", "/crm/form-rules?rule=:id"],
        ["/settings/business-rules", "/settings"],
        ["/settings/data-retention", "/settings"],
        ["/settings/global-defaults", "/settings"],
        ["/settings/record-statuses", "/settings"],
        ["/settings/notification-recipients", "/settings/notifications"],
        // The pages below still exist: they return when dispatch checks equipment rules and when NetSuite is connected.
        ["/fleet/required-equipment-rules", "/fleet/assets"],
        ["/operations/netsuite", "/operations/billing"],
        ["/operations/netsuite/:id/error", "/operations/billing"],
      ].map(([source, destination]) => ({ source: source!, destination: destination!, permanent: false })),
    ]),
};

export default nextConfig;
