"use client";

import * as React from "react";
import {
  DashboardModal,
  DashboardSelectField,
  DashboardTextAreaField,
  DashboardTextField,
  DashboardToolbarButton,
} from "@dark-horse-safety/ui";
import { focusFirstInvalid } from "@/lib/focus-first-invalid";
import { toastApiError } from "@/lib/toast";

export type SafetyFormField = {
  name: string;
  label: string;
  type?: "text" | "date" | "number" | "textarea" | "select" | "checkbox";
  required?: boolean;
  options?: Array<{ value: string; label: string }>;
  initial?: string;
};

type Values = Record<string, string>;

/** Small create/confirm form used by the safety "New …" buttons. */
export function SafetyFormModal({
  open,
  onClose,
  title,
  fields,
  submitLabel,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  fields: SafetyFormField[];
  submitLabel: string;
  onSubmit: (values: Values) => Promise<unknown>;
}) {
  const blank = React.useCallback(
    () => Object.fromEntries(fields.map((f) => [f.name, f.initial ?? ""])) as Values,
    [fields],
  );
  const [values, setValues] = React.useState<Values>(blank);
  const [busy, setBusy] = React.useState(false);
  const [tried, setTried] = React.useState(false);

  // Start blank next time it opens.
  const close = () => {
    onClose();
    setValues(blank());
    setTried(false);
  };

  const missing = fields.filter((f) => f.required && !values[f.name]?.trim()).map((f) => f.name);
  const set = (name: string, value: string) => setValues((v) => ({ ...v, [name]: value }));

  const submit = async () => {
    setTried(true);
    if (missing.length) return focusFirstInvalid();
    if (busy) return;
    setBusy(true);
    try {
      await onSubmit(values);
      close();
    } catch (error) {
      toastApiError(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <DashboardModal
      open={open}
      onClose={close}
      title={title}
      footer={
        <div className="flex justify-end gap-2">
          <DashboardToolbarButton onClick={close}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void submit()}>
            {busy ? "Saving…" : submitLabel}
          </DashboardToolbarButton>
        </div>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {fields.map((f) => {
          const label = f.required ? `${f.label} *` : f.label;
          const error = tried && missing.includes(f.name) ? `${f.label} is required` : null;
          if (f.type === "checkbox") {
            return (
              <label key={f.name} className="flex items-center gap-2 font-sans text-[12px] uppercase text-[#E4E4E7]">
                <input type="checkbox" checked={values[f.name] === "true"} onChange={(e) => set(f.name, String(e.target.checked))} />
                {f.label}
              </label>
            );
          }
          if (f.type === "select") {
            return (
              <DashboardSelectField key={f.name} label={label} options={f.options ?? []} value={values[f.name]} error={error} onChange={(e) => set(f.name, e.target.value)} />
            );
          }
          if (f.type === "textarea") {
            return (
              <DashboardTextAreaField key={f.name} label={label} value={values[f.name]} error={error} onChange={(e) => set(f.name, e.target.value)} />
            );
          }
          return (
            <DashboardTextField
              key={f.name}
              label={label}
              type={f.type ?? "text"}
              min={f.type === "number" ? 0 : undefined}
              value={values[f.name]}
              error={error}
              onChange={(e) => set(f.name, e.target.value)}
            />
          );
        })}
        <button type="submit" hidden />
      </form>
    </DashboardModal>
  );
}
