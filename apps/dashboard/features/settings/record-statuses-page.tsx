"use client";

import * as React from "react";
import { DashboardSelect, DashboardBadge, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { settingsApi, type RecordStatusMapping } from "@/lib/settings-api";
import { toastApiError, toastError, toastSuccess } from "@/lib/toast";
import { AdminOnlyNote, fieldClass, LockedFields, settingsPageClass, SettingsPanel, useIsAdmin } from "./settings-frame";

/**
 * Settings → Record statuses (Figma "Setting Status Mapping").
 * Maps incoming mobile/source values to internal statuses per record type.
 * Persisted through /settings/record-statuses.
 */

const RECORD_TYPES = ["Work Order", "Sales Ticket", "Compliance Doc", "Time Entry"];
const INTERNAL: Array<{ value: string; variant: DashboardBadgeVariant }> = [
  { value: "Active", variant: "info" },
  { value: "Completed", variant: "success" },
  { value: "Ready to bill", variant: "success" },
  { value: "Complete", variant: "success" },
  { value: "Needs review", variant: "warning" },
];

export function RecordStatusesPage() {
  const isAdmin = useIsAdmin();
  const [rows, setRows] = React.useState<RecordStatusMapping[]>([]);
  const [loaded, setLoaded] = React.useState(false);

  const load = React.useCallback(() => {
    settingsApi
      .recordStatuses()
      .then((res) => setRows(res.data.items))
      .catch(toastApiError)
      .finally(() => setLoaded(true));
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  // Local edit; persisted on blur/change via save().
  function patchLocal(id: string, patch: Partial<RecordStatusMapping>) {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  async function save(id: string, patch: Partial<RecordStatusMapping>) {
    const row = rows.find((r) => r.id === id);
    if (!row) return;
    const next = { ...row, ...patch };
    if (!next.sourceValue.trim()) {
      toastError("Source value is required");
      load();
      return;
    }
    try {
      await settingsApi.updateRecordStatus(id, {
        recordType: next.recordType,
        sourceValue: next.sourceValue,
        internalStatus: next.internalStatus,
      });
    } catch (e) {
      toastApiError(e);
      load();
    }
  }

  async function add() {
    const used = new Set(rows.filter((r) => r.recordType === RECORD_TYPES[0]).map((r) => r.sourceValue));
    let n = rows.length + 1;
    while (used.has(`New value ${n}`)) n += 1;
    try {
      const res = await settingsApi.createRecordStatus({
        recordType: RECORD_TYPES[0],
        sourceValue: `New value ${n}`,
        internalStatus: INTERNAL[0].value,
      });
      setRows((prev) => [...prev, res.data]);
      toastSuccess("Mapping added");
    } catch (e) {
      toastApiError(e);
    }
  }

  async function remove(id: string) {
    try {
      await settingsApi.deleteRecordStatus(id);
      setRows((prev) => prev.filter((r) => r.id !== id));
    } catch (e) {
      toastApiError(e);
    }
  }

  return (
    <div className={settingsPageClass}>
      <AdminOnlyNote />
      <SettingsPanel>
        <div className="mb-5 flex items-center justify-between gap-3">
          <div>
            <h2 className="font-sans text-[16px] uppercase leading-5 text-[#E4E4E7]">Status mappings</h2>
            <p className="mt-1 font-sans text-[12px] uppercase leading-4 text-[#71717B]">
              Map incoming mobile and source values to internal statuses.
            </p>
          </div>
          {isAdmin ? (
            <button
              type="button"
              onClick={() => void add()}
              className="btn-glass-surface h-8 rounded-[8px] px-3 font-sans text-[12px] uppercase"
            >
              + Add mapping
            </button>
          ) : null}
        </div>

        <LockedFields locked={!isAdmin} className="overflow-x-auto">
        <table className="table-fixed border-collapse text-left" style={{ width: 848 }}>
          <colgroup>
            <col style={{ width: 240 }} />
            <col style={{ width: 240 }} />
            <col style={{ width: 320 }} />
            <col style={{ width: 48 }} />
          </colgroup>
          <thead>
            <tr className="border-b-[0.5px] border-[#27272A] font-sans text-[12px] uppercase text-[#71717B]">
              <th className="pb-3 text-left font-normal">Record type</th>
              <th className="pb-3 text-left font-normal">Source value</th>
              <th className="pb-3 text-left font-normal">Internal status</th>
              <th className="pb-3" />
            </tr>
          </thead>
          <tbody>
            {loaded &&
              rows.map((r) => {
                const tone = INTERNAL.find((i) => i.value === r.internalStatus)?.variant ?? "neutral";
                return (
                  <tr key={r.id}>
                    <td className="py-1.5 pr-4">
                      <DashboardSelect
                        aria-label="Record type"
                        className={fieldClass}
                        value={r.recordType}
                        onChange={(e) => {
                          patchLocal(r.id, { recordType: e.target.value });
                          void save(r.id, { recordType: e.target.value });
                        }}
                      >
                        {RECORD_TYPES.map((t) => (
                          <option key={t}>{t}</option>
                        ))}
                      </DashboardSelect>
                    </td>
                    <td className="py-1.5 pr-4">
                      <input
                        className={fieldClass}
                        value={r.sourceValue}
                        placeholder="Source value"
                        onChange={(e) => patchLocal(r.id, { sourceValue: e.target.value })}
                        onBlur={(e) => void save(r.id, { sourceValue: e.target.value })}
                      />
                    </td>
                    <td className="py-1.5 pr-4">
                      <div className="flex items-center gap-2">
                        <DashboardSelect
                          aria-label="Status in the app"
                          className={fieldClass}
                          value={r.internalStatus}
                          onChange={(e) => {
                            patchLocal(r.id, { internalStatus: e.target.value });
                            void save(r.id, { internalStatus: e.target.value });
                          }}
                        >
                          {INTERNAL.map((i) => (
                            <option key={i.value}>{i.value}</option>
                          ))}
                        </DashboardSelect>
                        <DashboardBadge variant={tone} pill>
                          {r.internalStatus}
                        </DashboardBadge>
                      </div>
                    </td>
                    <td className="py-1.5 text-right">
                      {isAdmin ? (
                        <button
                          type="button"
                          aria-label="Remove mapping"
                          onClick={() => void remove(r.id)}
                          className="h-8 w-8 rounded-[8px] text-[#71717B] hover:bg-[#27272A] hover:text-[#E4E4E7]"
                        >
                          ×
                        </button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
        </LockedFields>
      </SettingsPanel>
    </div>
  );
}
