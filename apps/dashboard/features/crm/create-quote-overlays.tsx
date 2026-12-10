"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { cn, useScrollLock } from "@dark-horse-safety/ui";

const fieldClass =
  "h-10 w-full appearance-none rounded-lg border-0 bg-[#18181B] px-3 font-sans text-[13px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#3F3F46]";

function CloseX({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="Close"
      onClick={onClick}
      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#71717B] transition-colors hover:bg-[#27272A] hover:text-[#E4E4E7]"
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
        <path
          d="M6 6l12 12M18 6L6 18"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
      </svg>
    </button>
  );
}

function useModalLock(open: boolean, onClose: () => void) {
  useScrollLock(open);
  React.useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
}

function WarnIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 3 2 20h20L12 3Z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M12 10v4M12 17.5v.5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

export type JobPackageOption = {
  id: string;
  label: string;
  hint: string;
  items: string[];
};

/** Live job packages are passed from Create Quote (customer pricing rules). */
export const QUOTE_JOB_PACKAGES: JobPackageOption[] = [];

export function JobTemplatePickerModal({
  open,
  packages,
  onClose,
  onSelect,
}: {
  open: boolean;
  packages?: JobPackageOption[];
  onClose: () => void;
  onSelect: (pkg: JobPackageOption) => void;
}) {
  useModalLock(open, onClose);
  const list = packages ?? [];
  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[96]">
      <button
        type="button"
        aria-label="Close backdrop"
        className="absolute inset-0 bg-black/60"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Pick job template"
        className="absolute left-1/2 top-1/2 w-[min(92vw,440px)] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-lg border-[0.5px] border-[#27272A] bg-[#09090B] shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b-[0.5px] border-[#27272A] px-5 py-4">
          <div>
            <h2 className="font-sans text-[15px] font-[590] uppercase text-[#E4E4E7]">
              Pick Job Template
            </h2>
            <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
              Apply package line items to this quote
            </p>
          </div>
          <CloseX onClick={onClose} />
        </div>
        <div className="max-h-[70vh] space-y-1 overflow-y-auto p-2">
          {list.length === 0 ? (
            <p className="px-4 py-6 font-sans text-[12px] uppercase text-[#71717B]">
              Select a customer with active pricing rules to load live packages.
            </p>
          ) : (
            list.map((pkg) => (
              <button
                key={pkg.id}
                type="button"
                onClick={() => {
                  onSelect(pkg);
                  onClose();
                }}
                className="w-full rounded-lg px-4 py-3.5 text-left transition-colors hover:bg-white/[0.04]"
              >
                <p className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">
                  {pkg.label}
                </p>
                <p className="mt-1 font-sans text-[12px] uppercase leading-relaxed text-[#71717B]">
                  {pkg.hint}
                </p>
              </button>
            ))
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export type CustomItemDraft = {
  name: string;
  description: string;
  qty: string;
  rate: string;
};

export function AddCustomItemModal({
  open,
  mode = "create",
  initial,
  onClose,
  onSubmit,
}: {
  open: boolean;
  mode?: "create" | "edit";
  initial?: Partial<CustomItemDraft> | null;
  onClose: () => void;
  onSubmit: (draft: CustomItemDraft) => void;
}) {
  useModalLock(open, onClose);
  const [name, setName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [qty, setQty] = React.useState("");
  const [rate, setRate] = React.useState("");

  React.useEffect(() => {
    if (!open) return;
    setName(initial?.name ?? "");
    setDescription(initial?.description ?? "");
    setQty(initial?.qty ?? "");
    setRate(initial?.rate ?? "");
  }, [open, initial]);

  if (!open || typeof document === "undefined") return null;

  const canSubmit = Boolean(name.trim() && qty.trim() && rate.trim());

  return createPortal(
    <div className="fixed inset-0 z-[96]">
      <button
        type="button"
        aria-label="Close backdrop"
        className="absolute inset-0 bg-black/60"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={mode === "edit" ? "Edit line item" : "Add custom item"}
        className="absolute left-1/2 top-1/2 w-[min(92vw,480px)] -translate-x-1/2 -translate-y-1/2 rounded-lg border-[0.5px] border-[#27272A] bg-[#09090B] p-5 shadow-2xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-sans text-[15px] font-[590] uppercase text-[#E4E4E7]">
              {mode === "edit" ? "Edit Line Item" : "Add Custom Item"}
            </h2>
            {mode === "create" ? (
              <p className="mt-1.5 font-sans text-[12px] uppercase text-[#71717B]">
                Not in the service catalogue
              </p>
            ) : null}
          </div>
          <CloseX onClick={onClose} />
        </div>

        <div className="mt-5 space-y-4">
          <label className="block space-y-1.5">
            <span className="font-sans text-[12px] uppercase text-[#71717B]">
              Item Name<span className="text-[#FF4D4D]">*</span>
            </span>
            <input
              className={fieldClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="E.g. Mobilization Fee"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="font-sans text-[12px] uppercase text-[#71717B]">
              Description
            </span>
            <input
              className={fieldClass}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Add a short description (shown on the quote)"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1.5">
              <span className="font-sans text-[12px] uppercase text-[#71717B]">
                Qty<span className="text-[#FF4D4D]">*</span>
              </span>
              <input
                className={fieldClass}
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                placeholder="1"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="font-sans text-[12px] uppercase text-[#71717B]">
                Rate<span className="text-[#FF4D4D]">*</span>
              </span>
              <input
                className={fieldClass}
                value={rate}
                onChange={(e) => setRate(e.target.value)}
                placeholder="$0.00"
              />
            </label>
          </div>
        </div>

        {mode === "create" ? (
          <div
            className={cn(
              "mt-4 flex items-start gap-2 rounded-lg border-[0.5px] border-[#E8C47C]/35 bg-[#E8C47C]/10 px-3 py-2.5 text-[#E8C47C]",
            )}
          >
            <span className="mt-0.5 shrink-0">
              <WarnIcon />
            </span>
            <p className="font-sans text-[12px] uppercase leading-relaxed">
              This item will be tagged Custom. It won&apos;t match automatically
              during billing reconciliation.
            </p>
          </div>
        ) : null}

        <div className="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[#18181B] px-4 py-2.5 font-sans text-[13px] font-normal uppercase text-[#E4E4E7] hover:bg-[#27272A]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => {
              onSubmit({
                name: name.trim(),
                description: description.trim(),
                qty: qty.trim(),
                rate: rate.trim(),
              });
              onClose();
            }}
            className="rounded-lg bg-[#E4E4E7] px-4 py-2.5 font-sans text-[13px] font-[590] uppercase text-[#0D0D0D] transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {mode === "edit" ? "Save" : "Add Item"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
