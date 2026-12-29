"use client";

import * as React from "react";
import { catchError } from "next/error";
import { DashboardFilterTabs } from "@dark-horse-safety/ui";
import { useUrlSearch } from "@/lib/use-url-search";
import { RecordEmpty, type RecordEmptyProps } from "./record-parts";

export type RecordTab = {
  id: string;
  label: string;
  /** How many rows the tab holds, shown after the label, "Forms (5)", also when it is 0. Left out where nothing is counted. */
  count?: number;
  /** False only when this person's role may not see it. A tab with nothing in it stays, and says so with `empty`. */
  show?: boolean;
  /** Set when there is nothing in it: shown in place of `render`. */
  empty?: RecordEmptyProps | null | false;
  render: () => React.ReactNode;
};

/** Which tab is open, kept in the address (?tab=billing) so refresh, Back and shared links keep it. */
export function useRecordTab() {
  return useUrlSearch("tab");
}

/** The tabs of a record page: the same ones, in the same order, for every record of a kind. An unknown or hidden tab in the address opens the first one. */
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
        tabs={shown.map((tab) => ({ id: tab.id, label: tab.label, count: tab.count }))}
      />
      <div role="tabpanel" id={panelId} aria-labelledby={`${panelId}-${active.id}`} tabIndex={0} className="space-y-4 outline-offset-4">
        <TabBoundary key={active.id} label={active.label}>
          {active.empty ? <RecordEmpty {...active.empty} /> : <TabContent render={active.render} />}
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
  return <RecordEmpty kind="failed" title={`${label} could not be shown`} why="The other tabs still work." action={{ label: "Try again", onClick: () => reset() }} />;
});
