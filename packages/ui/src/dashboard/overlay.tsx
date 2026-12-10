"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { cn } from "../lib/cn";

function useEscape(onEscape?: () => void, enabled = true) {
  React.useEffect(() => {
    if (!enabled || !onEscape) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onEscape?.();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [enabled, onEscape]);
}

function useClickOutside(
  refs: React.RefObject<HTMLElement | null>[],
  onOutside?: () => void,
  enabled = true,
) {
  const refsRef = React.useRef(refs);
  refsRef.current = refs;

  React.useEffect(() => {
    if (!enabled || !onOutside) return;
    function onPointerDown(event: MouseEvent) {
      if (event.defaultPrevented) return;
      const target = event.target as Node;
      const inside = refsRef.current.some(
        (ref) => ref.current?.contains(target),
      );
      if (!inside) onOutside?.();
    }
    // Use bubble-phase click so menu item pointer handlers run first.
    document.addEventListener("click", onPointerDown);
    return () => document.removeEventListener("click", onPointerDown);
  }, [enabled, onOutside]);
}

/** Nested-safe lock for body + app shell scroll roots under open overlays. */
let scrollLockCount = 0;
const scrollLockPrev = new Map<HTMLElement, string>();

function acquireScrollLock() {
  scrollLockCount += 1;
  if (scrollLockCount !== 1) return;

  const roots = [
    document.documentElement,
    document.body,
    ...Array.from(
      document.querySelectorAll<HTMLElement>("[data-scroll-lock-root]"),
    ),
  ];

  for (const el of roots) {
    if (scrollLockPrev.has(el)) continue;
    scrollLockPrev.set(el, el.style.overflow);
    el.style.overflow = "hidden";
  }
}

function releaseScrollLock() {
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount !== 0) return;
  for (const [el, previous] of scrollLockPrev) {
    el.style.overflow = previous;
  }
  scrollLockPrev.clear();
}

/**
 * Locks page scroll while `locked` is true (html/body + `[data-scroll-lock-root]`).
 * Safe with stacked modals via a shared lock counter.
 */
export function useScrollLock(locked: boolean) {
  React.useEffect(() => {
    if (!locked) return;
    acquireScrollLock();
    return () => releaseScrollLock();
  }, [locked]);
}

export interface DashboardMenuItem {
  id: string;
  label: string;
  hint?: string;
  destructive?: boolean;
  onSelect?: () => void;
}

export interface DashboardMenuPopoverProps {
  open: boolean;
  onClose: () => void;
  anchorRef: React.RefObject<HTMLElement | null>;
  items: DashboardMenuItem[];
  align?: "left" | "right";
  /** Where the menu opens relative to the trigger. Defaults to `auto` (flips up near viewport bottom). */
  placement?: "bottom" | "top" | "auto";
  className?: string;
  children?: React.ReactNode;
}

