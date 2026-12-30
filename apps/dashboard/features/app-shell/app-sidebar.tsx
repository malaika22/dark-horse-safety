"use client";

import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@dark-horse-safety/ui";
import { refreshReviewCount, useReviewCount } from "@/lib/review-count";
import {
  APP_NAV,
  collectNavHrefs,
  isNavGroup,
  type NavChild,
  type NavItem,
  type NavLink,
} from "./nav";
import { ChevronIcon, NavIcon } from "./icons";
import { SidebarUserMenu } from "./app-header";
import { useSession } from "./session-context";

const LISTED_ON = [
  ["/crm/eod-reports/", "/crm/accountability"],
  ["/crm/requirements/", "/crm/accounts"],
  ["/crm/route-rules/", "/crm/locations"],
  ["/safety/permits/", "/safety/filed-forms"],
  ["/safety/compliance-documents/", "/safety/filed-forms"],
  ["/settings/mobile-sync/", "/settings/integrations"],
] as const;

function isActivePath(path: string, href?: string) {
  if (!href) return false;
  // A single record belongs to the page its list is on.
  const pathname = LISTED_ON.find(([start]) => path.startsWith(start))?.[1] ?? path;
  if (href === "/dashboard") return pathname === "/dashboard";

  const matches = (h: string) =>
    pathname === h || pathname.startsWith(`${h}/`);

  if (!matches(href)) return false;

  // Across the whole nav, only the longest matching href is active —
  // so /crm does not stay active on /crm/accounts, etc.
  let best = href;
  for (const item of APP_NAV) {
    for (const h of collectNavHrefs(item)) {
      if (matches(h) && h.length > best.length) best = h;
    }
  }
  return best === href;
}

function groupHasActive(pathname: string, links: NavLink[]) {
  return links.some((child) => isActivePath(pathname, child.href));
}

function sectionOpen(pathname: string, item: NavItem) {
  if (item.href && isActivePath(pathname, item.href)) return true;
  for (const child of item.children ?? []) {
    if (isNavGroup(child)) {
      if (groupHasActive(pathname, child.children)) return true;
    } else if (isActivePath(pathname, child.href)) {
      return true;
    }
  }
  return false;
}

function SidebarBrand({ onClose }: { onClose?: () => void }) {
  return (
    <div className="flex h-[72px] shrink-0 items-center justify-between gap-2 border-b-[0.5px] border-[#27272A] px-[30px] py-5">
      <div className="flex min-w-0 items-center gap-2">
        <Image
          src="/brand/logo.png"
          alt="Dark Horse Display"
          width={20}
          height={20}
          className="h-5 w-5 shrink-0 rounded-full object-cover"
          priority
        />
        <p className="truncate text-[13px] font-normal uppercase leading-5 text-foreground">
          Dark Horse Display
        </p>
      </div>
      {onClose ? (
        <button
          type="button"
          aria-label="Close menu"
          onClick={onClose}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border-[0.5px] border-border text-foreground transition-colors hover:bg-white/[0.05] lg:hidden"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
            <path
              d="M6 6l12 12M18 6L6 18"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
            />
          </svg>
        </button>
      ) : null}
    </div>
  );
}

const REVIEW = "/operations/review";

/** What waits for the office. Nothing waiting: no badge. */
function ReviewCount() {
  const count = useReviewCount();
  if (!count) return null;
  return (
    <span className="ml-auto shrink-0 rounded-full bg-[#461901] px-2 text-[12px] leading-5 tabular-nums text-[#FFB900]">
      {count.toLocaleString("en-US")}
      <span className="sr-only"> waiting</span>
    </span>
  );
}

function LeafLink({
  child,
  active,
  onClose,
  className,
}: {
  child: NavLink;
  active: boolean;
  onClose?: () => void;
  className?: string;
}) {
  return (
    <Link
      href={child.href}
      onClick={onClose}
      className={cn(
        "flex min-w-0 items-center rounded-[8px] py-1.5 pl-[38px] pr-[10px] font-sans text-[13px] font-normal uppercase leading-5 transition-colors",
        active
          ? "bg-[#27272A] text-[#E4E4E7]"
          : "text-[#71717B] hover:text-[#E4E4E7]",
        className,
      )}
    >
      <span className="break-words">{child.label}</span>
      {child.href === REVIEW ? <ReviewCount /> : null}
    </Link>
  );
}

