export type NavLink = {
  id: string;
  label: string;
  href: string;
  /** Hidden from non-admins (the API refuses them anyway). */
  adminOnly?: boolean;
  /** Hidden from everyone but admins and supervisors (the API refuses them anyway). */
  managerOnly?: boolean;
};

/** Leaf link or nested group (e.g. Accounts / Sales under CRM). */
export type NavChild =
  | NavLink
  | {
      id: string;
      label: string;
      children: NavLink[];
    };

export type NavItem = {
  id: string;
  label: string;
  href?: string;
  icon:
    | "dashboard"
    | "crm"
    | "sales"
    | "hr"
    | "fleet"
    | "operations"
    | "safety"
    | "report"
    | "settings";
  children?: NavChild[];
};

export function isNavGroup(
  child: NavChild,
): child is { id: string; label: string; children: NavLink[] } {
  return Array.isArray(
    (child as { children?: NavLink[] }).children,
  );
}

export function navChildHrefs(child: NavChild): string[] {
  if (isNavGroup(child)) return child.children.map((c) => c.href);
  return [child.href];
}

export function collectNavHrefs(item: NavItem): string[] {
  const hrefs: string[] = [];
  if (item.href) hrefs.push(item.href);
  for (const child of item.children ?? []) {
    hrefs.push(...navChildHrefs(child));
  }
  return hrefs;
}

/**
 * Admin sidebar — Figma Navigation / Config Access.
 * CRM / Customer is a flat list (matches Figma); extra pages follow at the end.
 */
