import * as React from "react";
import { cn } from "../lib/cn";
import { ChevronRightIcon } from "./icons";

export interface DashboardGoldLinkProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  children: React.ReactNode;
}

export function DashboardGoldLink({
  children,
  className,
  ...props
}: DashboardGoldLinkProps) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex items-center gap-1 font-sans text-[13px] font-normal uppercase leading-none text-[#71717B] transition-colors hover:text-[#E4E4E7] md:text-[13px]",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronRightIcon className="opacity-80" />
    </button>
  );
}

export interface DashboardMutedLinkProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  children: React.ReactNode;
}

export function DashboardMutedLink({
  children,
  className,
  ...props
}: DashboardMutedLinkProps) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex items-center gap-1 font-sans text-[13px] font-normal uppercase leading-none text-[#71717B] transition-colors hover:text-[#E4E4E7] md:text-[13px]",
        className,
      )}
      {...props}
    >
      {children}
      <span aria-hidden className="text-[13px]">↗</span>
    </button>
  );
}
