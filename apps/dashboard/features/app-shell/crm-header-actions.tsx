"use client";

import type { ReactElement } from "react";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DashboardToolbarButton,
  SyncIcon,
} from "@dark-horse-safety/ui";
import { crmApi } from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import {
  CRM_SYNC_LABEL_FALLBACK,
  formatCrmSyncLabel,
} from "../crm/crm-constants";
import { AddUserIcon } from "../crm/crm-list-page-shell";
import { useCanManage } from "./managers-only";

/** Shared Figma header CTA — primary toolbar button. */
function AddHeaderButton({
  href,
  label,
  shortLabel,
}: {
  href: string;
  label: string;
  shortLabel?: string;
}) {
  const mobile = shortLabel ?? label.split(" ").slice(-1)[0] ?? label;
  return (
    <Link href={href} className="inline-flex max-w-full shrink-0">
      <DashboardToolbarButton
        variant="primary"
        leftIcon={<AddUserIcon className="shrink-0" />}
        className="!px-2.5 sm:!px-3"
      >
        <span className="hidden sm:inline">{label}</span>
        <span className="sm:hidden">{mobile}</span>
      </DashboardToolbarButton>
    </Link>
  );
}

/** Figma CRM dashboard header trailing — last synced + Run sync + add customer. */
export function CrmDashboardHeaderActions() {
  const canManage = useCanManage();
  const [syncLabel, setSyncLabel] = React.useState(CRM_SYNC_LABEL_FALLBACK);
  const [syncing, setSyncing] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const overview = await crmApi.dashboardOverview();
        if (cancelled) return;
        setSyncLabel(formatCrmSyncLabel(overview.data.syncedAt));
      } catch {
        /* keep fallback label */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleDashboardSync() {
    setSyncing(true);
    try {
      const res = await crmApi.dashboardSync();
      setSyncLabel(formatCrmSyncLabel(res.data.syncedAt));
      toastSuccess(
        res.data.ok
          ? `Synced · ${formatCrmSyncLabel(res.data.syncedAt)}`
          : "Sync completed",
      );
    } catch (err) {
      toastApiError(err);
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1.5 sm:gap-3">
      <p className="hidden shrink-0 font-sans text-[12px] font-normal uppercase leading-none text-[#71717B] md:block md:text-[13px]">
        {syncLabel}
      </p>
      {canManage ? (
        <DashboardToolbarButton
          leftIcon={<SyncIcon className="shrink-0" />}
          className="!px-2.5 sm:!px-3"
          disabled={syncing}
          onClick={() => void handleDashboardSync()}
        >
          <span className="hidden sm:inline">
            {syncing ? "Syncing…" : "Run sync"}
          </span>
          <span className="sm:hidden">Sync</span>
        </DashboardToolbarButton>
      ) : null}
      <Link href="/crm/accounts/new" className="inline-flex shrink-0">
        <DashboardToolbarButton
          variant="primary"
          leftIcon={<AddUserIcon className="shrink-0" />}
          className="!px-2.5 sm:!px-3"
        >
          <span className="hidden sm:inline">Add customer</span>
          <span className="sm:hidden">Add</span>
        </DashboardToolbarButton>
      </Link>
    </div>
  );
}

export function AddCustomerHeaderButton() {
  return (
    <AddHeaderButton
      href="/crm/accounts/new"
      label="Add customer"
      shortLabel="Add"
    />
  );
}

export function AddContactHeaderButton() {
  return (
    <AddHeaderButton
      href="/crm/contacts/new"
      label="Add Contact"
      shortLabel="Add"
    />
  );
}

export function AddLocationHeaderButton() {
  return (
    <AddHeaderButton
      href="/crm/locations/new"
      label="Add Location"
      shortLabel="Add"
    />
  );
}

export function AddPricingRuleHeaderButton() {
  return (
    <AddHeaderButton
      href="/crm/pricing-rules/new"
      label="Add Pricing Rule"
      shortLabel="Add"
    />
  );
}

export function AddRequirementHeaderButton() {
  if (!useCanManage()) return null;
  return (
    <AddHeaderButton
      href="/crm/requirements/new"
      label="Add Requirement"
      shortLabel="Add"
    />
  );
}

export function AddFormRuleHeaderButton() {
  if (!useCanManage()) return null;
  return (
    <AddHeaderButton
      href="/crm/form-rules/new"
      label="Add Form Rule"
      shortLabel="Add"
    />
  );
}

export function AddRouteRuleHeaderButton() {
  if (!useCanManage()) return null;
  return (
    <AddHeaderButton
      href="/crm/route-rules/new"
      label="Add Route Rule"
      shortLabel="Add"
    />
  );
}

function QuoteDocIcon({ className }: { className?: string }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className={className}
    >
      <path
        d="M8 3.5h5.5L18 8v12.5a1 1 0 01-1 1H8a1 1 0 01-1-1v-16a1 1 0 011-1z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M13.5 3.5V8H18"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M12 12v5M9.5 14.5h5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function CreateQuoteHeaderButton() {
  const router = useRouter();
  // A button, not a button inside a link (invalid nested interactive content).
  return (
    <DashboardToolbarButton
      variant="primary"
      leftIcon={<QuoteDocIcon className="shrink-0" />}
      showChevron
      className="max-w-full !px-2.5 sm:!px-3"
      onClick={() => router.push("/crm/quotes/new")}
    >
      <span className="hidden sm:inline">Create Quote</span>
      <span className="sm:hidden">Quote</span>
    </DashboardToolbarButton>
  );
}

export function LogActivityHeaderButton() {
  return (
    <AddHeaderButton
      href="/crm/sales/new"
      label="Log Activity"
      shortLabel="Log"
    />
  );
}

/** Figma EOD list header — Create Work Order (clipboard + chevron). */
function ClipboardCheckIcon({ className }: { className?: string }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className={className}
    >
      <path
        d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1H9V5Z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="m9 14 2 2 4-4"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function CreateWorkOrderHeaderButton() {
  return (
    <Link href="/operations/work-orders/new" className="inline-flex max-w-full shrink-0">
      <DashboardToolbarButton
        variant="primary"
        leftIcon={<ClipboardCheckIcon className="shrink-0" />}
        showChevron
        className="!px-2.5 sm:!px-3"
      >
        <span className="hidden sm:inline">Create Work Order</span>
        <span className="sm:hidden">Work Order</span>
      </DashboardToolbarButton>
    </Link>
  );
}

/** Main /dashboard header row-2 — last synced + Run sync + Generate payroll. */
export function DashboardHeaderActions() {
  const canManage = useCanManage();
  const [syncLabel, setSyncLabel] = React.useState(CRM_SYNC_LABEL_FALLBACK);
  const [syncing, setSyncing] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const overview = await crmApi.dashboardOverview();
        if (cancelled) return;
        setSyncLabel(formatCrmSyncLabel(overview.data.syncedAt));
      } catch {
        /* keep fallback */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleRunSync() {
    setSyncing(true);
    try {
      const res = await crmApi.dashboardSync();
      setSyncLabel(formatCrmSyncLabel(res.data.syncedAt));
      toastSuccess(
        res.data.ok
          ? `Synced · ${formatCrmSyncLabel(res.data.syncedAt)}`
          : "Sync completed",
      );
    } catch (err) {
      toastApiError(err);
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1.5 sm:gap-3">
      <p className="hidden shrink-0 font-sans text-[12px] font-normal uppercase leading-none text-[#71717B] md:block md:text-[13px]">
        {syncLabel}
      </p>
      {canManage ? (
        <DashboardToolbarButton
          leftIcon={<SyncIcon className="shrink-0" />}
          className="!px-2.5 sm:!px-3"
          disabled={syncing}
          onClick={() => void handleRunSync()}
        >
          <span className="hidden sm:inline">
            {syncing ? "Syncing…" : "Run sync"}
          </span>
          <span className="sm:hidden">Sync</span>
        </DashboardToolbarButton>
      ) : null}
      <Link href="/hr/payroll-export" className="inline-flex max-w-full shrink-0">
        <DashboardToolbarButton
          variant="primary"
          className="!px-2.5 sm:!px-3"
        >
          <span className="hidden sm:inline">Generate payroll</span>
          <span className="sm:hidden">Payroll</span>
        </DashboardToolbarButton>
      </Link>
    </div>
  );
}

export function LinkExistingContactHeaderButton() {
  return (
    <DashboardToolbarButton
      className="!px-2.5 sm:!px-3"
      onClick={() => {
        window.dispatchEvent(new CustomEvent("crm:link-existing-contact"));
      }}
    >
      <span className="hidden sm:inline">Link to Existing Contact</span>
      <span className="sm:hidden">Link</span>
    </DashboardToolbarButton>
  );
}

/** Listing-page header CTAs keyed by exact path (no trailing slash). */
export const CRM_LIST_HEADER_ACTIONS: Record<string, () => ReactElement | null> = {
  "/dashboard": DashboardHeaderActions,
  "/crm/accounts": AddCustomerHeaderButton,
  "/crm/contacts": AddContactHeaderButton,
  "/crm/contacts/new": LinkExistingContactHeaderButton,
  "/crm/locations": AddLocationHeaderButton,
  "/crm/pricing-rules": AddPricingRuleHeaderButton,
  "/crm/requirements": AddRequirementHeaderButton,
  "/crm/form-rules": AddFormRuleHeaderButton,
  "/crm/route-rules": AddRouteRuleHeaderButton,
  "/crm/eod-reports": CreateWorkOrderHeaderButton,
  "/crm/sales-calendar": LogActivityHeaderButton,
  "/crm/quotes": CreateQuoteHeaderButton,
  "/crm/sales": LogActivityHeaderButton,
};
