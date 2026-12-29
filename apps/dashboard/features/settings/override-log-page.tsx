"use client";

import * as React from "react";
import { DashboardSelect, DashboardDataTable, DashboardSearchInput, type DashboardDataTableColumn } from "@dark-horse-safety/ui";
import { settingsApi, type RuleOverride } from "@/lib/settings-api";
import { toastApiError } from "@/lib/toast";
import { DispatchCheckSettings } from "./dispatch-check-settings";
import { SettingsPanel, settingsPageClass } from "./settings-frame";
import { useUrlSearch } from "@/lib/use-url-search";

function statusClass(status: string) {
  if (status === "DENIED") return "text-[#FF4D4D]";
  if (status === "EXPIRES") return "text-[#CAC897]";
  return "text-[#22C55E]";
}

export function OverrideLogPage() {
  const [q, setQ] = useUrlSearch();
  const [domain, setDomain] = React.useState("ALL");
  const [days, setDays] = React.useState("30");
  const [domains, setDomains] = React.useState<string[]>(["ALL"]);
  const [items, setItems] = React.useState<RuleOverride[]>([]);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    try {
      const res = await settingsApi.overrides({
        q: q || undefined,
        domain: domain === "ALL" ? undefined : domain,
        days,
      });
      setItems(res.data.items);
      setDomains(res.data.domains);
      setSelectedId((current) => current && res.data.items.some((row) => row.id === current) ? current : res.data.items[0]?.id ?? null);
    } catch (error) {
      toastApiError(error);
    }
  }, [q, domain, days]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => void load(), 200);
    return () => window.clearTimeout(timer);
  }, [load]);

  const selected = items.find((row) => row.id === selectedId) ?? null;
  const columns: DashboardDataTableColumn<RuleOverride>[] = [
    { id: "when", header: "When", width: "150px", cell: (row) => row.whenLabel },
    // The Domain filter matches `domain`, so show it here too.
    { id: "rule", header: "Rule / domain", width: "200px", cell: (row) => <>{row.ruleDomain}<span className="block text-[#71717B]">{row.domain}</span></> },
    { id: "record", header: "Record", width: "180px", cell: (row) => row.record },
    { id: "change", header: "Change", width: "240px", cell: (row) => row.change },
    { id: "by", header: "Approved by", width: "160px", cell: (row) => row.approvedBy },
    { id: "status", header: "Status", width: "140px", cell: (row) => <span className={statusClass(row.status)}>{row.statusLabel}</span> },
  ];

  return (
    <div className={settingsPageClass}>
      <DispatchCheckSettings />
      <div className="flex flex-col gap-3 sm:flex-row">
        <DashboardSearchInput value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search record, rule or approver" containerClassName="min-w-0 flex-1" />
        <DashboardSelect aria-label="Domain" value={domain} onChange={(event) => setDomain(event.target.value)} className="h-10 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 text-[12px] uppercase text-[#E4E4E7]">
          {domains.map((item) => <option key={item} value={item}>{item === "ALL" ? "All domains" : item}</option>)}
        </DashboardSelect>
        <DashboardSelect aria-label="Period" value={days} onChange={(event) => setDays(event.target.value)} className="h-10 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 text-[12px] uppercase text-[#E4E4E7]">
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
          <option value="3650">All time</option>
        </DashboardSelect>
      </div>
      <SettingsPanel className="p-4">
        <DashboardDataTable columns={columns} rows={items} getRowId={(row) => row.id} packed embedded onRowClick={(row) => setSelectedId(row.id)} emptyMessage="No overrides in this window." />
      </SettingsPanel>
      {selected ? (
        <SettingsPanel className="p-5">
          <p className="font-sans text-[12px] font-normal uppercase tracking-[0.12em] text-[#E4E4E7]">Selected event · {selected.record}</p>
          <p className="mt-4 font-sans text-[12px] uppercase tracking-[0.08em] text-[#71717B]">Reason</p>
          <p className="mt-1 font-sans text-[14px] text-[#E4E4E7]">{selected.reason}</p>
          <p className="mt-4 font-sans text-[13px] uppercase tracking-[0.04em] text-[#71717B]">
            Requested by {selected.requestedBy} · Approved by {selected.approvedBy} · Effective {selected.effectiveLabel}
          </p>
          <p className="mt-3 font-sans text-[13px] text-[#CAC897]">{selected.note}</p>
        </SettingsPanel>
      ) : null}
    </div>
  );
}
