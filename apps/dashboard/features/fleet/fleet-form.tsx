"use client";

import * as React from "react";
import { DashboardDateInput, DashboardField, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { crmApi } from "@/lib/crm-api";

/** What the server said about each field; `{}` when the error is about something else. */
export const fieldErrors = (err: unknown): Record<string, string> =>
  err instanceof ApiError && err.details ? Object.fromEntries(Object.entries(err.details).map(([field, [first]]) => [field, first ?? "Check this field"])) : {};

/** A fleet form's page: title, what it is about, its panels, what went wrong, and the buttons. */
export function FleetForm({ title, about, error, buttons, children }: { title: string; about?: React.ReactNode; error?: string | null; buttons: React.ReactNode; children: React.ReactNode }) {
  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <div>
        <h1 className="font-sans text-[18px] font-[590] text-[#E4E4E7] md:text-[22px]">{title}</h1>
        {about ? <div className="mt-1 font-sans text-[13px] leading-5 text-[#A1A1AA]">{about}</div> : null}
      </div>
      {children}
      {error ? <p role="alert" className="font-sans text-[14px] leading-5 text-[#FF6467]">{error}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">{buttons}</div>
    </div>
  );
}

export const FORM_GRID = "grid gap-4 md:grid-cols-3";

export function DateField({ label, value, onChange, error, hint, max }: { label: string; value: string; onChange: (value: string) => void; error?: string | null; hint?: string; max?: string }) {
  return (
    <DashboardField label={label}>
      <DashboardDateInput
        aria-label={label}
        aria-invalid={Boolean(error)}
        className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] text-[#E4E4E7]"
        value={value}
        max={max}
        onChange={(event) => onChange(event.target.value)}
      />
      {error ? <span className="font-sans text-[12px] text-[#FF6467]">{error}</span> : hint ? <span className="font-sans text-[12px] text-[#A1A1AA]">{hint}</span> : null}
    </DashboardField>
  );
}

/** Picks a file, uploads it, and gives its address. */
export function UploadButton({ label, accept, folder, onDone, onError }: { label: string; accept?: string; folder: string; onDone: (file: { name: string; url: string }) => void; onError: (message: string) => void }) {
  const ref = React.useRef<HTMLInputElement>(null);
  const [busy, setBusy] = React.useState(false);

  async function upload(file: File) {
    setBusy(true);
    try {
      const contentBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      onDone({ name: file.name, url: (await crmApi.uploadFile({ folder, fileName: file.name, mimeType: file.type, contentBase64 })).data.url });
    } catch (err) {
      onError(err instanceof Error ? err.message : "The file could not be uploaded");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <DashboardToolbarButton disabled={busy} onClick={() => ref.current?.click()}>{busy ? "Uploading" : label}</DashboardToolbarButton>
      <input
        ref={ref}
        type="file"
        accept={accept}
        aria-label={label}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void upload(file);
        }}
      />
    </>
  );
}
