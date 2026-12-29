"use client";

import * as React from "react";
import Link from "next/link";
import { DashboardSelect, cn, DashboardBadge } from "@dark-horse-safety/ui";
import { toastApiError, toastError, toastSuccess } from "@/lib/toast";
import { settingsApi, type PayrollRules, type TimeCategory, type TimeCategoryInput } from "@/lib/settings-api";
import { AdminOnlyNote, fieldClass, settingsPageClass, SettingsPanel, useIsAdmin } from "./settings-frame";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";

const CODES = ["ADP: REG", "ADP: OT", "ADP: OJT", "ADP: VAC", "ADP: SICK", "ADP: HOL", "ADP: UNP", "ADP: NB"];

const emptyDraft = (): TimeCategoryInput => ({
  name: "",
  paid: true,
  billable: false,
  countsToOt: false,
  payrollCode: "ADP: REG",
});

export function TimeCategoriesPage() {
  const isAdmin = useIsAdmin();
  const [items, setItems] = React.useState<TimeCategory[]>([]);
  const [rules, setRules] = React.useState<PayrollRules | null>(null);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [adding, setAdding] = React.useState(false);
  const [draft, setDraft] = React.useState<TimeCategoryInput>(emptyDraft());
  const [blocked, setBlocked] = React.useState<string | null>(null);
  const dragId = React.useRef<string | null>(null);

  const load = React.useCallback(() => {
    void Promise.all([settingsApi.timeCategories(), settingsApi.payrollRules()])
      .then(([categories, payroll]) => {
        setItems(categories.data.items);
        setRules(payroll.data);
      })
      .catch(toastApiError);
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  function beginEdit(row: TimeCategory) {
    setAdding(false);
    setEditingId(row.id);
    setDraft({
      name: row.name,
      paid: row.paid,
      billable: row.billable,
      countsToOt: row.countsToOt,
      payrollCode: row.payrollCode,
    });
  }

  async function save() {
    if (!draft.name.trim()) {
      toastError("Enter a category name");
      return;
    }
    try {
      if (adding) {
        await settingsApi.createTimeCategory(draft);
        toastSuccess("Category added");
      } else if (editingId) {
        await settingsApi.updateTimeCategory(editingId, draft);
        toastSuccess("Category saved");
      }
      setAdding(false);
      setEditingId(null);
      load();
    } catch (error) {
      toastApiError(error);
    }
  }

  async function remove(row: TimeCategory) {
    if (row.entryCount > 0) {
      setBlocked(row.id);
      return;
    }
    try {
      await settingsApi.deleteTimeCategory(row.id);
      toastSuccess("Category deleted");
      load();
    } catch (error) {
      toastApiError(error);
    }
  }

  async function dropOn(targetId: string) {
    const sourceId = dragId.current;
    dragId.current = null;
    if (!sourceId || sourceId === targetId) return;
    const next = [...items];
    const from = next.findIndex((row) => row.id === sourceId);
    const to = next.findIndex((row) => row.id === targetId);
    if (from < 0 || to < 0) return;
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setItems(next);
    try {
      const res = await settingsApi.reorderTimeCategories(next.map((row) => row.id));
      setItems(res.data.items);
    } catch (error) {
      toastApiError(error);
      load();
    }
  }

  return (
    <div className={settingsPageClass}>
      <AdminOnlyNote />
      {rules ? (
        <SettingsPanel className="flex items-center justify-between gap-4 px-5 py-4">
          <div>
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Payroll rules</h3>
            <p className="mt-2 font-sans text-[12px] uppercase tracking-[0.04em] text-[#E4E4E7]">
              Pay cycle: {rules.payCycleLength} · OT {rules.overtimeThreshold} · Round: {rules.roundClockEntries}
            </p>
            <p className="mt-1 font-sans text-[12px] uppercase tracking-[0.04em] text-[#E4E4E7]">
              {rules.seventhDayRule ? "7th-day rule on" : "7th-day rule off"} · Grace period {rules.gracePeriod} · Minimum shift {rules.minimumShift} · Export to ADP
            </p>
          </div>
          <Link href="/settings/payroll-rules" className="shrink-0 rounded-lg border-[0.5px] border-[#27272A] px-4 py-2 text-[12px] font-[590] uppercase text-[#E4E4E7]">
            {isAdmin ? "Edit →" : "View →"}
          </Link>
        </SettingsPanel>
      ) : null}

      <SettingsPanel>
        <div className="flex items-center justify-between px-5 py-4">
          <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Time categories</h3>
          {isAdmin ? (
            <button
              type="button"
              onClick={() => {
                setEditingId(null);
                setAdding(true);
                setDraft(emptyDraft());
              }}
              className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 text-[12px] font-[590] uppercase text-[#E4E4E7]"
            >
              + Add category
            </button>
          ) : null}
        </div>
        <div className="overflow-x-auto">
        <table className="dashboard-data-table table-fixed border-collapse text-left" style={{ width: 800 }}>
          <colgroup>
            <col style={{ width: 280 }} />
            <col style={{ width: 80 }} />
            <col style={{ width: 100 }} />
            <col style={{ width: 120 }} />
            <col style={{ width: 140 }} />
            <col style={{ width: 80 }} />
          </colgroup>
          <thead>
            <tr className="font-sans text-[12px] uppercase tracking-[0.08em] text-[#71717B]">
              <th className="px-5 py-2 text-left font-normal">Category</th>
              <th className="px-2 py-2 text-left font-normal">Paid</th>
              <th className="px-2 py-2 text-left font-normal">Billable</th>
              <th className="px-2 py-2 text-left font-normal">Counts to OT</th>
              <th className="px-2 py-2 text-left font-normal">Payroll code</th>
              <th className="px-5 py-2" />
            </tr>
          </thead>
          <tbody>
            {adding ? (
              <tr>
                <td colSpan={6} className="p-0">
                  <Editor draft={draft} setDraft={setDraft} onCancel={() => setAdding(false)} onSave={() => void save()} />
                </td>
              </tr>
            ) : null}
            {items.map((row) => (
              <React.Fragment key={row.id}>
                <tr
                  draggable={isAdmin}
                  onDragStart={() => {
                    dragId.current = row.id;
                  }}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={() => void dropOn(row.id)}
                  onClick={isAdmin ? () => beginEdit(row) : undefined}
                  className={isAdmin ? "cursor-pointer hover:bg-white/[0.03]" : undefined}
                >
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-3">
                      {isAdmin ? <span className="text-[#6E6E73]">⋮⋮</span> : null}
                      <div className="min-w-0">
                        <p className="truncate font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">{row.name}</p>
                        <p className="font-sans text-[12px] uppercase tracking-[0.06em] text-[#71717B]">{row.entryCount} entries</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-2 py-3"><Dot on={row.paid} /></td>
                  <td className="px-2 py-3"><Dot on={row.billable} /></td>
                  <td className="px-2 py-3"><Dot on={row.countsToOt} /></td>
                  <td className="px-2 py-3"><DashboardBadge variant="offline">{row.payrollCode}</DashboardBadge></td>
                  <td className="px-5 py-3">
                    {isAdmin ? <div className="relative flex justify-end gap-2" onClick={(event) => event.stopPropagation()}>
                      <button type="button" aria-label={`Edit ${row.name}`} onClick={() => beginEdit(row)} className="text-[#E4E4E7]">✎</button>
                      <button
                        type="button"
                        aria-label={`Delete ${row.name}`}
                        onClick={() => void remove(row)}
                        onMouseLeave={() => setBlocked(null)}
                        className="text-[#E4E4E7]"
                      >
                        ⌫
                      </button>
                      {blocked === row.id ? (
                        <span className="absolute right-0 top-6 z-10 w-56 rounded-md bg-[#18181B] px-2 py-1 text-right font-sans text-[12px] uppercase text-[#E4E4E7]">
                          Cannot delete — {row.entryCount} entries use this category
                        </span>
                      ) : null}
                    </div> : null}
                  </td>
                </tr>
                {editingId === row.id ? (
                  <tr>
                    <td colSpan={6} className="p-0">
                      <Editor draft={draft} setDraft={setDraft} onCancel={() => setEditingId(null)} onSave={() => void save()} />
                    </td>
                  </tr>
                ) : null}
              </React.Fragment>
            ))}
          </tbody>
        </table>
        </div>
        {isAdmin ? <p className="px-5 py-3 font-sans text-[12px] uppercase tracking-[0.06em] text-[#71717B]">
          Click a row to edit inline. Drag ⋮⋮ to reorder. A category with logged entries can’t be deleted.
        </p> : null}
      </SettingsPanel>
    </div>
  );
}

function Dot({ on }: { on: boolean }) {
  return <span className={cn("inline-block h-2.5 w-2.5 rounded-full", on ? "bg-[#3DDC84]" : "border-[0.5px] border-white/25")} />;
}

function Editor({
  draft,
  setDraft,
  onCancel,
  onSave,
}: {
  draft: TimeCategoryInput;
  setDraft: React.Dispatch<React.SetStateAction<TimeCategoryInput>>;
  onCancel: () => void;
  onSave: () => void;
}) {
  return (
    <div className="border-b-[0.5px] border-[#27272A] bg-[#18181B] px-5 py-4">
      <div className="grid items-end gap-4 md:grid-cols-[1.4fr_90px_90px_120px_140px]">
        <label className="font-sans text-[12px] uppercase tracking-[0.08em] text-[#71717B]">
          Category name
          <input className={`${fieldClass} mt-1 normal-case`} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
        </label>
        <Switch label="Paid" on={draft.paid} onClick={() => setDraft({ ...draft, paid: !draft.paid })} />
        <Switch label="Billable" on={draft.billable} onClick={() => setDraft({ ...draft, billable: !draft.billable })} />
        <Switch label="Counts to OT" on={draft.countsToOt} onClick={() => setDraft({ ...draft, countsToOt: !draft.countsToOt })} />
        <label className="font-sans text-[12px] uppercase tracking-[0.08em] text-[#71717B]">
          ADP code
          <DashboardSelect className={`${fieldClass} mt-1`} value={draft.payrollCode} onChange={(event) => setDraft({ ...draft, payrollCode: event.target.value })}>
            {(CODES.includes(draft.payrollCode) ? CODES : [draft.payrollCode, ...CODES]).map((code) => (
              <option key={code} value={code}>{code.replace("ADP: ", "")}</option>
            ))}
          </DashboardSelect>
        </label>
      </div>
      <p className="mt-3 font-sans text-[12px] uppercase tracking-[0.06em] text-[#71717B]">Changes apply to new time entries. Existing entries keep their category.</p>
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-lg border-[0.5px] border-[#27272A] px-4 py-2 text-[12px] font-[590] uppercase text-[#E4E4E7]">Cancel</button>
        <button type="button" onClick={onSave} className="rounded-lg bg-white px-4 py-2 text-[12px] font-[590] uppercase text-black">Save category</button>
      </div>
    </div>
  );
}

function Switch({ label, on, onClick }: { label: string; on: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex flex-col items-start gap-2">
      <span className="font-sans text-[12px] uppercase tracking-[0.08em] text-[#71717B]">{label}</span>
      <span className={cn("relative h-6 w-11 rounded-full", on ? "bg-[#3DDC84]" : "bg-[#3A3A3C]")}>
        <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white", on ? "left-5" : "left-0.5")} />
      </span>
    </button>
  );
}
