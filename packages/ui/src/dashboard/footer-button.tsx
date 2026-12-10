import * as React from "react";
import { cn } from "../lib/cn";
import { ArrowRightIcon } from "./icons";

export interface DashboardFooterButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  children: React.ReactNode;
}

export function DashboardFooterButton({
  children,
  className,
  ...props
}: DashboardFooterButtonProps) {
  return (
    <button
      type="button"
      className={cn(
        "flex w-full items-center justify-center gap-2 rounded-lg bg-[#18181B] px-3 py-3 font-sans text-[13px] font-normal uppercase leading-none text-[#E4E4E7] transition-colors hover:bg-[#333333] md:text-[14px]",
        className,
      )}
      {...props}
    >
      {children}
      <ArrowRightIcon className="shrink-0" />
    </button>
  );
}
