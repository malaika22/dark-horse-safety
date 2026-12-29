"use client";

import * as React from "react";
import {
  DashboardSelect,
  DashboardToolbarButton,
  Dialog,
  DialogContent,
  DialogTitle,
  DashboardInput,
} from "@dark-horse-safety/ui";

export type CrmPickOption = { value: string; label: string; hint?: string };

/**
 * Shared dark-shell picker for copy-to-customer / copy-to-location / test job type.
 */
export function CrmPickModal({
  open,
  title,
  label = "Select",
  options,
  confirmLabel = "Confirm",
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  label?: string;
  options: CrmPickOption[];
  confirmLabel?: string;
  onClose: () => void;
  onConfirm: (value: string) => void | Promise<void>;
}) {
  const [value, setValue] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setValue("");
    setBusy(false);
  }, [open, options]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="w-[min(92vw,400px)] bg-[#0D0D0D] p-5">
        <DialogTitle className="font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
          {title}
        </DialogTitle>
        <label className="mt-4 block space-y-1.5">
          <span className="font-sans text-[12px] uppercase text-[#71717B] readable:text-[#A1A1AA]">
            {label}
          </span>
          <DashboardSelect
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="h-10 w-full rounded-md border-0 bg-[#18181B] px-3 font-sans text-[13px] uppercase readable:normal-case text-[#E4E4E7] outline-none"
          >
            <option value="">
              {options.length === 0 ? "No options" : "Select…"}
            </option>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.hint ? `${o.label} · ${o.hint}` : o.label}
              </option>
            ))}
          </DashboardSelect>
        </label>
        <div className="mt-5 flex justify-end gap-2">
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton
            variant="primary"
            disabled={!value || busy}
            onClick={() => {
              if (!value) return;
              void (async () => {
                setBusy(true);
                try {
                  await onConfirm(value);
                  onClose();
                } finally {
                  setBusy(false);
                }
              })();
            }}
          >
            {confirmLabel}
          </DashboardToolbarButton>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function CrmHistoryModal({
  open,
  title,
  events,
  onClose,
}: {
  open: boolean;
  title: string;
  events: { id: string; at: string; label: string; detail?: string }[];
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="flex max-h-[80vh] w-[min(92vw,440px)] flex-col overflow-hidden bg-[#0D0D0D]">
        <div className="flex items-center justify-between border-b-[0.5px] border-[#27272A] px-5 py-4">
          <DialogTitle className="font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
            {title}
          </DialogTitle>
          <DashboardToolbarButton onClick={onClose}>Close</DashboardToolbarButton>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {events.length === 0 ? (
            <p className="font-sans text-[13px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
              No history events
            </p>
          ) : (
            events.map((ev) => (
              <div
                key={ev.id}
                className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2.5"
              >
                <p className="font-sans text-[13px] font-normal uppercase readable:normal-case text-[#E4E4E7]">
                  {ev.label}
                </p>
                {ev.detail ? (
                  <p className="mt-1 font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]">
                    {ev.detail}
                  </p>
                ) : null}
                <p className="mt-1.5 font-sans text-[12px] uppercase readable:normal-case tabular-nums text-[#71717B] readable:text-[#A1A1AA]">
                  {ev.at}
                </p>
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Confirm / cancel dialog matching CRM dark shell (replaces window.confirm).
 */
export function CrmConfirmModal({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  destructive = false,
  busy = false,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
}) {
  const [pending, setPending] = React.useState(false);

  React.useEffect(() => {
    if (open) setPending(false);
  }, [open]);

  const loading = busy || pending;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="w-[min(92vw,400px)] bg-[#0D0D0D] p-5">
        <DialogTitle className="font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
          {title}
        </DialogTitle>
        {description ? (
          <p className="mt-3 font-sans text-[13px] leading-relaxed tracking-[-0.01em] text-[#71717B] readable:text-[#A1A1AA]">
            {description}
          </p>
        ) : null}
        <div className="mt-5 flex justify-end gap-2">
          <DashboardToolbarButton onClick={onClose} disabled={loading}>
            {cancelLabel}
          </DashboardToolbarButton>
          {destructive ? (
            <button
              type="button"
              disabled={loading}
              onClick={() => {
                void (async () => {
                  setPending(true);
                  try {
                    await onConfirm();
                  } finally {
                    setPending(false);
                  }
                })();
              }}
              className="btn-base inline-flex shrink-0 items-center justify-center rounded-lg bg-[#B42318] px-3 font-sans text-[13px] font-normal uppercase readable:normal-case text-[#E4E4E7] transition-colors hover:bg-[#912018] disabled:opacity-50"
            >
              {confirmLabel}
            </button>
          ) : (
            <DashboardToolbarButton
              variant="primary"
              disabled={loading}
              onClick={() => {
                void (async () => {
                  setPending(true);
                  try {
                    await onConfirm();
                  } finally {
                    setPending(false);
                  }
                })();
              }}
            >
              {confirmLabel}
            </DashboardToolbarButton>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function CrmPromptFieldsModal({
  open,
  title,
  fields,
  confirmLabel = "Run test",
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  fields: {
    key: string;
    label: string;
    placeholder?: string;
    defaultValue?: string;
    /** Input type, e.g. "date". */
    type?: string;
  }[];
  confirmLabel?: string;
  onClose: () => void;
  onConfirm: (values: Record<string, string>) => void | Promise<void>;
}) {
  const [values, setValues] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    const next: Record<string, string> = {};
    for (const f of fields) next[f.key] = f.defaultValue ?? "";
    setValues(next);
    setBusy(false);
  }, [open, fields]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="w-[min(92vw,400px)] bg-[#0D0D0D] p-5">
        <DialogTitle className="font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
          {title}
        </DialogTitle>
        <div className="mt-4 space-y-3">
          {fields.map((f) => (
            <label key={f.key} className="block space-y-1.5">
              <span className="font-sans text-[12px] uppercase text-[#71717B] readable:text-[#A1A1AA]">
                {f.label}
              </span>
              <DashboardInput
                type={f.type}
                value={values[f.key] ?? ""}
                placeholder={f.placeholder}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, [f.key]: e.target.value }))
                }
                className="h-10 w-full rounded-md border-0 bg-[#18181B] px-3 font-sans text-[13px] uppercase readable:normal-case text-[#E4E4E7] outline-none"
              />
            </label>
          ))}
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton
            variant="primary"
            disabled={busy}
            onClick={() => {
              void (async () => {
                setBusy(true);
                try {
                  await onConfirm(values);
                  onClose();
                } finally {
                  setBusy(false);
                }
              })();
            }}
          >
            {confirmLabel}
          </DashboardToolbarButton>
        </div>
      </DialogContent>
    </Dialog>
  );
}
