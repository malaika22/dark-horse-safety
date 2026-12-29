"use client";

import * as React from "react";
import { catchError } from "next/error";
import { DashboardFilterTabs, DashboardPanel, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { useUrlSearch } from "@/lib/use-url-search";
import { EmptyLine } from "./record-parts";

export type RecordTab = {
  id: string;
  label: string;
  /** Shown after the label: "Forms (5)". */
  count?: number;
  /** False hides the tab: this record has nothing to show there. */
  show?: boolean;
  render: () => React.ReactNode;
};

/** Which tab is open, kept in the address (?tab=billing) so refresh, Back and shared links keep it. */
export function useRecordTab() {
  return useUrlSearch("tab");
}

/** The tabs of a record page. An unknown or hidden tab in the address opens the first one. */
export function RecordTabs({
  tabs,
  value,
  onChange,
  label,
}: {
  tabs: RecordTab[];
  value: string;
  onChange: (id: string) => void;
  /** For screen readers: what the tabs belong to. */
  label: string;
}) {
  const panelId = React.useId();
  const shown = tabs.filter((tab) => tab.show !== false);
  const active = shown.find((tab) => tab.id === value) ?? shown[0];
  const activeId = active?.id;
  // On a phone the open tab can start outside the scrolling tab bar.
  React.useEffect(() => {
    document.getElementById(`${panelId}-${activeId}`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [panelId, activeId]);
  if (!active) return null;
  return (
    <div className="space-y-4">
      <DashboardFilterTabs
        panelId={panelId}
        ariaLabel={label}
        value={active.id}
        // The first tab is the page's plain address.
        onChange={(id) => onChange(id === shown[0]?.id ? "" : id)}
        tabs={shown.map((tab) => ({ id: tab.id, label: tab.count ? `${tab.label} (${tab.count})` : tab.label }))}
      />
      <div role="tabpanel" id={panelId} aria-labelledby={`${panelId}-${active.id}`} tabIndex={0} className="space-y-4 outline-offset-4">
        <TabBoundary key={active.id} label={active.label}>
          <TabContent render={active.render} />
        </TabBoundary>
      </div>
    </div>
  );
}

/** Renders inside the boundary, so a tab that breaks leaves the header and the other tabs working. */
function TabContent({ render }: { render: () => React.ReactNode }) {
  return render();
}

const TabBoundary = catchError(function TabFailed({ label }: { label: string }, { reset }) {
  return (
    <DashboardPanel className="p-4" role="alert">
      <EmptyLine>{label} could not be shown. The other tabs still work.</EmptyLine>
      <DashboardToolbarButton className="mt-3" onClick={() => reset()}>
        Try again
      </DashboardToolbarButton>
    </DashboardPanel>
  );
});
