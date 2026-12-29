import * as React from "react";
import { cn } from "../lib/cn";
import { ArrowRightIcon, StatIcon, type StatIconName } from "./icons";

export interface DashboardStatMetric {
  value: string;
  meta?: string;
  metaTone?: "muted" | "success";
}

export interface DashboardStatCellProps {
  title: string;
  value?: string;
  meta?: string;
  metaTone?: "muted" | "success";
  metrics?: DashboardStatMetric[];
  action?: string;
  icon?: StatIconName;
  valueClassName?: string;
  onAction?: () => void;
  className?: string;
}

function MetricBlock({
  value,
  meta,
  metaTone = "muted",
  valueClassName,
}: {
  value: string;
  meta?: string;
  metaTone?: "muted" | "success";
  valueClassName?: string;
}) {
  const showValue = Boolean(value?.trim());
  return (
    <div className="min-w-0">
      {showValue ? (
        <p
          className={cn(
            "font-sans text-[20px] font-[450] uppercase readable:normal-case leading-7 tracking-[-0.01em]",
            valueClassName ?? "text-[#E4E4E7]",
          )}
        >
          {value}
        </p>
      ) : null}
      {meta ? (
        <p
          title={meta}
          className={cn(
            "font-sans text-[12px] font-normal uppercase readable:normal-case leading-4",
            showValue ? "mt-0 truncate" : "mt-1",
            metaTone === "success" ? "text-[#05DF72]" : "text-[#71717B] readable:text-[#A1A1AA]",
          )}
        >
          {meta}
        </p>
      ) : null}
    </div>
  );
}

/** Single tile inside a divider grid (no individual card border). */
export function DashboardStatCell({
  title,
  value,
  meta,
  metaTone,
  metrics,
  action,
  icon,
  valueClassName,
  onAction,
  className,
}: DashboardStatCellProps) {
  const items =
    metrics ??
    (value != null && value !== ""
      ? [{ value, meta, metaTone }]
      : []);

  return (
    <div
      className={cn(
        "flex min-w-0 flex-col",
        action ? "min-h-[168px]" : null,
        className,
      )}
    >
      <div
        className={cn(
          "flex min-w-0 flex-col px-4 py-3.5",
          action ? "flex-1" : null,
        )}
      >
        <div className="flex items-center justify-between gap-3">
          <p
            title={title}
            className="min-w-0 flex-1 truncate font-sans text-[13px] font-normal uppercase readable:normal-case leading-5 text-[#E4E4E7]"
          >
            {title}
          </p>
          {icon ? (
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[#27272A] text-[#71717B]">
              <StatIcon name={icon} className="h-4 w-4" />
            </span>
          ) : null}
        </div>

        <div
          className={cn(
            "mt-1.5 min-w-0",
            items.length > 1 && "grid grid-cols-2 gap-3",
          )}
        >
          {items.map((item) => (
            <MetricBlock
              key={`${item.value}-${item.meta ?? ""}`}
              value={item.value}
              meta={item.meta}
              metaTone={item.metaTone}
              valueClassName={valueClassName}
            />
          ))}
        </div>
      </div>

      {action ? (
        <>
          <div className="divider-line-inset shrink-0" aria-hidden />
          <button
            type="button"
            title={action}
            onClick={onAction}
            className="flex w-full min-w-0 items-center justify-between gap-3 px-4 py-3 font-sans text-[13px] font-normal uppercase readable:normal-case leading-none text-[#E4E4E7] transition-colors hover:bg-white/[0.03]"
          >
            <span className="truncate">{action}</span>
            <ArrowRightIcon className="shrink-0 text-[#E4E4E7]" />
          </button>
        </>
      ) : null}
    </div>
  );
}

/** @deprecated Use DashboardStatCell inside DashboardStatGrid */
export type DashboardStatCardProps = DashboardStatCellProps;

/** @deprecated Use DashboardStatCell inside DashboardStatGrid */
export function DashboardStatCard(props: DashboardStatCellProps) {
  return (
    <div className="overflow-hidden rounded-lg border-[0.5px] border-divider">
      <DashboardStatCell {...props} />
    </div>
  );
}

export interface DashboardStatGridProps {
  children: React.ReactNode;
  className?: string;
}

/**
 * KPI shell — one flat bordered surface. Put `DashboardStatRow`s inside
 * (e.g. 5-col top + 4-col wider bottom) with no gap between rows.
 */
export function DashboardStatGrid({ children, className }: DashboardStatGridProps) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-lg border-[0.5px] border-divider bg-panel",
        className,
      )}
    >
      {children}
    </div>
  );
}

export interface DashboardStatRowProps {
  children: React.ReactNode;
  /** Desktop columns — 5 top, 3 mid, 1 solo last card, etc. */
  columns?: 1 | 2 | 3 | 4 | 5;
  className?: string;
}

/**
 * One KPI band inside `DashboardStatGrid`.
 */
export function DashboardStatRow({
  children,
  columns = 5,
  className,
}: DashboardStatRowProps) {
  return (
    <div
      className={cn(
        "dashboard-stat-row grid grid-cols-1 sm:grid-cols-2",
        columns === 1 && "sm:grid-cols-1 xl:grid-cols-1",
        columns === 2 && "xl:grid-cols-2",
        columns === 3 && "xl:grid-cols-3",
        columns === 4 && "xl:grid-cols-4",
        columns === 5 && "xl:grid-cols-5",
        className,
      )}
    >
      {children}
    </div>
  );
}
