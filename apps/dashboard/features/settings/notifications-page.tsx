"use client";

import * as React from "react";
import { DashboardDataTable, DashboardTablePrimaryCell, type DashboardDataTableColumn } from "@dark-horse-safety/ui";
import { toastApiError } from "@/lib/toast";
import { settingsApi, type NotificationPreference } from "@/lib/settings-api";
import { SettingsPanel, settingsPageClass } from "./settings-frame";

export function NotificationsPage() {
  const [items, setItems] = React.useState<NotificationPreference[]>([]);

  React.useEffect(() => {
    void settingsApi.notificationPreferences().then((res) => setItems(res.data.items)).catch(toastApiError);
  }, []);

  async function toggle(row: NotificationPreference, key: "inApp" | "email" | "sms") {
    const next = { ...row, [key]: !row[key] };
    setItems((current) => current.map((item) => item.code === row.code ? next : item));
    try {
      const res = await settingsApi.saveNotificationPreference(row.code, { inApp: next.inApp, email: next.email, sms: next.sms });
      setItems((current) => current.map((item) => item.code === row.code ? res.data : item));
    } catch (error) {
      setItems((current) => current.map((item) => item.code === row.code ? row : item));
      toastApiError(error);
    }
  }

  return (
    <div className={settingsPageClass}>
      <SettingsPanel className="p-4">
        <p className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">Notify me about</p>
        <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">Choose which events generate an alert and where it&apos;s delivered.</p>
        <div className="mt-4">
          <DashboardDataTable embedded fixedLayout columns={notificationColumns(toggle)} rows={items} getRowId={(row) => row.id} emptyMessage="No notification events." />
        </div>
      </SettingsPanel>
    </div>
  );
}

function notificationColumns(
  toggle: (row: NotificationPreference, key: "inApp" | "email" | "sms") => Promise<void>,
): DashboardDataTableColumn<NotificationPreference>[] {
  return [
    { id: "event", header: "Event", className: "w-[55%]", cell: (row) => <DashboardTablePrimaryCell title={row.event} subtitle={row.detail || undefined} className="max-w-none" /> },
    { id: "inApp", header: "In-app", className: "w-[15%]", align: "center", cell: (row) => <Channel on={row.inApp} label={`${row.event} in-app`} onClick={() => void toggle(row, "inApp")} /> },
    { id: "email", header: "Email", className: "w-[15%]", align: "center", cell: (row) => <Channel on={row.email} label={`${row.event} email`} onClick={() => void toggle(row, "email")} /> },
    { id: "sms", header: "SMS", className: "w-[15%]", align: "center", cell: (row) => <Channel on={row.sms} label={`${row.event} sms`} onClick={() => void toggle(row, "sms")} /> },
  ];
}

function Channel({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} aria-pressed={on} onClick={(event) => { event.stopPropagation(); onClick(); }} className={`mx-auto block h-4 w-7 rounded-full ${on ? "bg-[#3DDC84]" : "bg-[#3A3A3C]"}`}>
      <span className={`block h-3 w-3 rounded-full bg-white ${on ? "ml-3.5" : "ml-0.5"}`} />
    </button>
  );
}