function NestedGroup({
  group,
  open,
  onToggle,
  pathname,
  onClose,
}: {
  group: { id: string; label: string; children: NavLink[] };
  open: boolean;
  onToggle: () => void;
  pathname: string;
  onClose?: () => void;
}) {
  const routeActive = groupHasActive(pathname, group.children);
  return (
    <li>
      <button
        type="button"
        onClick={onToggle}
        className={cn(
          "flex w-full items-center gap-2 rounded-[8px] py-1.5 pl-[38px] pr-[10px] text-left font-sans text-[13px] font-normal uppercase leading-5 transition-colors",
          open || routeActive
            ? "text-[#E4E4E7]"
            : "text-[#71717B] hover:text-[#E4E4E7]",
        )}
      >
        <span className="min-w-0 flex-1 break-words">
          {group.label}
        </span>
        <ChevronIcon open={open} className="shrink-0 opacity-70" />
      </button>
      {open ? (
        <ul className="mt-2 space-y-2">
          {group.children.map((leaf) => (
            <li key={leaf.id}>
              <LeafLink
                child={leaf}
                active={isActivePath(pathname, leaf.href)}
                onClose={onClose}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function renderChild(
  child: NavChild,
  pathname: string,
  openIds: Record<string, boolean>,
  toggle: (id: string) => void,
  onClose?: () => void,
) {
  if (isNavGroup(child)) {
    return (
      <NestedGroup
        key={child.id}
        group={child}
        open={openIds[child.id] ?? false}
        onToggle={() => toggle(child.id)}
        pathname={pathname}
        onClose={onClose}
      />
    );
  }
  return (
    <li key={child.id}>
      <LeafLink
        child={child}
        active={isActivePath(pathname, child.href)}
        onClose={onClose}
      />
    </li>
  );
}

function SidebarNav({ onClose }: { onClose?: () => void }) {
  const pathname = usePathname();
  const role = useSession().user?.role?.toUpperCase();
  const isAdmin = role === "ADMIN";
  const isManager = isAdmin || role === "SUPERVISOR";
  const routeOpenIds = React.useMemo(() => {
    const next: Record<string, boolean> = {};
    for (const item of APP_NAV) {
      if (item.children?.length) {
        next[item.id] = sectionOpen(pathname, item);
        for (const child of item.children) {
          if (isNavGroup(child)) {
            next[child.id] = groupHasActive(pathname, child.children);
          }
        }
      }
    }
    return next;
  }, [pathname]);

  const [toggleOverrides, setToggleOverrides] = React.useState<
    Record<string, boolean>
  >({});
  const [overridePath, setOverridePath] = React.useState(pathname);

  if (overridePath !== pathname) {
    setOverridePath(pathname);
    setToggleOverrides({});
  }

  const openIds = React.useMemo(
    () => ({ ...routeOpenIds, ...toggleOverrides }),
    [routeOpenIds, toggleOverrides],
  );

  const toggle = (id: string) => {
    setToggleOverrides((prev) => ({
      ...prev,
      [id]: !(prev[id] ?? routeOpenIds[id] ?? false),
    }));
  };

  return (
    <nav className="flex-1 overflow-y-auto overscroll-contain px-4 py-5 scrollbar-hidden">
      <ul className="flex flex-col gap-2">
        {APP_NAV.map((item) => {
          const hasChildren = Boolean(item.children?.length);
          const open = openIds[item.id] ?? false;
          const activeTop = !hasChildren && isActivePath(pathname, item.href);

          return (
            <li key={item.id}>
              {hasChildren ? (
                <button
                  type="button"
                  onClick={() => toggle(item.id)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-[8px] px-[10px] py-1.5 text-left font-sans text-[13px] font-normal uppercase leading-5 transition-colors",
                    open || sectionOpen(pathname, item)
                      ? "text-[#E4E4E7]"
                      : "text-[#71717B] hover:text-[#E4E4E7]",
                  )}
                >
                  <NavIcon name={item.icon} className="shrink-0 opacity-90" />
                  <span className="min-w-0 flex-1 break-words">
                    {item.label}
                  </span>
                  <ChevronIcon open={open} className="shrink-0 opacity-70" />
                </button>
              ) : (
                <Link
                  href={item.href ?? "/dashboard"}
                  onClick={onClose}
                  className={cn(
                    "flex items-center gap-2 rounded-[8px] px-[10px] py-1.5 font-sans text-[13px] font-normal uppercase leading-5 transition-colors",
                    activeTop
                      ? "bg-[#27272A] text-[#E4E4E7]"
                      : "text-[#71717B] hover:text-[#E4E4E7]",
                  )}
                >
                  <NavIcon name={item.icon} className="shrink-0 opacity-90" />
                  <span className="min-w-0 break-words">
                    {item.label}
                  </span>
                </Link>
              )}

              {hasChildren && open ? (
                <ul className="mt-2 space-y-2">
                  {item.children!.filter((child) => (isAdmin || !("adminOnly" in child && child.adminOnly)) && (isManager || !("managerOnly" in child && child.managerOnly))).map((child) =>
                    renderChild(child, pathname, openIds, toggle, onClose),
                  )}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function AppSidebar({
  mobileOpen,
  onClose,
}: {
  mobileOpen?: boolean;
  onClose?: () => void;
}) {
  const pathname = usePathname();
  React.useEffect(() => {
    void refreshReviewCount();
  }, [pathname]);

  return (
    <>
      {mobileOpen ? (
        <button
          type="button"
          aria-label="Close menu"
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
          onClick={onClose}
        />
      ) : null}

      {/* Mobile drawer — must stay fixed overlay (divider-edge-right uses position:relative) */}
      <aside
        data-app-sidebar
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-[280px] max-w-[85vw] flex-col border-r-[0.5px] border-[#27272A] bg-[#09090B] transition-transform duration-200 ease-out lg:hidden print:hidden",
          mobileOpen ? "translate-x-0" : "-translate-x-full pointer-events-none",
        )}
        inert={!mobileOpen}
      >
        <SidebarBrand onClose={onClose} />
        <SidebarNav onClose={onClose} />
        <div className="shrink-0 border-t-[0.5px] border-[#27272A] p-5">
          <SidebarUserMenu />
        </div>
      </aside>

      {/* Desktop sidebar — in layout flow only from lg+ */}
      <aside
        data-app-sidebar
        className="hidden h-full w-[256px] shrink-0 flex-col border-r-[0.5px] border-[#27272A] bg-[#09090B] lg:flex print:hidden"
      >
        <SidebarBrand />
        <SidebarNav />
        <div className="shrink-0 border-t-[0.5px] border-[#27272A] p-5">
          <SidebarUserMenu />
        </div>
      </aside>
    </>
  );
}
