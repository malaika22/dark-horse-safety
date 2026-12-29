"use client";

import * as React from "react";
import { cn } from "../lib/cn";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  Popover,
  PopoverAnchor,
  PopoverContent,
  SheetContent,
} from "../primitives";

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

/** Dark floating menu — export / row actions / page size. Radix Popover anchored to the caller's trigger. */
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
  return (
    <Popover open={open} onOpenChange={(next) => !next && onClose()}>
      <PopoverAnchor virtualRef={anchorRef} />
      <PopoverContent
        role="menu"
        side={placement === "top" ? "top" : "bottom"}
        align={align === "right" ? "end" : "start"}
        // The trigger toggles the menu itself; don't let its click count as "outside".
        onInteractOutside={(event) => {
          if (anchorRef.current?.contains(event.target as Node)) event.preventDefault();
        }}
        // Radix skips links when picking what to focus; menus should start on their first item.
        onOpenAutoFocus={(event) => {
          const first = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>('[role="menuitem"]');
          if (!first) return;
          event.preventDefault();
          first.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (document.activeElement === document.body) anchorRef.current?.focus();
        }}
        onKeyDown={moveMenuFocus}
        // Portaled React events still bubble to the caller (e.g. a clickable table row).
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        className={cn("px-4 py-3", className)}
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
                  onClick={() => {
                    // Park focus on the trigger so a dialog this item opens can hand focus back to it.
                    anchorRef.current?.focus();
                    item.onSelect?.();
                    onClose();
                  }}
                  className={cn(
                    "-mx-2 w-[calc(100%+1rem)] rounded-md px-2 py-1 text-left font-sans text-[13px] font-normal uppercase readable:normal-case leading-none transition-colors hover:bg-white/5 focus-visible:bg-white/5",
                    item.destructive ? "text-[#FF4D4D]" : "text-[#E4E4E7]",
                  )}
                >
                  {item.label}
                  {item.hint ? (
                    <span className="mt-1 block font-sans text-[12px] normal-case leading-snug tracking-normal text-[#71717B] readable:text-[#A1A1AA]">
                      {item.hint}
                    </span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Arrow keys move between menu items, like a native menu. */
function moveMenuFocus(event: React.KeyboardEvent<HTMLElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)'),
  );
  if (!items.length) return;
  event.preventDefault();
  const current = items.indexOf(document.activeElement as HTMLElement);
  const step = event.key === "ArrowDown" ? 1 : -1;
  items[(current + step + items.length) % items.length]?.focus();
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
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        className={cn("p-5 scrollbar-hidden sm:p-6", widthClassName, className)}
      >
        <div className="mb-5 flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            {titleLeading}
            <DialogTitle className="font-sans text-[16px] font-[590] uppercase readable:normal-case leading-none text-[#E4E4E7] md:text-[18px]">
              {title}
            </DialogTitle>
          </div>
          <DashboardCloseButton />
        </div>
        {children}
        {footer ? <div className="mt-6 flex flex-wrap items-center justify-end gap-3">{footer}</div> : null}
      </DialogContent>
    </Dialog>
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
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent className={cn(widthClassName, className)}>
        <div className="flex shrink-0 items-center justify-between gap-3 border-b-[0.5px] border-[#27272A] px-5 py-4">
          <DialogTitle className="font-sans text-[16px] font-[590] uppercase readable:normal-case leading-none text-[#E4E4E7]">
            {title}
          </DialogTitle>
          <DashboardCloseButton />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 scrollbar-hidden">
          {children}
        </div>
        {footer ? (
          <div className="shrink-0 border-t-[0.5px] border-[#27272A] px-5 py-4">
            {footer}
          </div>
        ) : null}
      </SheetContent>
    </Dialog>
  );
}

export function DashboardCloseButton({ className }: { className?: string }) {
  return (
    <DialogClose
      aria-label="Close"
      className={cn(
        "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#71717B] readable:text-[#A1A1AA] readable:hover:text-[#E4E4E7] transition-colors hover:bg-white/5 hover:text-[#E4E4E7]",
        className,
      )}
    >
      <CloseIcon />
    </DialogClose>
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

/**
 * Styled replacement for window.confirm():
 *   const [confirm, confirmDialog] = useConfirm();
 *   if (!(await confirm("Delete it?", { confirmLabel: "Delete", destructive: true }))) return;
 *   ...render {confirmDialog} somewhere in the component.
 */
export function useConfirm() {
  const [request, setRequest] = React.useState<{
    message: string;
    confirmLabel: string;
    destructive: boolean;
    resolve: (ok: boolean) => void;
  } | null>(null);

  const confirm = React.useCallback(
    (message: string, options: { confirmLabel?: string; destructive?: boolean } = {}) =>
      new Promise<boolean>((resolve) =>
        setRequest({
          message,
          confirmLabel: options.confirmLabel ?? "Confirm",
          destructive: options.destructive ?? false,
          resolve,
        }),
      ),
    [],
  );

  const settle = (ok: boolean) => {
    request?.resolve(ok);
    setRequest(null);
  };

  const dialog = (
    <DashboardModal
      open={request !== null}
      onClose={() => settle(false)}
      title="Are you sure?"
      footer={
        <>
          <button
            type="button"
            onClick={() => settle(false)}
            className="h-8 rounded-lg px-3 font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA] readable:hover:text-[#E4E4E7] transition-colors hover:text-[#E4E4E7]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => settle(true)}
            className={cn(
              "h-8 rounded-lg px-3 font-sans text-[12px] font-[510] uppercase readable:normal-case transition-colors",
              request?.destructive
                ? "bg-[#FF4D4D] text-white hover:bg-[#FF4D4D]/90"
                : "bg-white text-[#09090B] hover:bg-white/90",
            )}
          >
            {request?.confirmLabel}
          </button>
        </>
      }
    >
      <p className="font-sans text-[13px] normal-case leading-relaxed tracking-normal text-[#C5C5C7]">
        {request?.message}
      </p>
    </DashboardModal>
  );

  return [confirm, dialog] as const;
}
