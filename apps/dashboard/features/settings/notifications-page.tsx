"use client";

import * as React from "react";
import { DashboardDataTable, DashboardTablePrimaryCell, type DashboardDataTableColumn } from "@dark-horse-safety/ui";
import { toastApiError } from "@/lib/toast";
import { LoadPage, useLoadFailure } from "@/features/records/load-failed";
import { settingsApi, type NotificationPreference } from "@/lib/settings-api";
import { AdminOnlyNote, LockedFields, settingsPageClass, SettingsPanel, useIsAdmin } from "./settings-frame";
import { PanelBones, Skeleton, TableBones } from "@/features/loading/skeletons";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";

export function NotificationsPage() {
  const isAdmin = useIsAdmin();
  const [items, setItems] = React.useState<NotificationPreference[] | null>(null);
  const [emailProblem, setEmailProblem] = React.useState<string | null>(null);
  const failure = useLoadFailure();

  React.useEffect(() => {
    void settingsApi.notificationPreferences().then((res) => { setItems(res.data.items); setEmailProblem(res.data.emailProblem); }).catch(failure.fail);
  }, [failure.tries, failure.fail]);

  async function toggle(row: NotificationPreference, key: "inApp" | "email" | "sms") {
    const next = { ...row, [key]: !row[key] };
    setItems((current) => (current ?? []).map((item) => item.code === row.code ? next : item));
    try {
      const res = await settingsApi.saveNotificationPreference(row.code, { inApp: next.inApp, email: next.email, sms: next.sms });
      setItems((current) => (current ?? []).map((item) => item.code === row.code ? res.data : item));
    } catch (error) {
      setItems((current) => (current ?? []).map((item) => item.code === row.code ? row : item));
      toastApiError(error);
    }
  }

  if (!items) return (
    <LoadPage
      what="notifications"
      failure={failure}
      skeleton={
        <Skeleton what="notifications" look="page">
          <PanelBones>
            <TableBones bare cols={4} />
          </PanelBones>
        </Skeleton>
      }
    />
  );

  return (
    <div className={settingsPageClass}>
      <AdminOnlyNote />
      <SettingsPanel className="p-4">
        <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Notify me about</h3>
        <p className="mt-1 font-sans text-[12px] uppercase text-[#A1A1AA]">Choose which events generate an alert and where it&apos;s delivered.</p>
        <p className="mt-2 font-sans text-[13px] leading-5 text-[#A1A1AA]">In-app shows the event in the bell for admins and supervisors. Email goes to every admin and supervisor: time corrections and permits at once, the rest once a day after 7 AM yard time. Text messages need an SMS service, which isn&apos;t connected yet.</p>
        {emailProblem ? <p role="alert" className="mt-3 rounded-lg border-[0.5px] border-[#6B5520] bg-[#3A3018] px-4 py-3 font-sans text-[14px] leading-5 text-[#E6D7A2]">The last alert email didn&apos;t reach everyone. {emailProblem}</p> : null}
        <LockedFields locked={!isAdmin} className="mt-4">
          <DashboardDataTable embedded columns={notificationColumns(toggle)} rows={items} getRowId={(row) => row.id} emptyMessage="No notification events." />
        </LockedFields>
      </SettingsPanel>
    </div>
  );
}

function notificationColumns(
  toggle: (row: NotificationPreference, key: "inApp" | "email" | "sms") => Promise<void>,
): DashboardDataTableColumn<NotificationPreference>[] {
  return [
    { id: "event", header: "Event", width: "360px", cell: (row) => <DashboardTablePrimaryCell title={row.event} subtitle={row.detail || undefined} className="max-w-none" /> },
    { id: "inApp", header: "In-app", width: "88px", align: "center", cell: (row) => <Channel on={row.inApp} label={`${row.event} in-app`} onClick={() => void toggle(row, "inApp")} /> },
    { id: "email", header: "Email", width: "88px", align: "center", cell: (row) => <Channel on={row.email} label={`${row.event} email`} onClick={() => void toggle(row, "email")} /> },
    { id: "sms", header: "SMS", width: "88px", align: "center", cell: (row) => <Channel on={false} disabled label={`${row.event} sms: no SMS service is connected`} onClick={() => undefined} /> },
  ];
}

function Channel({ on, label, disabled, onClick }: { on: boolean; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled} title={disabled ? "No SMS service is connected" : undefined} aria-label={label} aria-pressed={on} onClick={(event) => { event.stopPropagation(); onClick(); }} className={`mx-auto block h-4 w-7 rounded-full disabled:cursor-not-allowed disabled:opacity-40 ${on ? "bg-[#3DDC84]" : "bg-[#3A3A3C]"}`}>
      <span className={`block h-3 w-3 rounded-full bg-white ${on ? "ml-3.5" : "ml-0.5"}`} />
    </button>
  );
}
