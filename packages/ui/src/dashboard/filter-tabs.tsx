"use client";

import * as React from "react";
import { cn } from "../lib/cn";

export interface DashboardFilterTab {
  id: string;
  label: string;
  /** Shown after the label: "Forms (5)". Nothing there (0) is quieter, but can still be opened. */
  count?: number;
}

export interface DashboardFilterTabsProps {
  tabs: DashboardFilterTab[];
  value?: string;
  defaultValue?: string;
  onChange?: (id: string) => void;
  /** Set when the tabs switch the panel with this id: they become an ARIA tab list, moved with the arrow keys. */
  panelId?: string;
  ariaLabel?: string;
  className?: string;
}

export function DashboardFilterTabs({
  tabs,
  value,
  defaultValue,
  onChange,
  panelId,
  ariaLabel,
  className,
}: DashboardFilterTabsProps) {
  const [internal, setInternal] = React.useState(defaultValue ?? tabs[0]?.id ?? "");
  const active = value ?? internal;

  const select = (id: string) => {
    setInternal(id);
    onChange?.(id);
  };

  const moveTab = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const index = tabs.findIndex((tab) => tab.id === active);
    const to = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (!panelId || to === undefined) return;
    event.preventDefault();
    const next = (to + tabs.length) % tabs.length;
    select(tabs[next]!.id);
    event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };

  return (
    <div
      {...(panelId ? { role: "tablist", onKeyDown: moveTab } : {})}
      aria-label={ariaLabel}
      className={cn(
        "flex w-full max-w-full flex-nowrap items-center gap-[3.5px] overflow-x-auto rounded-[8px] bg-[#18181B] p-1 scrollbar-hidden",
        className,
      )}
    >
      {tabs.map((tab) => {
        const isActive = active === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => select(tab.id)}
            {...(panelId
              ? { role: "tab", id: `${panelId}-${tab.id}`, "aria-selected": isActive, "aria-controls": panelId, tabIndex: isActive ? 0 : -1 }
              : {})}
            className={cn(
              "inline-flex h-[24.5px] shrink-0 items-center justify-center px-[8.75px] py-[7px] font-sans text-[12px] font-normal uppercase readable:normal-case leading-none transition-colors md:text-[12px]",
              isActive
                ? "rounded-[5.25px] border-[0.88px] border-white bg-white text-[#09090B]"
                : "rounded-[5.25px] border-[0.88px] border-transparent text-[#71717B] readable:text-[#A1A1AA] readable:hover:text-[#E4E4E7] hover:text-[#E4E4E7]",
              !isActive && tab.count !== undefined && (tab.count ? "text-[#D4D4D8] readable:text-[#D4D4D8]" : "text-[#8A8A93] readable:text-[#8A8A93]"),
            )}
          >
            {tab.label}
            {tab.count === undefined ? null : <span className="ml-1 tabular-nums">({tab.count.toLocaleString("en-US")})</span>}
          </button>
        );
      })}
    </div>
  );
}
