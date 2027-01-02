"use client";

import { useRouter } from "next/navigation";
import { settingsApi, type DataIntegration } from "@/lib/settings-api";
import { openListTab, useUrlReady, useUrlValue } from "@/lib/use-url-search";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { RecordTabs } from "@/features/records/record-tabs";
import { MobileSync } from "./mobile-sync-page";
import { SettingsPanel, SettingsStatusBadge, settingsPageClass } from "./settings-frame";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { PanelBones, Skeleton, TabBones } from "@/features/loading/skeletons";

/** Settings → Integrations: what the app exchanges data with, and the phones and tablets that send to it. */
export function IntegrationsPage() {
  // The first render may still read the previous page's URL.
  return useUrlReady() ? (
    <IntegrationTabs />
  ) : (
    <Skeleton what="the integrations" look="page">
      <TabBones count={2} />
      <PanelBones />
    </Skeleton>
  );
}

function IntegrationTabs() {
  const tab = useUrlValue("tab");
  const connections = useRecordData("connections", () => settingsApi.dataIntegrations());
  const devices = useRecordData("devices", () => settingsApi.mobileSync({ pageSize: "1" }));
  return (
    <div className={settingsPageClass}>
      <RecordTabs
        label="Integrations"
        value={tab}
        onChange={openListTab}
        tabs={[
          {
            id: "connections",
            label: "Connections",
            count: connections.data?.items.length,
            render: () => (connections.data ? <Connections items={connections.data.items} /> : <RecordLoad skeleton={<Skeleton what="the connections"><PanelBones /></Skeleton>} what="the connections" error={connections.error} onRetry={connections.reload} />),
          },
          { id: "mobile-sync", label: "Mobile sync", count: devices.data?.summary.devices, render: () => <MobileSync /> },
        ]}
      />
    </div>
  );
}

function Connections({ items }: { items: DataIntegration[] }) {
  const router = useRouter();
  return (
    <SettingsPanel className="p-4">
      <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Data integrations</h3>
      {items.map((row) => (
        <div key={row.id} className="mt-4 flex flex-wrap items-center sm:flex-nowrap justify-between gap-4 border-b-[0.5px] border-[#27272A] pb-4">
          <div>
            <p className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">{row.name}</p>
            <p className="mt-1 max-w-xl font-sans text-[12px] uppercase leading-relaxed text-[#A1A1AA]">{row.summary}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
            <SettingsStatusBadge value={row.badge} variant={row.badge === "LIVE" ? "success" : "neutral"} />
            {row.badge === "NOT CONNECTED" ? null : (
              // INT-01 is Mobile device sync: the other tab of this page.
              <button type="button" onClick={() => (row.code === "INT-01" ? openListTab("mobile-sync") : router.push(row.href))} className="rounded-lg bg-[#3A3A3C] px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">
                {row.actionLabel}{row.actionLabel === "EXPORT SETTINGS" ? " →" : ""}
              </button>
            )}
          </div>
        </div>
      ))}
    </SettingsPanel>
  );
}
