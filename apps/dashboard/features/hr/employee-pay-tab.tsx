"use client";

import * as React from "react";
import { DashboardToolbarButton } from "@dark-horse-safety/ui";
import { hrApi, type HrPayCheck, type HrRestrictedFields } from "@/lib/hr-api";
import { Loaded } from "@/features/hr/employee-tabs";
import { EmptyLine, Facts, RecordPanel, RelatedList, RelatedRow, money } from "@/features/records/record-parts";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDate } from "@/lib/yard-time";

/** Pay and private details, for admins only. Read when the tab opens, masked until revealed; the API logs each reveal. */
export function PayTab({ employeeId }: { employeeId: string }) {
  const loadPrivate = React.useCallback(() => hrApi.employeeRestricted(employeeId), [employeeId]);
  const loadChecks = React.useCallback(() => hrApi.employeePayChecks(employeeId), [employeeId]);
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <Loaded load={loadPrivate} what="Private details">
        {(fields) => <PrivateDetails employeeId={employeeId} loaded={fields} />}
      </Loaded>
      <Loaded load={loadChecks} what="Pay checks">
        {(checks) => <PayChecks employeeId={employeeId} loaded={checks} />}
      </Loaded>
    </div>
  );
}

function PrivateDetails({ employeeId, loaded }: { employeeId: string; loaded: HrRestrictedFields }) {
  const [state, setState] = React.useState(loaded);
  const [busy, setBusy] = React.useState(false);
  // What an admin is typing; null when not editing.
  const [draft, setDraft] = React.useState<Record<string, string> | null>(null);
  const editable = state.fields.filter((field) => field.key);
  // Masked or empty values start blank; an untouched field is not sent.
  const startValue = (field: HrRestrictedFields["fields"][number]) => (field.masked || field.value === "—" ? "" : field.value);

  const run = async (work: () => Promise<{ data: HrRestrictedFields }>, saved?: string) => {
    setBusy(true);
    try {
      setState((await work()).data);
      setDraft(null);
      if (saved) toastSuccess(saved);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    const changes: Record<string, string> = {};
    for (const field of editable) if (draft![field.key!] !== startValue(field)) changes[field.key!] = draft![field.key!]!.trim();
    if (!Object.keys(changes).length) return setDraft(null);
    void run(() => hrApi.updateEmployeeRestricted(employeeId, changes), "Private details saved");
  };

  if (!state.available) {
    return (
      <RecordPanel title="Private details" icon="document">
        <EmptyLine>{state.reason || "Private details are not available"}</EmptyLine>
      </RecordPanel>
    );
  }
  const filled = state.fields.filter((field) => field.value !== "—");
  return (
    <RecordPanel title={`Private details · ${state.revealed ? "revealed" : "masked"}`} icon="document">
      {draft ? (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            {editable.map((field) => (
              <label key={field.key} className="block min-w-0">
                <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#71717B]">{field.label}</span>
                <input
                  value={draft[field.key!] ?? ""}
                  autoComplete="off"
                  placeholder={field.key === "ssn_last4" ? "Last 4 digits" : "Empty = the client's value"}
                  maxLength={field.key === "ssn_last4" ? 4 : 200}
                  onChange={(e) => setDraft({ ...draft, [field.key!]: e.target.value })}
                  className="h-10 w-full rounded-lg border-[0.5px] border-[#3F3F46] bg-[#18181B] px-3 font-sans text-[13px] text-[#E4E4E7] outline-none focus:border-[#71717B]"
                />
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <DashboardToolbarButton type="submit" variant="primary" disabled={busy}>
              Save
            </DashboardToolbarButton>
            <DashboardToolbarButton type="button" disabled={busy} onClick={() => setDraft(null)}>
              Cancel
            </DashboardToolbarButton>
          </div>
        </form>
      ) : (
        <>
          {filled.length ? (
            <Facts
              items={filled.map((field) => ({
                label: field.key && state.edited.includes(field.key) ? `${field.label} (edited here)` : field.label,
                value: field.value,
              }))}
            />
          ) : (
            <EmptyLine>No private details on file</EmptyLine>
          )}
          <div className="mt-4 flex flex-wrap gap-2" data-print-hide>
            <DashboardToolbarButton disabled={busy} onClick={() => void run(() => hrApi.employeeRestricted(employeeId, !state.revealed))}>
              {state.revealed ? "Hide" : "Reveal"}
            </DashboardToolbarButton>
            {state.revealed && editable.length ? (
              <DashboardToolbarButton disabled={busy} onClick={() => setDraft(Object.fromEntries(editable.map((field) => [field.key!, startValue(field)])))}>
                Edit
              </DashboardToolbarButton>
            ) : null}
          </div>
        </>
      )}
      <p className="mt-3 font-sans text-[12px] leading-5 text-[#71717B]">
        {state.reason ? `${state.reason}. ` : ""}Admins only. Each reveal and edit is logged.
      </p>
    </RecordPanel>
  );
}

function PayChecks({ employeeId, loaded }: { employeeId: string; loaded: HrPayCheck[] }) {
  const [checks, setChecks] = React.useState(loaded);
  const [revealed, setRevealed] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const toggle = async () => {
    setBusy(true);
    try {
      const res = await hrApi.employeePayChecks(employeeId, !revealed);
      setChecks(res.data);
      setRevealed(res.revealed);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  };
  const h = (n: number, label: string) => (n ? `${n.toFixed(1)} h ${label}` : null);
  return (
    <div className="min-w-0 space-y-4">
      <RelatedList
        title="Pay checks"
        icon="document"
        items={checks}
        first={12}
        getKey={(check) => check.id}
        empty="No pay checks on file"
        render={(check) => (
          <RelatedRow
            title={formatYardDate(check.checkDate)}
            meta={[
              h(check.regularHours, "regular"),
              h(check.overtimeHours, "overtime"),
              h(check.ptoHours, "PTO"),
              check.payRates ? `Rate ${check.payRates}` : null,
              check.payment ? `Paid ${check.payment}` : null,
            ]}
            trailing={check.gross == null ? (revealed ? "Not available" : "••••••") : money(check.gross)}
          />
        )}
      />
      {checks.length ? (
        <div data-print-hide>
          <DashboardToolbarButton disabled={busy} onClick={() => void toggle()}>
            {revealed ? "Hide pay" : "Reveal pay, rate and payment"}
          </DashboardToolbarButton>
        </div>
      ) : null}
    </div>
  );
}
