"use client";

import * as React from "react";
import type { ReactNode } from "react";
import { Fragment } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { listBackHref } from "@/lib/use-url-search";
import {
  cn,
  DashboardMenuPopover,
  DashboardModal,
  DashboardToolbarButton,
} from "@dark-horse-safety/ui";
import { crmApi } from "@/lib/crm-api";
import { stepsBack } from "@/lib/leave-guard";
import { toastApiError, toastInfo } from "@/lib/toast";
import { useAutoRefresh } from "@/lib/use-auto-refresh";
import { LinesSkeleton } from "@/features/loading/skeletons";
import {
  sessionDisplayName,
  useSession,
} from "./session-context";

function BellIcon({ className }: { className?: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className={className}
    >
      <path
        d="M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M13.73 21a2 2 0 0 1-3.46 0"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ChevronDownIcon({ className }: { className?: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className={className}
    >
      <path
        d="M6 9l6 6 6-6"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

function ChevronRightIcon({ className }: { className?: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className={className}
    >
      <path
        d="M9 6l6 6-6 6"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function UnfoldMoreIcon({ className }: { className?: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className={className}
    >
      <path
        d="M8 9l4-4 4 4M8 15l4 4 4-4"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Pages under app/(app) (3+ segments) that have deeper pages below them; "[x]" is any segment. A HEAD probe can't
 * tell: the [...missing] catch-all answers 200 for every path.
 * shortcut: hand-kept list; a new deep route whose parent is a page must be added here, else Back goes to the list.
 */
const PARENT_PAGES = [
  "crm/accounts/[id]",
  "crm/contacts/[id]",
  "crm/locations/[id]",
  "crm/quotes/[id]",
  "crm/sales/[id]",
  "fleet/assets/[code]",
  "fleet/inspections/[id]",
  "fleet/trucks/locations",
  "fleet/trucks/locations/[id]",
  "hr/employees/[id]",
  "safety/forms/[id]",
  "safety/incidents/[id]",
  "safety/policies/[id]",
  "settings/access-control/users",
].map((p) => p.split("/"));

const isParentPage = (segments: string[]) =>
  PARENT_PAGES.some(
    (p) => p.length === segments.length && p.every((s, i) => s.startsWith("[") || s === segments[i]),
  );

/** Figma Header / Breadcrumb — 13px, zinc/500 trail, zinc/200 current page. */
/** Back arrow on detail, add and edit pages (3+ path segments): the previous in-app screen, else the parent page. */
function HeaderBackButton() {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const first = React.useRef(pathname);
  const navigated = React.useRef(false);
  React.useEffect(() => {
    if (pathname !== first.current) navigated.current = true;
  }, [pathname]);
  const segments = pathname.split("/").filter(Boolean);
  // A filed form (/forms/<id>), its review and a compliance document are detail pages too; their list is Safety Forms.
  const form = segments[0] === "forms" || (segments[0] === "safety" && ["permits", "compliance-documents"].includes(segments[1] ?? ""));
  if (segments.length < 3 && !form) return null;
  // Up to the nearest ancestor that is a page (/operations/billing/invoices/<id> has no /operations/billing/invoices),
  // else the module list as the user left it.
  const goUp = () => {
    if (form) return router.push(listBackHref("/safety/filed-forms"));
    for (let n = segments.length - 1; n > 2; n -= 1) {
      if (isParentPage(segments.slice(0, n))) return router.push("/" + segments.slice(0, n).join("/"));
    }
    router.push(listBackHref("/" + segments.slice(0, 2).join("/")));
  };
  return (
    <button
      type="button"
      aria-label="Back"
      title="Back"
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border-[0.5px] border-[#27272A] bg-[#18181B] text-[#E4E4E7] transition-colors hover:bg-[#27272A]"
      onClick={() => void stepsBack().then((steps) => steps && (navigated.current ? window.history.go(-steps) : goUp()))}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
        <path d="M15 18l-6-6 6-6" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

function BreadcrumbTrail({ breadcrumb }: { breadcrumb: string }) {
  const parts = breadcrumb
    .split(/\s*(?:>|\/)\s*/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) return null;

  return (
    <nav
      aria-label="Breadcrumb"
      className="flex min-w-0 items-center gap-2 font-sans text-[13px] font-normal uppercase leading-5"
    >
      {parts.map((part, i) => (
        <Fragment key={`${part}-${i}`}>
          {i > 0 ? (
            <ChevronRightIcon className="shrink-0 text-[#A1A1AA]" />
          ) : null}
          <span
            className={cn(
              "truncate",
              i === parts.length - 1 ? "text-[#E4E4E7]" : "text-[#A1A1AA]",
            )}
          >
            {part}
          </span>
        </Fragment>
      ))}
    </nav>
  );
}

type NotificationItem = { id: string; title: string; href: string };

const BELL_REFRESH_MS = 30_000;
/** These can't wait until somebody opens the bell. */
const URGENT = ["help-calls", "jobs-declined"];
const howMany = (items: NotificationItem[], id: string) => Number.parseInt(items.find((item) => item.id === id)?.title ?? "", 10) || 0;

function HeaderNotifications() {
  const [open, setOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [items, setItems] = React.useState<NotificationItem[]>([]);
  const [count, setCount] = React.useState(0);

  useAutoRefresh(async () => {
    const { data } = await crmApi.dashboardNotifications();
    const now = data.items ?? [];
    for (const item of now) if (URGENT.includes(item.id) && howMany(now, item.id) > howMany(items, item.id)) toastInfo(item.title, { autoClose: 10_000 });
    setItems(now);
    setCount(data.count ?? 0);
  }, BELL_REFRESH_MS);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await crmApi.dashboardNotifications();
        if (cancelled) return;
        setItems(res.data.items ?? []);
        setCount(res.data.count ?? 0);
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function openNotifications() {
    setOpen(true);
    setLoading(true);
    try {
      const res = await crmApi.dashboardNotifications();
      setItems(res.data.items ?? []);
      setCount(res.data.count ?? 0);
    } catch (err) {
      toastApiError(err);
      setItems([]);
      setCount(0);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <button
        type="button"
        aria-label="Notifications"
        onClick={() => void openNotifications()}
        className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border-[0.5px] border-[#27272A] bg-[#18181B] text-[#E4E4E7] transition-colors hover:bg-[#27272A]"
      >
        <BellIcon />
        {count > 0 ? (
          <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-[#FFBBCA]" />
        ) : null}
      </button>

      <DashboardModal
        open={open}
        onClose={() => setOpen(false)}
        title="Notifications"
        widthClassName="max-w-lg"
        footer={
          <DashboardToolbarButton onClick={() => setOpen(false)}>
            Close
          </DashboardToolbarButton>
        }
      >
        {loading ? (
          <LinesSkeleton what="notifications" />
        ) : items.length === 0 ? (
          <p className="font-sans text-[13px] uppercase text-[#A1A1AA]">
            No notifications
          </p>
        ) : (
          <ul className="max-h-[360px] space-y-2 overflow-y-auto">
            {items.map((item) => (
              <li key={item.id}>
                <Link
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className="block rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2.5 font-sans text-[13px] uppercase text-[#E4E4E7] transition-colors hover:bg-[#27272A]"
                >
                  {item.title}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </DashboardModal>
    </>
  );
}

/** Figma Navigation / Bottom Nav / User Profile. */
export function SidebarUserMenu() {
  const { user, logout } = useSession();
  const name = sessionDisplayName(user);
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);

  return (
    <div className="relative w-full">
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 rounded-[8px] px-[10px] py-[6px] text-left transition-colors hover:bg-[#27272A]"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[0.5px] border-[#27272A] bg-[#18181B] font-sans text-[8px] font-normal uppercase leading-none text-[#E4E4E7]">
            {initials(name)}
          </span>
          <span className="min-w-0 truncate font-sans text-[13px] font-normal uppercase leading-5 text-[#E4E4E7]">
            {name}
          </span>
        </span>
        <UnfoldMoreIcon className="shrink-0 text-[#A1A1AA]" />
      </button>

      <DashboardMenuPopover
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={triggerRef}
        placement="top"
        items={[]}
        className="w-[var(--radix-popover-trigger-width)] rounded-[8px] bg-[#18181B] px-0 py-1 shadow-lg"
      >
        <Link
          href="/settings"
          role="menuitem"
          onClick={() => setOpen(false)}
          className="flex w-full px-[10px] py-1.5 text-left font-sans text-[13px] font-normal uppercase leading-5 text-[#E4E4E7] transition-colors hover:bg-[#27272A] focus-visible:bg-[#27272A]"
        >
          Settings
        </Link>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setOpen(false);
            logout();
          }}
          className="flex w-full px-[10px] py-1.5 text-left font-sans text-[13px] font-normal uppercase leading-5 text-[#E4E4E7] transition-colors hover:bg-[#27272A] focus-visible:bg-[#27272A]"
        >
          Sign out
        </button>
      </DashboardMenuPopover>
    </div>
  );
}

/**
 * Sticky chrome only — breadcrumb · bell · profile.
 * Page title + actions render in the body via AppPageToolbar.
 */
export function AppHeader({
  breadcrumb,
  menuOpen: mobileMenuOpen = false,
  onMenuClick,
  actions,
  className,
}: {
  breadcrumb: string;
  /** Rendered in the top bar (Figma Dashboard). Children may use order-* to sit around the bell (order-1). */
  actions?: ReactNode;
  menuOpen?: boolean;
  onMenuClick?: () => void;
  className?: string;
}) {
  return (
    <header
      data-app-header
      className={cn(
        "sticky top-0 z-30 shrink-0 bg-[#09090B] print:hidden",
        className,
      )}
    >
      <div className="flex h-[72px] items-center gap-2 border-b-[0.5px] border-[#27272A] p-5 sm:gap-4">
        <button
          type="button"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border-[0.5px] border-[#27272A] bg-[#18181B] text-[#E4E4E7] transition-colors hover:bg-[#27272A] lg:hidden"
          aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
          aria-expanded={mobileMenuOpen}
          onClick={onMenuClick}
        >
          <span className="sr-only">Menu</span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
            <path
              d="M4 7h16M4 12h16M4 17h16"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
            />
          </svg>
        </button>

        <HeaderBackButton />
        <div className="min-w-0 flex-1">
          {breadcrumb ? <BreadcrumbTrail breadcrumb={breadcrumb} /> : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {actions}
          <div className="order-1">
            <HeaderNotifications />
          </div>
        </div>
      </div>
    </header>
  );
}

/**
 * Body-level title + actions row — same shell background as page content.
 */
export function AppPageToolbar({
  pageTitle,
  actions,
}: {
  pageTitle: string | null;
  actions?: ReactNode;
}) {
  if (!pageTitle && !actions) return null;

  return (
    <div
      data-app-page-toolbar
      className="flex w-full flex-col gap-3 bg-shell px-3 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-4 sm:px-6 sm:py-3.5 print:hidden"
    >
      {pageTitle ? (
        <h1 className="min-w-0 flex-1 font-sans text-[20px] font-[450] uppercase leading-7 tracking-[-0.01em] text-[#E4E4E7]">
          {pageTitle}
        </h1>
      ) : null}
      {actions ? (
        <div
          className={cn(
            "flex min-w-0 flex-wrap items-center gap-2 overflow-visible",
            pageTitle
              ? "justify-start sm:justify-end"
              : "ml-auto w-full justify-end sm:w-auto",
          )}
        >
          {actions}
        </div>
      ) : null}
    </div>
  );
}