/** Dark floating menu — export / row actions / page size. */
export function DashboardMenuPopover({
  open,
  onClose,
  anchorRef,
  items,
  align = "right",
  placement = "auto",
  className,
  children,
}: DashboardMenuPopoverProps) {
  const panelRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState<{
    top: number;
    left: number;
    maxHeight: number;
  } | null>(null);

  const updatePosition = React.useCallback(() => {
    const anchor = anchorRef.current;
    const panel = panelRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const width = panel?.offsetWidth ?? 200;
    const measuredHeight = panel?.offsetHeight ?? 0;
    const gap = 8;
    const edge = 8;
    const left =
      align === "right"
        ? Math.max(edge, Math.min(rect.right - width, window.innerWidth - width - edge))
        : Math.min(window.innerWidth - width - edge, Math.max(edge, rect.left));

    const spaceBelow = window.innerHeight - rect.bottom - gap - edge;
    const spaceAbove = rect.top - gap - edge;
    const preferredHeight = Math.max(measuredHeight, 48);

    let openUp = placement === "top";
    if (placement === "auto") {
      openUp =
        spaceBelow < preferredHeight && spaceAbove > spaceBelow;
    }

    const available = Math.max(120, openUp ? spaceAbove : spaceBelow);
    const maxHeight = available;
    const heightForPlacement = measuredHeight
      ? Math.min(measuredHeight, maxHeight)
      : Math.min(preferredHeight, maxHeight);

    let top = openUp
      ? rect.top - gap - heightForPlacement
      : rect.bottom + gap;
    top = Math.max(edge, Math.min(top, window.innerHeight - edge - 40));

    setCoords({ top, left, maxHeight });
  }, [align, anchorRef, placement]);

  React.useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    updatePosition();
    // Re-measure after paint so panel height is accurate for upward placement.
    const frame = window.requestAnimationFrame(updatePosition);
    const frame2 = window.requestAnimationFrame(() => {
      updatePosition();
    });
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(frame2);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, updatePosition]);

  useEscape(onClose, open);
  useClickOutside([anchorRef, panelRef], onClose, open);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={panelRef}
      role="menu"
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      className={cn(
        "fixed z-[80] min-w-[140px] overflow-y-auto overscroll-contain rounded-lg border-[0.5px] border-[#27272A] bg-[#09090B] px-4 py-3 shadow-xl [scrollbar-width:thin]",
        className,
      )}
      style={
        coords
          ? {
              top: coords.top,
              left: coords.left,
              maxHeight: coords.maxHeight,
            }
          : { visibility: "hidden" as const, top: 0, left: 0 }
      }
    >
      {children ?? (
        <ul className="flex flex-col gap-3">
          {items.map((item, index) => (
            <li
              key={item.id}
              className={cn(
                item.destructive && index > 0 && "mt-1 border-t-[0.5px] border-[#27272A] pt-3",
              )}
            >
              <button
                type="button"
                role="menuitem"
                onPointerDown={(event) => {
                  // Select on pointerdown so navigation isn't lost to outside-close races.
                  event.preventDefault();
                  event.stopPropagation();
                  item.onSelect?.();
                  onClose();
                }}
                className={cn(
                  "w-full text-left font-sans text-[13px] font-normal uppercase leading-none transition-opacity hover:opacity-80",
                  item.destructive ? "text-[#FF4D4D]" : "text-[#E4E4E7]",
                )}
              >
                {item.label}
                {item.hint ? (
                  <span className="mt-1 block font-sans text-[12px] normal-case leading-snug tracking-normal text-[#71717B]">
                    {item.hint}
                  </span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>,
    document.body,
  );
}

export interface DashboardModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Optional icon/node rendered before the title (e.g. success/error status). */
  titleLeading?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
  widthClassName?: string;
}

/** Centered dark modal — save view / confirm dialogs. */
export function DashboardModal({
  open,
  onClose,
  title,
  titleLeading,
  children,
  footer,
  className,
  widthClassName = "max-w-md",
}: DashboardModalProps) {
  useEscape(onClose, open);
  useScrollLock(open);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-center justify-center overflow-hidden p-4">
      <button
        type="button"
        aria-label="Close dialog backdrop"
        className="absolute inset-0 bg-black/60"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn(
          "relative z-[1] max-h-[min(92vh,900px)] w-full overflow-y-auto overscroll-contain rounded-lg border-[0.5px] border-[#27272A] bg-[#09090B] p-5 shadow-2xl scrollbar-hidden sm:p-6",
          widthClassName,
          className,
        )}
      >
        <div className="mb-5 flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            {titleLeading}
            <h2 className="font-sans text-[16px] font-[590] uppercase leading-none text-[#E4E4E7] md:text-[18px]">
              {title}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#71717B] transition-colors hover:bg-white/5 hover:text-[#E4E4E7]"
          >
            <CloseIcon />
          </button>
        </div>
        {children}
        {footer ? <div className="mt-6 flex flex-wrap items-center justify-end gap-3">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

export interface DashboardDrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
  widthClassName?: string;
}

/** Right-side filters drawer. */
export function DashboardDrawer({
  open,
  onClose,
  title,
  children,
  footer,
  className,
  widthClassName = "max-w-md",
}: DashboardDrawerProps) {
  useEscape(onClose, open);
  useScrollLock(open);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[90] overflow-hidden">
      <button
        type="button"
        aria-label="Close drawer backdrop"
        className="absolute inset-0 bg-black/60"
        onClick={onClose}
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn(
          "absolute inset-y-0 right-0 flex w-full flex-col border-l-[0.5px] border-[#27272A] bg-[#0D0D0D] shadow-2xl",
          widthClassName,
          className,
        )}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b-[0.5px] border-[#27272A] px-5 py-4">
          <h2 className="font-sans text-[16px] font-[590] uppercase leading-none text-[#E4E4E7]">
            {title}
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#71717B] transition-colors hover:bg-white/5 hover:text-[#E4E4E7]"
          >
            <CloseIcon />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 scrollbar-hidden">
          {children}
        </div>
        {footer ? (
          <div className="shrink-0 border-t-[0.5px] border-[#27272A] px-5 py-4">
            {footer}
          </div>
        ) : null}
      </aside>
    </div>,
    document.body,
  );
}

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M6 6l12 12M18 6L6 18"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}
