import type { SortOption } from "./crm-types";

export const CUSTOMERS_SORT_OPTIONS: SortOption[] = [
  { id: "name", label: "Customer name" },
  { id: "code", label: "Customer ID" },
  { id: "createdAt", label: "Created" },
  // No "Last activity": nothing stamps Customer.lastActivityAt and sorting by newest activity needs a per-request aggregate.
  { id: "status", label: "Status" },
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
