import type { KpiCell, SortOption } from "./crm-types";

/** KPI chrome only — values filled from API via `kpiCellsFromApi`. */
export const CUSTOMERS_KPI_SHELL: KpiCell[] = [
  { title: "Active customers", value: "—", icon: "folder" },
  { title: "Open jobs", value: "—", icon: "time" },
  { title: "Requirements to review", value: "—", icon: "document" },
  { title: "Without own prices", value: "—", icon: "lightning" },
];

export const CONTACTS_KPI_SHELL: KpiCell[] = [
  { title: "Total Contacts", value: "—", icon: "customers" },
  { title: "Primary Contacts", value: "—", icon: "time" },
  { title: "Missing Email", value: "—", icon: "edit" },
  { title: "Missing Phone", value: "—", icon: "wrench" },
];

export const LOCATIONS_KPI_SHELL: KpiCell[] = [
  { title: "Total Locations", value: "—", icon: "document" },
  { title: "Active Sites", value: "—", icon: "time" },
  { title: "Inactive", value: "—", icon: "document" },
  { title: "Missing GPS", value: "—", icon: "lightning" },
];

export const PRICING_KPI_SHELL: KpiCell[] = [
  { title: "Prices in use", value: "—", icon: "document" },
  { title: "Customers with own prices", value: "—", icon: "time" },
  { title: "Active customers on list price", value: "—", icon: "document" },
  { title: "Ending in 30 days", value: "—", icon: "lightning" },
];

export const REQUIREMENTS_KPI_SHELL: KpiCell[] = [
  { title: "Total Requirements", value: "—", icon: "document" },
  { title: "Needs Review", value: "—", icon: "time" },
  { title: "Expiring", value: "—", icon: "document" },
  { title: "Missing Docs", value: "—", icon: "lightning" },
];

export const ROUTE_RULES_KPI_SHELL: KpiCell[] = [
  { title: "Sites with a Rule", value: "—", icon: "document" },
  { title: "Using System Default", value: "—", icon: "time" },
  { title: "GPS Flags this Cycle", value: "—", icon: "document" },
  // The API counts sites missing GPS or needing review (sites with no rule = "Using System Default").
  { title: "Sites Needing Setup", value: "—", icon: "lightning" },
];

export const EOD_KPI_SHELL: KpiCell[] = [
  { title: "Due Today", value: "—", meta: "Reports Due", icon: "lightning" },
  { title: "Submitted", value: "—", meta: "Today", icon: "document" },
  { title: "Missing", value: "—", meta: "Not Submitted", icon: "time" },
  {
    title: "Team Activities",
    value: "—",
    meta: "Team · This Week",
    icon: "document",
  },
  { title: "Team Pipeline", value: "—", meta: "This Week", icon: "folder" },
];

export const CUSTOMERS_SORT_OPTIONS: SortOption[] = [
  { id: "name", label: "Customer name" },
  { id: "code", label: "Customer ID" },
  { id: "createdAt", label: "Created" },
  // No "Last activity": nothing stamps Customer.lastActivityAt and sorting by newest activity needs a per-request aggregate.
  { id: "status", label: "Status" },
];

export const CONTACTS_SORT_OPTIONS: SortOption[] = [
  { id: "fullName", label: "Name" },
  { id: "code", label: "Code" },
  // No Created / Status: the handoff load gave every contact the same created time and status.
];

export const LOCATIONS_SORT_OPTIONS: SortOption[] = [
  { id: "customer", label: "Customer" },
  { id: "name", label: "Well name" },
  // No Created / Status: every handoff site has the same created time and status.
  { id: "county", label: "County" },
];

export const PRICING_SORT_OPTIONS: SortOption[] = [
  { id: "customer", label: "Customer" },
  { id: "serviceItem", label: "Item" },
  { id: "rate", label: "Rate" },
  { id: "effectiveFrom", label: "Start date" },
  { id: "createdAt", label: "Created" },
  { id: "status", label: "Status" },
];

export const REQUIREMENTS_SORT_OPTIONS: SortOption[] = [
  { id: "customer", label: "Customer" },
  { id: "name", label: "Requirement" },
  { id: "dueDate", label: "Due date" },
  { id: "status", label: "Status" },
  { id: "enforcementLevel", label: "Enforcement level" },
  // Sorts by the customer's contact count; nothing counts affected technicians yet.
  { id: "techniciansAffected", label: "Customer contacts" },
];

export const ROUTE_RULES_SORT_OPTIONS: SortOption[] = [
  { id: "site", label: "Site" },
  { id: "customer", label: "Customer" },
  { id: "radius", label: "Radius" },
  { id: "rule", label: "Rule" },
  { id: "source", label: "Source" },
  { id: "flagRaised", label: "Flag Raised" },
  { id: "lastModified", label: "Last Modified" },
];

export const EOD_SORT_OPTIONS: SortOption[] = [
  { id: "reportDate", label: "Date" },
  { id: "rep", label: "Rep" },
  { id: "activities", label: "Activities" },
  { id: "pipelineAdded", label: "Pipeline Added" },
  { id: "status", label: "Status" },
];

export const CONTACT_DETAIL_TABS = [
  { id: "overview" as const, label: "Overview" },
  { id: "activity" as const, label: "Activity" },
  { id: "quotes" as const, label: "Quotes" },
  { id: "work-orders" as const, label: "Work Orders" },
];

export const LOCATION_DETAIL_TABS = [...CONTACT_DETAIL_TABS, { id: "rules" as const, label: "Rules" }];

/** Preferred order of API kpi keys when filling shells. */
export const KPI_KEY_ORDER = [
  "total",
  "active",
  "openJobs",
  "requirementsToReview",
  "pricingRulesMissing",
  "needsReview",
  "archived",
  "customersConfigured",
  "primary",
  "missingEmail",
  "missingPhone",
  "sitesWithRule",
  "usingSystemDefault",
  "gpsFlagsThisCycle",
  "sitesWithNoRule",
  "inactive",
  "missingGps",
  "customersPriced",
  "hardGate",
  "missing",
  "expiring",
  "missingDocs",
  "geofenced",
  "today",
  "submitted",
  "pending",
  "activities",
  "pipeline",
  "thisWeek",
  "calls",
  "visits",
  "meetings",
  "followUps",
  "draft",
  "sent",
  "approved",
  "expired",
  "converted",
] as const;
