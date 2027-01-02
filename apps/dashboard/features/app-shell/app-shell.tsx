"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { Bone, cn, useScrollLock } from "@dark-horse-safety/ui";
import { APP_NAV, isNavGroup } from "./nav";
import { AppHeader, AppPageToolbar } from "./app-header";
import { PreviewBanner } from "./preview-banner";
import { AppSidebar } from "./app-sidebar";
import { CRM_LIST_HEADER_ACTIONS } from "./crm-header-actions";
import {
  HeaderActionsProvider,
  useHeaderActionsSlot,
} from "./header-actions-context";
import { SessionProvider, useSession } from "./session-context";
import { BrandLoader } from "@/features/loading/brand-loader";
import { DashboardSkeleton, FormSkeleton, ListSkeleton, RecordSkeleton } from "@/features/loading/skeletons";

export type HeaderMeta = {
  breadcrumb: string;
  /** Null on detail pages — bottom row is actions-only. */
  pageTitle: string | null;
};

/** Figma app-header titles — longest prefix wins for nested `/new` routes. */
const HEADER_TITLES: { path: string; breadcrumb: string; pageTitle: string | null }[] = [
  { path: "/dashboard", breadcrumb: "Dashboard", pageTitle: null },
  { path: "/crm/accounts/new", breadcrumb: "Accounts / Customers / Add Customer", pageTitle: null },
  { path: "/crm/contacts/new", breadcrumb: "Accounts / Contacts / Add Contact", pageTitle: null },
  {
    path: "/crm/requirements/new",
    breadcrumb: "Accounts / Customers / Requirements / Add Requirement",
    pageTitle: null,
  },
  {
    path: "/crm/pricing-rules/new",
    breadcrumb: "CRM / Customer / Price List / Add Customer Price",
    pageTitle: null,
  },
  {
    path: "/crm/route-rules/new",
    breadcrumb: "Accounts / Locations / Route Rules / Add Route Rule",
    pageTitle: "Add Route Rule",
  },
  {
    path: "/crm/locations/new",
    breadcrumb: "Accounts / Locations / Add Location",
    pageTitle: null,
  },
  { path: "/crm/accounts", breadcrumb: "Accounts / Customers", pageTitle: "Customers" },
  { path: "/crm/contacts", breadcrumb: "Accounts / Contacts", pageTitle: "Contacts" },
  {
    path: "/crm/price-list",
    breadcrumb: "CRM / Customer / Price List",
    pageTitle: "Price List",
  },
  {
    path: "/crm/form-rules",
    breadcrumb: "CRM / Customer / Required Forms",
    pageTitle: "Required Forms",
  },
  {
    path: "/crm/locations",
    breadcrumb: "Accounts / Locations / Wells",
    pageTitle: "Customer Sites",
  },
  { path: "/crm/accountability", breadcrumb: "CRM / Customer / Accountability", pageTitle: "Accountability" },
  {
    path: "/crm/quotes/new",
    breadcrumb: "CRM / Customer / Quotes / Create Quote",
    pageTitle: null,
  },
  { path: "/crm/quotes", breadcrumb: "CRM / Customer / Quotes", pageTitle: "Quotes" },
  {
    path: "/crm/sales/new",
    breadcrumb: "Sales / Sales Activity / Log Activity",
    pageTitle: null,
  },
  { path: "/crm/sales", breadcrumb: "Sales / Sales Activity", pageTitle: "Sales Activity" },
  { path: "/crm", breadcrumb: "CRM / Dashboard", pageTitle: null },
  {
    path: "/hr/payroll",
    breadcrumb: "Employees & HR / Payroll",
    pageTitle: null,
  },
  {
    path: "/hr/training",
    breadcrumb: "Employees & HR / Training",
    pageTitle: null,
  },
  {
    path: "/hr/training/new",
    breadcrumb: "Employees & HR / Training",
    pageTitle: "New Training Record",
  },
  {
    path: "/hr/on-call-rotation",
    breadcrumb: "Employees & HR",
    pageTitle: "On-Call",
  },
  {
    path: "/hr/time-entries",
    breadcrumb: "Employees & HR / Time Entries",
    pageTitle: null,
  },
  {
    path: "/hr/time-off/request",
    breadcrumb: "Employees & HR / Time Off / Request Time Off",
    pageTitle: "Request Time Off",
  },
  { path: "/hr/time-off", breadcrumb: "Employees & HR / Time Off", pageTitle: "Time Off" },
  { path: "/hr/employees", breadcrumb: "Employees & HR", pageTitle: "Employees" },
  { path: "/hr", breadcrumb: "Employees & HR / HR Dashboard", pageTitle: null },
  {
    path: "/fleet/required-equipment-rules",
    breadcrumb: "Fleet & Assets",
    pageTitle: "Required Equipment Rules",
  },
  {
    path: "/fleet/customer-owned-equipment",
    breadcrumb: "Fleet & Assets / Customers' equipment",
    pageTitle: null,
  },
  {
    path: "/fleet/trucks/locations/new",
    breadcrumb: "Fleet & Assets / Trucks & Locations / Add Location",
    pageTitle: null,
  },
  {
    path: "/fleet/trucks/locations",
    breadcrumb: "Fleet & Assets / Trucks & Locations",
    pageTitle: null,
  },
  {
    path: "/fleet/trucks",
    breadcrumb: "Fleet & Assets",
    pageTitle: null,
  },
  {
    path: "/fleet/repair-requests",
    breadcrumb: "Fleet & Assets",
    pageTitle: "Repair Requests",
  },
  {
    path: "/fleet/inspections",
    breadcrumb: "Fleet & Assets",
    pageTitle: "Inspections",
  },
  {
    path: "/fleet/calibration",
    breadcrumb: "Fleet & Assets",
    pageTitle: "Calibration",
  },
  { path: "/fleet/assets", breadcrumb: "Fleet & Assets", pageTitle: null },
  { path: "/fleet", breadcrumb: "Fleet & Assets / Fleet Dashboard", pageTitle: null },
  { path: "/operations/tech-messages", breadcrumb: "Operations / Technician messages", pageTitle: null },
  { path: "/operations/review", breadcrumb: "Operations / Review", pageTitle: null },
  { path: "/operations/expenses", breadcrumb: "Operations / Expenses", pageTitle: null },
  {
    path: "/operations/purchase-orders/new",
    breadcrumb: "Operations / Purchase Orders",
    pageTitle: "Add Purchase Order",
  },
  {
    path: "/operations/purchase-orders",
    breadcrumb: "Operations",
    pageTitle: "Purchase Orders",
  },
  { path: "/operations/billing", breadcrumb: "Operations / Billing", pageTitle: null },
  {
    path: "/operations/sales-tickets",
    breadcrumb: "Operations",
    pageTitle: "Sales Ticket Review Queue",
  },
  {
    path: "/operations/recurring-series",
    breadcrumb: "Operations / Recurring Series",
    pageTitle: null,
  },
  {
    path: "/operations/work-orders/new",
    breadcrumb: "Operations / Work Order",
    pageTitle: "Create Work Order",
  },
  {
    path: "/operations/work-orders",
    breadcrumb: "Operations / Work Orders",
    pageTitle: null,
  },
  {
    path: "/operations/dispatch",
    breadcrumb: "Operations",
    pageTitle: "Dispatch Calendar",
  },
  { path: "/operations", breadcrumb: "Operations / Operations Dashboard", pageTitle: null },
  {
    path: "/safety/toolbox-talks",
    breadcrumb: "Safety & Compliance / Toolbox Talks",
    pageTitle: "Toolbox Talks",
  },
  { path: "/safety/filed-forms", breadcrumb: "Safety & Compliance / Safety Forms", pageTitle: null },
  {
    path: "/safety/audits",
    breadcrumb: "Safety & Compliance / Audit Findings",
    pageTitle: "Audit Findings",
  },
  {
    path: "/safety/corrective-actions",
    breadcrumb: "Safety & Compliance / Corrective Actions",
    pageTitle: "Corrective Actions",
  },
  {
    path: "/safety/policies",
    breadcrumb: "Safety & Compliance / Safety Policies",
    pageTitle: "Safety Policies",
  },
  {
    path: "/safety/osha",
    breadcrumb: "Safety & Compliance / OSHA Log",
    pageTitle: "OSHA Log",
  },
  { path: "/safety/compliance-packets", breadcrumb: "Safety & Compliance / Customer Compliance Packets", pageTitle: null },
  {
    path: "/safety/bbs",
    breadcrumb: "Safety & Compliance / BBS",
    pageTitle: "BBS Observations",
  },
  {
    path: "/safety/forms",
    breadcrumb: "Safety & Comp. / Forms",
    pageTitle: null,
  },
  {
    path: "/safety/incidents",
    breadcrumb: "Safety & Compliance / Incident Investigation",
    pageTitle: "Incident Investigation",
  },
  { path: "/safety", breadcrumb: "Safety & Compliance / Safety Dashboard", pageTitle: null },
  {
    path: "/reports/quote-variance",
    breadcrumb: "Report",
    pageTitle: "Quote Variance Report",
  },
  {
    path: "/reports/rate-adjustments",
    breadcrumb: "Report",
    pageTitle: "Ticket Adjustments",
  },
  { path: "/reports/build", breadcrumb: "Reports / All Reports / Build Custom Report", pageTitle: "Build Custom Report" },
  { path: "/reports", breadcrumb: "Reports / All Reports", pageTitle: "All Reports" },
  { path: "/settings/access-control/users", breadcrumb: "Settings / Users", pageTitle: "Users" },
  { path: "/settings/access-control/audit", breadcrumb: "Settings / Audit Log", pageTitle: "Audit Log" },
  { path: "/settings/company-profile", breadcrumb: "Settings / Company Profile", pageTitle: "Company Profile" },
  { path: "/settings/payroll-rules", breadcrumb: "Settings / Payroll Rules", pageTitle: "Payroll Rules" },
  { path: "/settings/override-log", breadcrumb: "Settings / Override Log", pageTitle: "Override Log" },
  { path: "/settings/notifications", breadcrumb: "Settings / Notifications", pageTitle: "Notifications" },
  { path: "/settings/integrations", breadcrumb: "Settings / Integrations", pageTitle: "Integrations" },
  { path: "/settings/users", breadcrumb: "Settings / Access Control", pageTitle: "Access Control" },
  { path: "/settings", breadcrumb: "Settings / Settings Overview", pageTitle: null },
];

