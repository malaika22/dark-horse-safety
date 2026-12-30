"use client";

import type { ReactElement } from "react";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DashboardToolbarButton,
} from "@dark-horse-safety/ui";
import { AddUserIcon } from "../crm/crm-list-page-shell";
import { pushUrl, useUrlValue } from "@/lib/use-url-search";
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

/** The price list adds an item, or a customer's own price on that tab (everybody may: it waits for approval). */
export function PriceListHeaderButton() {
  const canManage = useCanManage();
  if (useUrlValue("tab") === "customer-prices") return <AddHeaderButton href="/crm/pricing-rules/new" label="Add customer price" shortLabel="Add" />;
  if (!canManage) return null;
  return (
    <DashboardToolbarButton
      variant="primary"
      leftIcon={<AddUserIcon className="shrink-0" />}
      className="!px-2.5 sm:!px-3"
      onClick={() => pushUrl({ item: "new" })}
    >
      Add an item
    </DashboardToolbarButton>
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
    <DashboardToolbarButton
      variant="primary"
      leftIcon={<AddUserIcon className="shrink-0" />}
      className="!px-2.5 sm:!px-3"
      onClick={() => pushUrl({ rule: "new" })}
    >
      Add a rule
    </DashboardToolbarButton>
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
  "/crm/accounts": AddCustomerHeaderButton,
  "/crm/contacts": AddContactHeaderButton,
  "/crm/contacts/new": LinkExistingContactHeaderButton,
  "/crm/locations": AddLocationHeaderButton,
  "/crm/price-list": PriceListHeaderButton,
  "/crm/requirements": AddRequirementHeaderButton,
  "/crm/form-rules": AddFormRuleHeaderButton,
  "/crm/route-rules": AddRouteRuleHeaderButton,
  "/crm/sales-calendar": LogActivityHeaderButton,
  "/crm/quotes": CreateQuoteHeaderButton,
  "/crm/sales": LogActivityHeaderButton,
};
