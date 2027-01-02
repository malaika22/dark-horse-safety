"use client";

import * as React from "react";
import { DashboardSelect } from "@dark-horse-safety/ui";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { HistoryTimeline } from "@/features/records/history-timeline";
import type { CrmRecordEvent } from "@/lib/crm-api";
import { settingsApi, type DispatchCheckLevel, type DispatchCheckSetting } from "@/lib/settings-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { PanelBones, Skeleton } from "@/features/loading/skeletons";
import { AdminOnlyNote, SettingsPanel, useIsAdmin } from "./settings-frame";

const LEVELS: Record<DispatchCheckLevel, string> = { OFF: "Off", WARNING: "Warn", BLOCK: "Block" };

/** How long a technician has to answer a posted job, in minutes. */
const RESPONSE_TIMES = [
  [30, "30 minutes"],
  [60, "1 hour"],
  [120, "2 hours"],
  [240, "4 hours"],
  [480, "8 hours"],
  [1440, "24 hours"],
  [0, "No limit"],
] as const;

/** What each check does when somebody is put on a job. An admin changes it here, and every change stays in the history. */
export function DispatchCheckSettings() {
  const isAdmin = useIsAdmin();
  const { askConfirm, dialogs } = useCrmDialogs();
  const [items, setItems] = React.useState<DispatchCheckSetting[]>([]);
  const [loaded, setLoaded] = React.useState(false);
  const [history, setHistory] = React.useState<{ items: CrmRecordEvent[]; total: number } | null>(null);
  const [busy, setBusy] = React.useState(false);
  /** Null until it is loaded, or from a server without the setting. */
  const [responseMinutes, setResponseMinutes] = React.useState<number | null>(null);

  const loadHistory = React.useCallback(
    () =>
      settingsApi
        .dispatchCheckHistory()
        .then((res) => setHistory({ items: res.data.items, total: res.data.total }))
        .catch(() => setHistory(null)),
    [],
  );
  React.useEffect(() => {
    settingsApi
      .dispatchCheckSettings()
      .then((res) => {
        setItems(res.data.items);
        setResponseMinutes(res.data.responseMinutes ?? null);
      })
      .catch(toastApiError)
      .finally(() => setLoaded(true));
    void loadHistory();
  }, [loadHistory]);

  async function change(item: DispatchCheckSetting, level: DispatchCheckLevel) {
    const sure =
      level !== "OFF" ||
      (await askConfirm({
        title: "Turn this check off?",
        description: `"${item.label}": nobody is told about it any more when a job is dispatched.`,
        confirmLabel: "Turn off",
      }));
    if (!sure) return;
    setBusy(true);
    try {
      setItems((await settingsApi.setDispatchCheck({ id: item.id, level })).data.items);
      toastSuccess(`${item.label}: ${LEVELS[level].toLowerCase()}`);
      await loadHistory();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function changeTime(minutes: number) {
    setBusy(true);
    try {
      const { data } = await settingsApi.setResponseTime(minutes);
      setResponseMinutes(data.responseMinutes ?? null);
      toastSuccess("Time to answer saved");
      await loadHistory();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  if (!loaded)
    return (
      <Skeleton what="the dispatch checks">
        <PanelBones icon={false} lines={8} className="p-5" />
      </Skeleton>
    );
  if (!items.length) return null;
  return (
    <>
      <SettingsPanel className="p-5">
        <h2 className="font-sans text-[14px] text-[#E4E4E7]">Checks before a job is dispatched</h2>
        <p className="mt-1 font-sans text-[13px] leading-5 text-[#A1A1AA]">
          Block: a manager has to write a reason to go ahead. Warn: it is shown and the job can go ahead. Off: it is not shown. Somebody who no longer works here is always blocked, and so
          is a truck that is missing, not confirmed, out of service or failed its calibration.
        </p>
        <AdminOnlyNote />
        <ul className="mt-3 divide-y divide-[#27272A]">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 font-sans text-[13px]">
              <div className="min-w-0 flex-1 basis-60">
                <p className="text-[#E4E4E7]">{item.label}</p>
                {item.note ? <p className="text-[12px] text-[#A1A1AA]">{item.note}</p> : null}
              </div>
              {item.level !== item.standard ? <span className="text-[12px] text-[#CAC897]">Normally {LEVELS[item.standard].toLowerCase()}</span> : null}
              <DashboardSelect
                aria-label={item.label}
                disabled={!isAdmin || busy}
                value={item.level}
                onChange={(event) => void change(item, event.target.value as DispatchCheckLevel)}
                className="h-10 w-28 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 text-[13px] text-[#E4E4E7]"
              >
                {item.levels.map((level) => (
                  <option key={level} value={level}>
                    {LEVELS[level]}
                  </option>
                ))}
              </DashboardSelect>
            </li>
          ))}
        </ul>
        {responseMinutes !== null ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#27272A] py-2.5 font-sans text-[13px]">
            <div className="min-w-0 flex-1 basis-60">
              <p className="text-[#E4E4E7]">Time to answer a posted job</p>
              <p className="text-[12px] text-[#A1A1AA]">After it the technician can’t accept the job any more and it shows as No response. For jobs posted from now on.</p>
            </div>
            <DashboardSelect
              aria-label="Time to answer a posted job"
              disabled={!isAdmin || busy}
              value={String(responseMinutes)}
              onChange={(event) => void changeTime(Number(event.target.value))}
              className="h-10 w-36 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 text-[13px] text-[#E4E4E7]"
            >
              {RESPONSE_TIMES.some(([minutes]) => minutes === responseMinutes) ? null : <option value={responseMinutes}>{responseMinutes} minutes</option>}
              {RESPONSE_TIMES.map(([minutes, words]) => (
                <option key={minutes} value={minutes}>
                  {words}
                </option>
              ))}
            </DashboardSelect>
          </div>
        ) : null}
        <details className="mt-3 font-sans text-[13px] text-[#A1A1AA]">
          <summary className="mb-2 cursor-pointer">Who changed what</summary>
          <HistoryTimeline history={history} recorded={[]} onRetry={() => void loadHistory()} />
        </details>
      </SettingsPanel>
      {dialogs}
    </>
  );
}
