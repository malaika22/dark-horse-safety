"use client";

import * as React from "react";
import { useAutoAnimate } from "@formkit/auto-animate/react";
import { cn } from "../lib/cn";
import { ChevronDownIcon } from "./icons";

function FilterCheckIcon({ className }: { className?: string }) {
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
        d="M4 7h16M7 12h10M10 17h4"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function SortIcon({ className }: { className?: string }) {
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
        d="M8 6v12M8 6l-2.5 2.5M8 6l2.5 2.5M16 18V6M16 18l-2.5-2.5M16 18l2.5-2.5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function DownloadIcon({ className }: { className?: string }) {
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
        d="M12 4v10M8 10l4 4 4-4M5 18h14"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CustomersIcon({ className }: { className?: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className={cn("h-3.5 w-3.5 shrink-0", className)}
    >
      <circle cx="9" cy="8" r="3" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M3.5 19c0-2.8 2.5-5 5.5-5s5.5 2.2 5.5 5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M16 8a3 3 0 11.2 5.9M20.5 19c0-2.2-1.6-4-3.8-4.6"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export type DashboardToolbarButtonVariant = "glass" | "primary" | "muted";

export interface DashboardToolbarButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: DashboardToolbarButtonVariant;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  showChevron?: boolean;
  /** Opt-in: while disabled, why — shown as text next to the button (tooltips never show on touch). */
  disabledReason?: string;
}

/** Shared toolbar / filter / export action button. */
export const DashboardToolbarButton = React.forwardRef<
  HTMLButtonElement,
  DashboardToolbarButtonProps
>(function DashboardToolbarButton(
  {
    variant = "glass",
    leftIcon,
    rightIcon,
    showChevron = false,
    disabledReason,
    className,
    children,
    ...props
  },
  ref,
) {
  const reason = props.disabled ? disabledReason : undefined;
  const button = (
    <button
      ref={ref}
      type="button"
      title={reason}
      className={cn(
        "btn-base inline-flex h-8 shrink-0 flex-row flex-nowrap items-center justify-center gap-1.5 overflow-visible whitespace-nowrap font-sans text-[13px] font-normal uppercase readable:normal-case leading-none disabled:cursor-not-allowed disabled:opacity-50",
        variant === "glass" && "btn-glass-surface text-white",
        variant === "muted" &&
          "border-[0.5px] border-[#27272A] bg-[#18181B] text-foreground-muted hover:bg-[#27272A] hover:text-foreground-muted",
        variant === "primary" && "btn-primary-surface",
        className,
      )}
      {...props}
    >
      {leftIcon ? (
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center overflow-visible [&_img]:h-3.5 [&_img]:w-3.5 [&_img]:max-w-none [&_img]:object-contain [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:max-w-none [&_svg]:shrink-0">
          {leftIcon}
        </span>
      ) : null}
      <span className="inline-flex items-center leading-none">{children}</span>
      {rightIcon ? (
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center overflow-visible [&_img]:h-3.5 [&_img]:w-3.5 [&_img]:max-w-none [&_img]:object-contain [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:max-w-none [&_svg]:shrink-0">
          {rightIcon}
        </span>
      ) : null}
      {showChevron ? (
        <ChevronDownIcon className="h-3 w-3 shrink-0" />
      ) : null}
    </button>
  );
  if (!reason) return button;
  return (
    <>
      {button}
      <span className="self-center font-sans text-[12px] uppercase readable:normal-case leading-4 text-[#71717B] readable:text-[#A1A1AA]">{reason}</span>
    </>
  );
});

export interface DashboardFilterChip {
  id: string;
  label: string;
}

export interface DashboardFilterChipsProps {
  chips: DashboardFilterChip[];
  onRemove?: (id: string) => void;
  onClearAll?: () => void;
  clearAllLabel?: string;
  className?: string;
}

/** Active filter chips row + Clear all. */
export function DashboardFilterChips({
  chips,
  onRemove,
  onClearAll,
  clearAllLabel = "Clear all",
  className,
}: DashboardFilterChipsProps) {
  const [listRef] = useAutoAnimate<HTMLDivElement>({ duration: 150 });
  if (!chips.length) return null;

  return (
    <div ref={listRef} className={cn("flex flex-wrap items-center gap-2", className)}>
      {chips.map((chip) => (
        <button
          key={chip.id}
          type="button"
          onClick={() => onRemove?.(chip.id)}
          className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border-[0.5px] border-[#27272A] bg-[#27272A] px-2.5 font-sans text-[12px] font-normal uppercase readable:normal-case leading-none text-white transition-colors hover:bg-[#3D3D3D]"
        >
          {chip.label}
          <span aria-hidden className="text-[#71717B] readable:text-[#A1A1AA]">
            ×
          </span>
        </button>
      ))}
      {onClearAll ? (
        <button
          type="button"
          onClick={onClearAll}
          className="inline-flex h-7 items-center gap-1 px-1 font-sans text-[12px] font-normal uppercase readable:normal-case leading-none text-[#71717B] readable:text-[#A1A1AA] readable:hover:text-white transition-colors hover:text-white"
        >
          <span aria-hidden>×</span>
          {clearAllLabel}
        </button>
      ) : null}
    </div>
  );
}

export interface DashboardListToolbarProps {
  search: React.ReactNode;
  filters?: React.ReactNode;
  actions?: React.ReactNode;
  chips?: React.ReactNode;
  className?: string;
}

/**
 * Shared list-page toolbar layout:
 * [search] [filter…]   …actions
 * [chips]
 */
export function DashboardListToolbar({
  search,
  filters,
  actions,
  chips,
  className,
}: DashboardListToolbarProps) {
  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <div className="flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between lg:gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center lg:basis-[420px]">
          <div className="min-w-0 flex-1 sm:max-w-md">{search}</div>
          {filters ? (
            <div className="flex w-full flex-wrap items-center gap-2.5 sm:w-auto">
              {filters}
            </div>
          ) : null}
        </div>
        {actions ? (
          <div className="flex w-full flex-wrap items-center gap-2.5 sm:w-auto lg:justify-end">
            {actions}
          </div>
        ) : null}
      </div>
      {chips}
    </div>
  );
}

export const DashboardToolbarIcons = {
  Filter: FilterCheckIcon,
  Sort: SortIcon,
  Download: DownloadIcon,
  Customers: CustomersIcon,
  /** @deprecated Use Customers — same Figma asset */
  Document: CustomersIcon,
};
