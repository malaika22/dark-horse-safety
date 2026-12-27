"use client";

import * as React from "react";
import {
  DashboardBadge,
  DashboardModal,
  DashboardToolbarButton,
  cn,
} from "@dark-horse-safety/ui";
import { useCrmLookups, lookupOptions } from "@/lib/use-crm-lookups";
import { addDaysYmd, yardDateTimeToIso, yardTodayYmd } from "@/lib/yard-time";

function CloseTextBtn({ onClick, label = "Cancel" }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="font-sans text-[13px] font-normal uppercase text-[#71717B] hover:text-[#E4E4E7]"
    >
      {label}
    </button>
  );
}

function GreenCheck({ checked }: { checked: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border-[0.5px]",
        checked
          ? "border-[#22C55E] bg-[#22C55E] text-[#0D0D0D]"
          : "border-[#71717B] bg-transparent",
      )}
      aria-hidden
    >
      {checked ? (
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none">
          <path
            d="M5 12.5l4.5 4.5L19 7"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : null}
    </span>
  );
}

export type EodAttentionItem = {
  id: string;
  kind: "missing" | "late";
  repName: string;
  dateLabel: string;
  detail: string;
  selectedByDefault?: boolean;
  /** A rep known by name only: no login or email, so nothing can reach them. */
  noLogin?: boolean;
};

export type SendReminderPayload = {
  ids: string[];
  message: string;
  viaPush: boolean;
  viaEmail: boolean;
};

const DEFAULT_REMIND_MESSAGE =
  "Your EOD report is missing or late. Please submit it as soon as possible — reach out if you're blocked.";

export function EodSendReminderModal({
  open,
  onClose,
  items,
  onSend,
  defaultMessage = DEFAULT_REMIND_MESSAGE,
}: {
  open: boolean;
  onClose: () => void;
  items: EodAttentionItem[];
  onSend: (payload: SendReminderPayload) => void | Promise<void>;
  defaultMessage?: string;
}) {
  const [selected, setSelected] = React.useState<Record<string, boolean>>({});
  const [message, setMessage] = React.useState(defaultMessage);
  const [viaPush, setViaPush] = React.useState(true);
  const [viaEmail, setViaEmail] = React.useState(true);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    const next: Record<string, boolean> = {};
    for (const item of items) {
      next[item.id] = !item.noLogin && item.selectedByDefault !== false;
    }
    setSelected(next);
    setMessage(defaultMessage);
    setViaPush(true);
    setViaEmail(true);
    setBusy(false);
  }, [open, items, defaultMessage]);

  const selectedIds = items.filter((i) => selected[i.id] && !i.noLogin).map((i) => i.id);
  // One rep can have several missing or late reports: count people, not reports.
  const count = new Set(items.filter((i) => selectedIds.includes(i.id)).map((i) => i.repName)).size;
  const noLogin = new Set(items.filter((i) => i.noLogin).map((i) => i.repName)).size;

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Send Reminder"
      widthClassName="max-w-lg"
      footer={
        <>
          <CloseTextBtn onClick={onClose} />
          <DashboardToolbarButton
            variant="primary"
            disabled={busy || count === 0 || (!viaPush && !viaEmail)}
            onClick={() => {
              void (async () => {
                setBusy(true);
                try {
                  await onSend({
                    ids: selectedIds,
                    message,
                    viaPush,
                    viaEmail,
                  });
                  onClose();
                } finally {
                  setBusy(false);
                }
              })();
            }}
          >
            Send To {count} Rep{count === 1 ? "" : "s"}
          </DashboardToolbarButton>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <p className="mb-2 font-sans text-[12px] uppercase text-[#71717B]">
            These Reps Have A Missing Or Late Report:
          </p>
          <ul className="overflow-hidden rounded-lg border-[0.5px] border-[#27272A]">
            {items.length === 0 ? (
              <li className="px-3.5 py-3 font-sans text-[12px] uppercase text-[#71717B]">
                No missing or late reports
              </li>
            ) : (
              items.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center gap-2.5 border-b-[0.5px] border-[#27272A] px-3.5 py-2.5 last:border-b-0"
                >
                  <button
                    type="button"
                    disabled={item.noLogin}
                    onClick={() =>
                      setSelected((s) => ({ ...s, [item.id]: !s[item.id] }))
                    }
                    className="inline-flex items-center gap-2.5 disabled:opacity-50"
                  >
                    <GreenCheck checked={Boolean(selected[item.id]) && !item.noLogin} />
                    <span className="font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
                      {item.repName}
                    </span>
                  </button>
                  <DashboardBadge
                    variant={item.kind === "missing" ? "error" : "warning"}
                    pill
                  >
                    {item.kind === "missing" ? "Missing" : "Late"}
                  </DashboardBadge>
                  <span className="font-sans text-[12px] uppercase text-[#71717B]">
                    {item.dateLabel} · {item.detail}
                    {item.noLogin ? " · No login, can't be reminded" : ""}
                  </span>
                </li>
              ))
            )}
          </ul>
          {noLogin ? (
            <p className="mt-2 font-sans text-[12px] uppercase text-[#E8C07A]">
              {noLogin} rep{noLogin === 1 ? " has" : "s have"} no login or email in the app, so no reminder can reach them.
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <p className="font-sans text-[12px] uppercase text-[#71717B]">
            Message
          </p>
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={4}
            className="min-h-[96px] w-full rounded-lg border-0 bg-[#18181B] px-3 py-2.5 font-sans text-[13px] uppercase leading-relaxed text-[#E4E4E7] outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            Send Via
          </span>
          <button
            type="button"
            onClick={() => setViaPush((v) => !v)}
            className="inline-flex items-center gap-2 font-sans text-[13px] uppercase text-[#E4E4E7]"
          >
            <GreenCheck checked={viaPush} />
            In-app
          </button>
          <button
            type="button"
            onClick={() => setViaEmail((v) => !v)}
            className="inline-flex items-center gap-2 font-sans text-[13px] uppercase text-[#E4E4E7]"
          >
            <GreenCheck checked={viaEmail} />
            Email
          </button>
        </div>
      </div>
    </DashboardModal>
  );
}