export const APP_NAV: NavItem[] = [
  {
    id: "dashboard",
    label: "Dashboard",
    href: "/dashboard",
    icon: "dashboard",
  },
  {
    id: "crm",
    label: "CRM / Customer",
    icon: "crm",
    children: [
      { id: "crm-dashboard", label: "CRM Dashboard", href: "/crm" },
      { id: "crm-customers", label: "Customers", href: "/crm/accounts" },
      { id: "sales-eod", label: "EOD Reports", href: "/crm/eod-reports" },
      { id: "sales-accountability", label: "Accountability", href: "/crm/accountability" },
      { id: "sales-activity", label: "Sales", href: "/crm/sales" },
      { id: "crm-contacts", label: "Contacts", href: "/crm/contacts" },
      {
        id: "crm-locations",
        label: "Locations / Wells",
        href: "/crm/locations",
      },
      { id: "crm-pricing", label: "Pricing Rules", href: "/crm/pricing-rules" },
      {
        id: "crm-requirements",
        label: "Customer Requests",
        href: "/crm/requirements",
      },
      { id: "crm-form-rules", label: "Req. Form Rules", href: "/crm/form-rules" },
      {
        id: "crm-route-rules",
        label: "Route / Ops Rules",
        href: "/crm/route-rules",
      },
      // Pages not in the Figma sidebar — kept reachable.
      { id: "sales-quotes", label: "Quotes", href: "/crm/quotes" },
      {
        id: "sales-calendar",
        label: "Sales Calendar",
        href: "/crm/sales-calendar",
      },
      {
        id: "calendar-settings",
        label: "Connected Calendar",
        href: "/crm/calendar-settings",
      },
      {
        id: "crm-ns-customer-mapping",
        label: "NetSuite Customer Mapping",
        href: "/crm/netsuite-customer-mapping",
      },
      {
        id: "crm-ns-item-mapping",
        label: "NetSuite Item Mapping",
        href: "/crm/netsuite-item-mapping",
      },
      {
        id: "crm-ns-item-rate-mapping",
        label: "Item Rate Mapping",
        href: "/crm/item-rate-mapping",
      },
    ],
  },
  {
    id: "hr",
    label: "Employees & HR",
    icon: "hr",
    children: [
      { id: "hr-dashboard", label: "HR Dashboard", href: "/hr" },
      { id: "hr-employees", label: "Employees", href: "/hr/employees" },
      { id: "hr-time-entries", label: "Time Entries", href: "/hr/time-entries", managerOnly: true },
      {
        id: "hr-time-edit-requests",
        label: "Time Edit Requests",
        href: "/hr/time-edit-requests",
        managerOnly: true,
      },
      { id: "hr-time-off", label: "Time Off", href: "/hr/time-off" },
      {
        id: "hr-payroll-review",
        label: "Payroll Review",
        href: "/hr/payroll-review",
        adminOnly: true,
      },
      {
        id: "hr-payroll-export",
        label: "Payroll Export",
        href: "/hr/payroll-export",
        adminOnly: true,
      },
      {
        id: "hr-supervisor",
        label: "Supervisor Routing",
        href: "/hr/supervisor-routing",
      },
      { id: "hr-training", label: "Training", href: "/hr/training" },
      {
        id: "hr-sse",
        label: "SSE Programme",
        href: "/hr/sse-programme",
      },
      {
        id: "hr-on-call",
        label: "On-Call Rotation",
        href: "/hr/on-call-rotation",
      },
      {
        id: "hr-gps-flags",
        label: "GPS Flag Review",
        href: "/hr/gps-flag-review",
      },
      {
        id: "hr-closeout",
        label: "Closeout Review",
        href: "/hr/closeout-review",
      },
      { id: "hr-pay-cycle", label: "Pay Cycle Setting", href: "/hr/pay-cycle", adminOnly: true },
    ],
  },
  {
    id: "fleet",
    label: "Fleet & Assets",
    icon: "fleet",
    children: [
      { id: "fleet-hub", label: "Fleet Dashboard", href: "/fleet" },
      { id: "fleet-readiness", label: "Asset Readiness", href: "/fleet/asset-readiness" },
      { id: "fleet-assets", label: "Assets", href: "/fleet/assets" },
      { id: "fleet-checkout", label: "Checkout", href: "/fleet/checkout" },
      {
        id: "fleet-inventory",
        label: "Inventory / Consumables",
        href: "/fleet/inventory",
      },
      { id: "fleet-trucks", label: "Trucks & Locations", href: "/fleet/trucks" },
      {
        id: "fleet-unaccounted",
        label: "Unaccounted Equipment",
        href: "/fleet/unaccounted",
      },
      {
        id: "fleet-inspections",
        label: "Inspections",
        href: "/fleet/inspections",
      },
      {
        id: "fleet-calibration",
        label: "Calibration",
        href: "/fleet/calibration",
      },
      {
        id: "fleet-repair-requests",
        label: "Repair Requests",
        href: "/fleet/repair-requests",
      },
      {
        id: "fleet-assignments",
        label: "Asset Assignments",
        href: "/fleet/checkout",
      },
      {
        id: "fleet-customer-owned",
        label: "Customer-Owned Equipment",
        href: "/fleet/customer-owned-equipment",
      },
      {
        id: "fleet-equipment-rules",
        label: "Required Equipment Rules",
        href: "/fleet/required-equipment-rules",
      },
    ],
  },
  {
    id: "operations",
    label: "Operations",
    icon: "operations",
    children: [
      { id: "ops-dashboard", label: "Ops Dashboard", href: "/operations" },
      {
        id: "ops-dispatch",
        label: "Dispatch Calendar",
        href: "/operations/dispatch",
      },
      {
        id: "ops-work-order",
        label: "Work Order",
        href: "/operations/work-orders",
      },
      {
        id: "ops-additional-forms",
        label: "Additional Form Req.",
        href: "/operations/additional-form-requests",
      },
      {
        id: "ops-form-corrections",
        label: "Form Corrections",
        href: "/operations/form-corrections",
      },
      {
        id: "ops-recurring",
        label: "Recurring Series",
        href: "/operations/recurring-series",
      },
      {
        id: "ops-sales-ticket",
        label: "Sales Ticket",
        href: "/operations/sales-tickets",
      },
      {
        id: "ops-billing",
        label: "Billing Reconciliation",
        href: "/operations/billing",
      },
      {
        id: "ops-po",
        label: "Purchase Order",
        href: "/operations/purchase-orders",
      },
      {
        id: "ops-netsuite",
        label: "NetSuite Handoff",
        href: "/operations/netsuite",
      },
    ],
  },
  {
    id: "safety",
    label: "Safety & Compliance",
    icon: "safety",
    children: [
      { id: "safety-dashboard", label: "Safety Dashboard", href: "/safety" },
      { id: "safety-bbs", label: "BBS", href: "/safety/bbs" },
      { id: "safety-incidents", label: "Incident Investigation", href: "/safety/incidents" },
      { id: "safety-permits", label: "JSA / PTW Review", href: "/safety/permits" },
      { id: "safety-actions", label: "Corrective Actions", href: "/safety/corrective-actions" },
      { id: "safety-audits", label: "Audit Findings", href: "/safety/audits" },
      { id: "safety-compliance", label: "Compliance Documents", href: "/safety/compliance-documents" },
      { id: "safety-packets", label: "Compliance Packets", href: "/safety/compliance-packets" },
      { id: "safety-policies", label: "Safety Policies", href: "/safety/policies" },
      { id: "safety-talks", label: "Toolbox Talks", href: "/safety/toolbox-talks" },
      { id: "safety-osha", label: "OSHA Log", href: "/safety/osha" },
      { id: "safety-forms", label: "Forms", href: "/safety/forms" },
    ],
  },
  {
    id: "report",
    label: "Reports",
    icon: "report",
    children: [
      { id: "reports-hub", label: "Reports Overview", href: "/reports" },
      { id: "reports-catalogue", label: "Report Catalogue", href: "/reports/catalogue" },
      { id: "reports-payroll", label: "Payroll-ready Report", href: "/reports/r/RPT-01" },
      { id: "reports-history", label: "Run History", href: "/reports/runs" },
    ],
  },
  {
    id: "settings",
    label: "Settings",
    icon: "settings",
    children: [
      { id: "settings-hub", label: "Settings", href: "/settings" },
      { id: "settings-company", label: "Company Profile", href: "/settings/company-profile" },
      { id: "settings-payroll", label: "Payroll Rules", href: "/settings/payroll-rules" },
      { id: "settings-time", label: "Time Categories", href: "/settings/time-categories" },
      { id: "settings-rules", label: "Business Rules", href: "/settings/business-rules" },
      { id: "settings-overrides", label: "Override Log", href: "/settings/override-log" },
      { id: "settings-retention", label: "Data Retention", href: "/settings/data-retention" },
      { id: "settings-defaults", label: "Global Defaults", href: "/settings/global-defaults" },
      { id: "settings-recipients", label: "Notification Recipients", href: "/settings/notification-recipients" },
      { id: "settings-mobile-sync", label: "Mobile Sync", href: "/settings/mobile-sync" },
      { id: "settings-users", label: "Access Control", href: "/settings/access-control/users" },
      { id: "settings-roles", label: "Roles", href: "/settings/access-control/roles" },
      { id: "settings-teams", label: "Team Access", href: "/settings/access-control/teams" },
      { id: "settings-on-call", label: "On-Call Rules", href: "/settings/on-call-rules" },
      { id: "settings-form-builder", label: "Form Builder", href: "/settings/forms/builder" },
      { id: "settings-forms", label: "Form Library", href: "/settings/forms" },
      { id: "settings-notifications", label: "Notifications", href: "/settings/notifications" },
      { id: "settings-integrations", label: "Integrations", href: "/settings/integrations" },
      { id: "settings-record-statuses", label: "Record Statuses", href: "/settings/record-statuses" },
      { id: "settings-audit", label: "Audit Log", href: "/settings/access-control/audit" },
    ],
  },
];

