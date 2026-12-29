"use client";

import * as React from "react";
import { DashboardMenuPopover, DashboardToolbarButton, type DashboardMenuItem } from "@dark-horse-safety/ui";

/** The actions of a record that are not its main one. */
export function MoreMenu({ items }: { items: DashboardMenuItem[] }) {
  const [open, setOpen] = React.useState(false);
  const anchor = React.useRef<HTMLButtonElement>(null);
  return (
    <>
      <DashboardToolbarButton ref={anchor} showChevron aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        More
      </DashboardToolbarButton>
      <DashboardMenuPopover open={open} onClose={() => setOpen(false)} anchorRef={anchor} items={items} className="min-w-[200px]" />
    </>
  );
}