export type RequestDetailPayload = {
  missing: string[];
  note: string;
  dueBackBy: string;
  viaPush: boolean;
  viaEmail: boolean;
};

const MISSING_OPTIONS_FALLBACK: { id: string; label: string }[] = [];
const DUE_OPTIONS_FALLBACK: { value: string; label: string }[] = [];

/** The preset's due moment in yard (Texas) time, whatever the browser's zone. */
function dueIso(key: string) {
  const today = yardTodayYmd();
  const toFriday = (5 - new Date(`${today}T12:00:00Z`).getUTCDay() + 7) % 7 || 7;
  const [days, time]: [number, string] =
    key === "tomorrow-9" ? [1, "09:00"] : key === "tomorrow-17" ? [1, "17:00"] : key === "in-2-days" ? [2, "09:00"] : [toFriday, "17:00"];
  return yardDateTimeToIso(`${addDaysYmd(today, days)}T${time}`);
}

export function EodRequestDetailModal({
  open,
  onClose,
  onSend,
  reportCode,
}: {
  open: boolean;
  onClose: () => void;
  onSend: (payload: RequestDetailPayload) => void | Promise<void>;
  reportCode?: string;
}) {
  const { lookups } = useCrmLookups({ includeLocations: false });
  const missingOptions = (
    lookupOptions(lookups, "eodMissingFields").length
      ? lookupOptions(lookups, "eodMissingFields")
      : MISSING_OPTIONS_FALLBACK.map((o) => ({
          value: o.id,
          label: o.label,
        }))
  ).map((o) => ({ id: o.value, label: o.label }));
  const dueOptions =
    lookupOptions(lookups, "eodDuePresets").length > 0
      ? lookupOptions(lookups, "eodDuePresets")
      : DUE_OPTIONS_FALLBACK;

  const [missing, setMissing] = React.useState<Record<string, boolean>>({});
  const [note, setNote] = React.useState("");
  const [dueKey, setDueKey] = React.useState<string>("");
  const [viaPush, setViaPush] = React.useState(false);
  const [viaEmail, setViaEmail] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setMissing({});
    setNote("");
    setDueKey("");
    setViaPush(false);
    setViaEmail(false);
    setBusy(false);
  }, [open, reportCode]);

  const selectedMissing = missingOptions.filter((o) => missing[o.id]).map(
    (o) => o.id,
  );

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Request More Detail"
      widthClassName="max-w-lg"
      footer={
        <>
          <CloseTextBtn onClick={onClose} />
          <DashboardToolbarButton
            variant="primary"
            disabled={
              busy ||
              selectedMissing.length === 0 ||
              (!viaPush && !viaEmail)
            }
            onClick={() => {
              void (async () => {
                setBusy(true);
                try {
                  await onSend({
                    missing: selectedMissing,
                    note,
                    dueBackBy: dueIso(dueKey),
                    viaPush,
                    viaEmail,
                  });
                  onClose();
                } finally {
                  setBusy(false);
                }
              })();
            }}
          >
            Send Request
          </DashboardToolbarButton>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <p className="mb-2 font-sans text-[12px] uppercase text-[#71717B]">
            What&apos;s Missing?
          </p>
          <ul className="overflow-hidden rounded-lg border-[0.5px] border-[#27272A]">
            {missingOptions.map((opt) => (
              <li key={opt.id} className="border-b-[0.5px] border-[#27272A] last:border-b-0">
                <button
                  type="button"
                  onClick={() =>
                    setMissing((m) => ({ ...m, [opt.id]: !m[opt.id] }))
                  }
                  className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left"
                >
                  <GreenCheck checked={Boolean(missing[opt.id])} />
                  <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
                    {opt.label}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-1.5">
          <p className="font-sans text-[12px] uppercase text-[#71717B]">
            Note To Rep
          </p>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Add context on what you need (optional)"
            className="h-10 w-full rounded-lg border-0 bg-[#18181B] px-3 font-sans text-[13px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#71717B]"
          />
        </div>

        <div className="space-y-1.5">
          <p className="font-sans text-[12px] uppercase text-[#71717B]">
            Due Back By
          </p>
          <div className="relative">
            <select
              value={dueKey}
              onChange={(e) => setDueKey(e.target.value)}
              className="h-10 w-full appearance-none rounded-lg border-0 bg-[#18181B] px-3 pr-8 font-sans text-[13px] uppercase text-[#E4E4E7] outline-none"
            >
              {dueOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[#E4E4E7]">
              ▾
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            Notify Via
          </span>
          <button
            type="button"
            onClick={() => setViaPush((v) => !v)}
            className="inline-flex items-center gap-2 font-sans text-[13px] uppercase text-[#E4E4E7]"
          >
            <GreenCheck checked={viaPush} />
            In-app
          </button>
          <button
            type="button"
            onClick={() => setViaEmail((v) => !v)}
            className="inline-flex items-center gap-2 font-sans text-[13px] uppercase text-[#E4E4E7]"
          >
            <GreenCheck checked={viaEmail} />
            Email
          </button>
        </div>
      </div>
    </DashboardModal>
  );
}
