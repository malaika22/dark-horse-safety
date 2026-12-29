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
    Promise.resolve(
      [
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
      ].map(([source, destination]) => ({ source, destination, permanent: false })),
    ),
};

export default nextConfig;