function splitLegacyTitle(title: string): HeaderMeta {
  const parts = title
    .split(/\s*(?:>|\/)\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length <= 1) {
    return { breadcrumb: title, pageTitle: title || null };
  }
  return {
    breadcrumb: parts.slice(0, -1).join(" / "),
    pageTitle: parts[parts.length - 1] ?? null,
  };
}

function headerMetaForPath(pathname: string): HeaderMeta {
  if (pathname === "/dashboard") {
    return { breadcrumb: "Dashboard", pageTitle: null };
  }

  // Edit routes — keep page title
  if (/^\/crm\/accounts\/[^/]+\/edit$/.test(pathname)) {
    return { breadcrumb: "Accounts / Customers / Edit Customer", pageTitle: null };
  }
  if (/^\/crm\/locations\/[^/]+\/edit$/.test(pathname)) {
    return { breadcrumb: "Accounts / Locations / Wells / Edit Location", pageTitle: null };
  }
  if (/^\/crm\/pricing-rules\/[^/]+\/edit$/.test(pathname)) {
    return { breadcrumb: "CRM / Customer / Price List / Edit Customer Price", pageTitle: null };
  }
  if (/^\/crm\/price-list\/[^/]+$/.test(pathname)) {
    return { breadcrumb: "CRM / Customer / Price List / Item", pageTitle: null };
  }
  if (/^\/crm\/requirements\/[^/]+\/edit$/.test(pathname)) {
    return {
      breadcrumb: "Accounts / Customers / Requirements / Edit Requirement",
      pageTitle: null,
    };
  }
  if (/^\/crm\/route-rules\/[^/]+\/edit$/.test(pathname)) {
    return {
      breadcrumb: "Accounts / Locations / Route Rules / Edit Route Rule",
      pageTitle: "Edit Route Rule",
    };
  }
  if (/^\/crm\/quotes\/[^/]+\/edit$/.test(pathname)) {
    return { breadcrumb: "CRM / Customer / Quotes / Edit Quote", pageTitle: null };
  }
  if (/^\/crm\/sales\/[^/]+\/edit$/.test(pathname)) {
    return { breadcrumb: "Sales / Sales Activity / Edit Activity", pageTitle: null };
  }
  if (/^\/crm\/contacts\/[^/]+\/edit$/.test(pathname)) {
    return { breadcrumb: "Accounts / Contacts / Edit Contact", pageTitle: null };
  }

  if (/^\/crm\/accounts\/[^/]+\/card-reconciliation$/.test(pathname)) {
    return {
      breadcrumb: "Accounts / Customers / Card Reconciliation",
      pageTitle: "Card Reconciliation",
    };
  }

  // Detail routes — breadcrumb only; actions live in row 2 via context
  if (/^\/crm\/accounts\/[^/]+$/.test(pathname) && pathname !== "/crm/accounts/new") {
    return { breadcrumb: "Accounts / Customers / Detail", pageTitle: null };
  }
  if (/^\/crm\/eod-reports\/[^/]+$/.test(pathname)) {
    return { breadcrumb: "CRM / Customer / Accountability / EOD Report", pageTitle: null };
  }
  if (/^\/crm\/quotes\/[^/]+\/preview$/.test(pathname)) {
    return { breadcrumb: "CRM / Customer / Quotes / Preview", pageTitle: null };
  }
  if (/^\/crm\/quotes\/[^/]+$/.test(pathname) && pathname !== "/crm/quotes/new") {
    return { breadcrumb: "CRM / Customer / Quotes / Detail", pageTitle: null };
  }
  if (/^\/crm\/sales\/[^/]+$/.test(pathname) && pathname !== "/crm/sales/new") {
    return { breadcrumb: "Sales / Sales Activity / Detail", pageTitle: null };
  }
  if (/^\/crm\/contacts\/[^/]+$/.test(pathname) && pathname !== "/crm/contacts/new") {
    return { breadcrumb: "Accounts / Contacts / Detail", pageTitle: null };
  }
  if (
    /^\/crm\/locations\/[^/]+$/.test(pathname) &&
    pathname !== "/crm/locations/new"
  ) {
    return { breadcrumb: "Accounts / Locations / Wells", pageTitle: null };
  }
  if (pathname === "/fleet/inspections/new") {
    return {
      breadcrumb: "Fleet & Assets / Inspections / Add Record",
      pageTitle: null,
    };
  }
  if (/^\/fleet\/inspections\/[^/]+\/edit$/.test(pathname)) {
    return {
      breadcrumb: "Fleet & Assets / Edit Inspection",
      pageTitle: "Edit Inspection",
    };
  }
  if (
    /^\/fleet\/inspections\/[^/]+$/.test(pathname) &&
    pathname !== "/fleet/inspections"
  ) {
    // The route segment is the record id; only an INS code is worth showing.
    const segment = pathname.split("/").pop()?.toUpperCase() ?? "";
    const code = segment.startsWith("INS-") ? segment : "Detail";
    return {
      breadcrumb: `Fleet & Assets / Inspections / ${code}`,
      pageTitle: null,
    };
  }
  if (/^\/operations\/work-orders\/[^/]+\/edit$/.test(pathname)) {
    return { breadcrumb: "Operations / Work Order", pageTitle: "Edit Work Order" };
  }
  if (
    /^\/operations\/work-orders\/[^/]+$/.test(pathname) &&
    pathname !== "/operations/work-orders/new"
  ) {
    return { breadcrumb: "Operations / Work Order / Detail", pageTitle: null };
  }
  if (/^\/operations\/sales-tickets\/[^/]+$/.test(pathname)) {
    return { breadcrumb: "Operations / Sales Ticket / Detail", pageTitle: null };
  }
  if (/^\/operations\/recurring-series\/[^/]+$/.test(pathname)) {
    return {
      breadcrumb: "Operations / Recurring Series / Detail",
      pageTitle: null,
    };
  }
  if (/^\/operations\/billing\/invoices\/[^/]+$/.test(pathname)) {
    return { breadcrumb: "Operations / Billing / Invoice", pageTitle: null };
  }
  if (/^\/safety\/forms\/[^/]+\/preview$/.test(pathname)) {
    return { breadcrumb: "Safety & Comp. / Forms / Blank form", pageTitle: null };
  }
  if (/^\/forms\/[^/]+$/.test(pathname)) {
    return { breadcrumb: "Safety & Comp. / Forms", pageTitle: null };
  }
  if (/^\/safety\/forms\/[^/]+$/.test(pathname)) {
    return { breadcrumb: "Safety & Comp. / Forms", pageTitle: null };
  }

  if (pathname === "/fleet/calibration/new") {
    return { breadcrumb: "Fleet & Assets / Calibration / Add Record", pageTitle: null };
  }
  if (/^\/fleet\/calibration\/[^/]+$/.test(pathname)) {
    return { breadcrumb: "Fleet & Assets / Calibration", pageTitle: null };
  }
  if (pathname === "/fleet/repair-requests/new") {
    return { breadcrumb: "Fleet & Assets / Repair Requests / Create", pageTitle: null };
  }
  if (/^\/fleet\/repair-requests\/[^/]+$/.test(pathname)) {
    return { breadcrumb: "Fleet & Assets / Repair Requests", pageTitle: null };
  }
  if (pathname === "/fleet/inspections/new") {
    return { breadcrumb: "Fleet & Assets / Inspections / Add Record", pageTitle: null };
  }
  if (/^\/fleet\/inspections\/[^/]+$/.test(pathname)) {
    return { breadcrumb: "Fleet & Assets / Inspections", pageTitle: null };
  }
  if (pathname === "/fleet/checkout") {
    return { breadcrumb: "Fleet & Assets / Checkout & Check-In", pageTitle: null };
  }
  if (pathname === "/fleet/inventory") {
    return { breadcrumb: "Fleet & Assets / Truck stock", pageTitle: null };
  }
  // Truck and location records: the URL carries the name's slug ("dhs-1017", "andrews-hq") or a location's uuid.
  const placeRecord = pathname.match(/^\/fleet\/trucks\/(locations\/)?([^/]+)(\/edit)?$/);
  if (placeRecord && placeRecord[2] !== "new" && (placeRecord[1] || placeRecord[2] !== "locations")) {
    const raw = decodeURIComponent(placeRecord[2] ?? "");
    const name = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(raw) ? "" : placeRecord[1] ? raw.replace(/-/g, " ").toUpperCase() : raw.toUpperCase();
    const trail = [placeRecord[1] ? "Locations" : "", name, placeRecord[3] ? "Edit" : ""].filter(Boolean).join(" / ");
    return { breadcrumb: `Fleet & Assets / Trucks & Locations / ${trail}`, pageTitle: null };
  }
  if (pathname === "/fleet/customer-owned-equipment/new") {
    return { breadcrumb: "Fleet & Assets / Customers' equipment / Add", pageTitle: null };
  }
  if (/^\/fleet\/customer-owned-equipment\/[^/]+\/edit$/.test(pathname)) {
    return { breadcrumb: "Fleet & Assets / Customers' equipment / Edit", pageTitle: null };
  }
  if (pathname === "/fleet/assets/new") {
    return { breadcrumb: "Fleet & Assets / Assets / Add Asset", pageTitle: null };
  }
  const assetMove = pathname.match(/^\/fleet\/assets\/([^/]+)\/move$/);
  if (assetMove) {
    const code = decodeURIComponent(assetMove[1] ?? "").toUpperCase();
    return { breadcrumb: `Fleet & Assets / Assets / ${code} / Move`, pageTitle: null };
  }
  const assetEdit = pathname.match(/^\/fleet\/assets\/([^/]+)\/edit$/);
  if (assetEdit) {
    const code = decodeURIComponent(assetEdit[1] ?? "").toUpperCase();
    return { breadcrumb: `Fleet & Assets / Assets / ${code} / Edit`, pageTitle: null };
  }
  const assetRecord = pathname.match(/^\/fleet\/assets\/([^/]+)$/);
  if (assetRecord) {
    const code = decodeURIComponent(assetRecord[1] ?? "").toUpperCase();
    return { breadcrumb: `Fleet & Assets / Assets / ${code}`, pageTitle: null };
  }

  if (/^\/settings\/access-control\/users\/[^/]+$/.test(pathname)) {
    return { breadcrumb: "Settings / Users", pageTitle: "Login" };
  }
  if (/^\/settings\/mobile-sync\/errors\/[^/]+$/.test(pathname)) {
    return { breadcrumb: "Settings / Integrations", pageTitle: "Sync Error" };
  }

  const rootCause = pathname.match(/^\/safety\/incidents\/([^/]+)\/root-cause$/);
  if (rootCause) {
    const code = decodeURIComponent(rootCause[1] ?? "").toUpperCase();
    return { breadcrumb: `Safety & Compliance / Incident Investigation / ${code} / Root Cause Analysis`, pageTitle: null };
  }
  const acknowledgements = pathname.match(/^\/safety\/policies\/([^/]+)\/acknowledgements$/);
  if (acknowledgements) {
    return { breadcrumb: "Safety & Compliance / Safety Policies", pageTitle: null };
  }
  const action = pathname.match(/^\/safety\/corrective-actions\/([^/]+)$/);
  if (action) {
    const code = decodeURIComponent(action[1] ?? "").toUpperCase();
    return { breadcrumb: `Safety & Compliance / Corrective Actions / ${code}`, pageTitle: null };
  }
  const audit = pathname.match(/^\/safety\/audits\/([^/]+)$/);
  if (audit) {
    const code = decodeURIComponent(audit[1] ?? "").toUpperCase();
    return { breadcrumb: `Safety & Compliance / Audit Findings / ${code}`, pageTitle: null };
  }
  const talk = pathname.match(/^\/safety\/toolbox-talks\/([^/]+)$/);
  if (talk) {
    const code = decodeURIComponent(talk[1] ?? "").toUpperCase();
    return { breadcrumb: `Safety & Compliance / Toolbox Talks / ${code}`, pageTitle: null };
  }
  const policy = pathname.match(/^\/safety\/policies\/([^/]+)$/);
  if (policy) {
    return { breadcrumb: "Safety & Compliance / Safety Policies", pageTitle: null };
  }
  // A compliance document, or the review of a JSA or permit: single records of the Safety Forms list.
  const filedForm = pathname.match(/^\/safety\/(?:compliance-documents|permits)\/([^/]+)$/);
  if (filedForm) {
    const code = decodeURIComponent(filedForm[1] ?? "").toUpperCase();
    return { breadcrumb: `Safety & Compliance / Safety Forms / ${code}`, pageTitle: null };
  }
  const incident = pathname.match(/^\/safety\/incidents\/([^/]+)$/);
  if (incident) {
    const code = decodeURIComponent(incident[1] ?? "").toUpperCase();
    return { breadcrumb: `Safety & Compliance / Incident Investigation / ${code}`, pageTitle: null };
  }
  const observation = pathname.match(/^\/safety\/bbs\/([^/]+)$/);
  if (observation) {
    const code = decodeURIComponent(observation[1] ?? "").toUpperCase();
    return { breadcrumb: `Safety & Compliance / BBS / ${code}`, pageTitle: null };
  }

  const reportDoc = pathname.match(/^\/reports\/r\/([^/]+)$/);
  if (reportDoc) {
    return { breadcrumb: `Reports / All Reports / ${decodeURIComponent(reportDoc[1] ?? "").toUpperCase()}`, pageTitle: null };
  }
  const reportRun = pathname.match(/^\/reports\/runs\/([^/]+)$/);
  if (reportRun) {
    return { breadcrumb: "Reports / Run History / Failure Detail", pageTitle: null };
  }
  const exact = HEADER_TITLES.find((entry) => entry.path === pathname);
  if (exact) {
    return { breadcrumb: exact.breadcrumb, pageTitle: exact.pageTitle };
  }

  const prefixed = [...HEADER_TITLES]
    .sort((a, b) => b.path.length - a.path.length)
    .find(
      (entry) =>
        pathname === entry.path || pathname.startsWith(`${entry.path}/`),
    );
  if (prefixed) {
    return { breadcrumb: prefixed.breadcrumb, pageTitle: prefixed.pageTitle };
  }

  for (const item of APP_NAV) {
    if (item.href && (pathname === item.href || pathname.startsWith(`${item.href}/`))) {
      return { breadcrumb: item.label, pageTitle: item.label };
    }
    for (const child of item.children ?? []) {
      const links = isNavGroup(child) ? child.children : [child];
      for (const link of links) {
        if (pathname === link.href || pathname.startsWith(`${link.href}/`)) {
          const section = item.label.includes(" / ")
            ? item.label.split(" / ")[0]!
            : item.label;
          return { breadcrumb: `${section}`, pageTitle: link.label };
        }
      }
    }
  }

  return splitLegacyTitle("Dark Horse Display");
}

