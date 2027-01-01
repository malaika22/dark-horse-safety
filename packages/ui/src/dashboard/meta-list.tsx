import * as React from "react";
import { cn } from "../lib/cn";

export interface DashboardMetaRowProps {
  title: string;
  subtitle?: string;
  trailing?: React.ReactNode;
  className?: string;
}

/** Flexible list row — title/subtitle left, badge or value right. */
export function DashboardMetaRow({
  title,
  subtitle,
  trailing,
  className,
}: DashboardMetaRowProps) {
  return (
    <li
      className={cn(
        "divider-row flex items-start justify-between gap-3 py-3",
        className,
      )}
    >
      <div className="min-w-0 flex-1">
        <p className="font-sans text-[13px] font-normal uppercase leading-snug text-[#E4E4E7]">
          {title}
        </p>
        {subtitle ? (
          <p className="mt-1 font-sans text-[12px] font-normal uppercase leading-snug text-[#A1A1AA]">
            {subtitle}
          </p>
        ) : null}
      </div>
      {trailing ? <div className="shrink-0 self-center">{trailing}</div> : null}
    </li>
  );
}

export interface DashboardMetaListProps {
  children: React.ReactNode;
  className?: string;
}

export function DashboardMetaList({ children, className }: DashboardMetaListProps) {
  return <ul className={cn("min-w-0", className)}>{children}</ul>;
}

export interface DashboardPageHeaderProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  leading?: React.ReactNode;
  className?: string;
}

/** List / detail page title row with optional actions. */
export function DashboardPageHeader({
  title,
  subtitle,
  actions,
  leading,
  className,
}: DashboardPageHeaderProps) {
  return (
    <div
      className={cn(
        "flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between",
        className,
      )}
    >
      <div className="min-w-0">
        {leading}
        <h2 className="font-sans text-[18px] font-normal uppercase leading-none text-foreground md:text-[24px]">
          {title}
        </h2>
        {subtitle ? (
          <p className="mt-2 font-sans text-[12px] font-normal uppercase leading-none text-[#A1A1AA] md:text-[13px]">
            {subtitle}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}