function staticHeaderActions(pathname: string) {
  const path = pathname.replace(/\/$/, "") || "/";
  const Action = CRM_LIST_HEADER_ACTIONS[path];
  return Action ? <Action /> : null;
}

function AppShellInner({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { loading, user } = useSession();
  const { actionsOverride, breadcrumbOverride, pageTitleOverride } =
    useHeaderActionsSlot();
  const [mobileMenuPath, setMobileMenuPath] = React.useState<string | null>(null);
  const mobileOpen = mobileMenuPath === pathname;

  React.useEffect(() => {
    setMobileMenuPath(null);
  }, [pathname]);

  useScrollLock(mobileOpen);

  React.useEffect(() => {
    if (!mobileOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setMobileMenuPath(null);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  const meta = headerMetaForPath(pathname);
  const breadcrumb = breadcrumbOverride ?? meta.breadcrumb;
  const pageTitle = pageTitleOverride ?? meta.pageTitle;
  const actions =
    actionsOverride !== undefined
      ? actionsOverride
      : staticHeaderActions(pathname);
  // Pages without a title (the main Dashboard) carry their actions in the top bar, as in Figma.
  const actionsInHeader = !pageTitle && ["/dashboard", "/hr", "/fleet", "/operations", "/safety", "/settings"].includes(pathname);
  const hasPageToolbar = Boolean(pageTitle) || (Boolean(actions) && !actionsInHeader);

  if (loading) return <ShellSkeleton pathname={pathname} toolbar={hasPageToolbar} />;

  if (!user) {
    return (
      <div className="flex h-dvh w-full items-center justify-center bg-shell p-6">
        <BrandLoader label="Redirecting" />
      </div>
    );
  }

  return (
    <div data-app-root className="flex h-dvh overflow-hidden bg-shell text-foreground">
      <AppSidebar
        mobileOpen={mobileOpen}
        onClose={() => setMobileMenuPath(null)}
      />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <PreviewBanner />
        <AppHeader
          breadcrumb={breadcrumb}
          actions={actionsInHeader ? actions : undefined}
          menuOpen={mobileOpen}
          onMenuClick={() =>
            setMobileMenuPath((prev) => (prev === pathname ? null : pathname))
          }
        />
        <main
          data-scroll-lock-root
          className={cn(
            "min-h-0 flex-1 overflow-x-hidden overflow-y-auto bg-shell scrollbar-hidden",
            // Title/actions own equal py — don't add extra page top padding under them
            hasPageToolbar && "[&>*:last-child]:!pt-0",
          )}
        >
          <AppPageToolbar pageTitle={pageTitle} actions={actionsInHeader ? null : actions} />
          {children}
        </main>
      </div>
    </div>
  );
}

/** The first load, before the session is known: the shell itself, with the likely shape of the page in it. */
function ShellSkeleton({ pathname, toolbar }: { pathname: string; toolbar: boolean }) {
  const parts = pathname.split("/").filter(Boolean);
  const what = "the page";
  return (
    <div data-app-root className="flex h-dvh overflow-hidden bg-shell">
      <div aria-hidden className="hidden h-full w-[256px] shrink-0 flex-col border-r-[0.5px] border-[#27272A] bg-[#09090B] lg:flex print:hidden">
        <div className="flex h-[72px] shrink-0 items-center gap-2 border-b-[0.5px] border-[#27272A] px-[30px]">
          <Bone className="h-5 w-5 rounded-full" />
          <Bone className="h-3 w-32" />
        </div>
        <div className="space-y-5 px-[30px] py-6">
          {["w-24", "w-16", "w-28", "w-14", "w-20", "w-24", "w-16"].map((width, i) => (
            <div key={i} className="flex items-center gap-3">
              <Bone className="h-4 w-4" />
              <Bone className={cn("h-3", width)} />
            </div>
          ))}
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div aria-hidden className="flex h-[72px] shrink-0 items-center gap-2 border-b-[0.5px] border-[#27272A] bg-[#09090B] p-5 sm:gap-4">
          <Bone className="h-8 w-8 shrink-0 rounded-[8px] lg:hidden" />
          <Bone className="h-3 w-40" />
          <Bone className="ml-auto h-8 w-8 shrink-0 rounded-[8px]" />
        </div>
        <main className={cn("min-h-0 flex-1 overflow-hidden bg-shell", toolbar && "[&>*:last-child]:!pt-0")}>
          {toolbar ? (
            <div aria-hidden className="px-3 py-3 sm:px-6 sm:py-3.5">
              <Bone className="my-0.5 h-6 w-48" />
            </div>
          ) : null}
          {parts.length < 2 ? (
            <DashboardSkeleton what={what} tiles={5} />
          ) : ["new", "edit"].includes(parts[parts.length - 1]) ? (
            <FormSkeleton what={what} sections={[4, 6]} />
          ) : parts.length > 2 ? (
            <RecordSkeleton what={what} />
          ) : (
            <ListSkeleton what={what} tiles={5} filters={3} cols={7} />
          )}
        </main>
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <HeaderActionsProvider>
        <AppShellInner>{children}</AppShellInner>
      </HeaderActionsProvider>
    </SessionProvider>
  );
}
