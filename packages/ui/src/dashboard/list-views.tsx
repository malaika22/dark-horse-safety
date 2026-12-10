"use client";

import * as React from "react";
import { cn } from "../lib/cn";
import {
  DashboardTextField,
} from "./form-field";
import {
  DashboardDrawer,
  DashboardMenuPopover,
  DashboardModal,
  type DashboardMenuItem,
} from "./overlay";
import { DashboardToolbarButton } from "./toolbar";

export type DashboardFilterRadioValue = "yes" | "no" | "any";

export interface DashboardListFiltersState {
  field: string;
  type: string;
  status: string;
  msaStatus: string;
  hasOpenJobs: boolean;
  pricing: DashboardFilterRadioValue;
  reqForms: DashboardFilterRadioValue;
  routeRules: DashboardFilterRadioValue;
  assignedReps: string;
}

export const DEFAULT_LIST_FILTERS: DashboardListFiltersState = {
  field: "",
  type: "",
  status: "",
  msaStatus: "",
  hasOpenJobs: false,
  pricing: "any",
  reqForms: "any",
  routeRules: "any",
  assignedReps: "",
};

export interface DashboardFiltersDrawerProps {
  open: boolean;
  onClose: () => void;
  value: DashboardListFiltersState;
  onChange: (next: DashboardListFiltersState) => void;
  onApply: () => void;
  onClearAll: () => void;
  statusOptions?: { value: string; label: string }[];
  msaOptions?: { value: string; label: string }[];
  repOptions?: { value: string; label: string }[];
}

/** Generalized CRM filters drawer matching Figma Filters panel. */
export function DashboardFiltersDrawer({
  open,
  onClose,
  value,
  onChange,
  onApply,
  onClearAll,
  statusOptions = [
    { value: "", label: "Any" },
    { value: "active", label: "Active" },
    { value: "needs-review", label: "Needs review" },
    { value: "offline", label: "Offline" },
  ],
  msaOptions = [
    { value: "", label: "Any" },
    { value: "current", label: "Current" },
    { value: "expiring", label: "Expiring" },
    { value: "expired", label: "Expired" },
  ],
  repOptions = [
    { value: "", label: "Any" },
    { value: "reps-created", label: "Reps created" },
    { value: "all", label: "All reps" },
  ],
}: DashboardFiltersDrawerProps) {
  function patch(partial: Partial<DashboardListFiltersState>) {
    onChange({ ...value, ...partial });
  }

  return (
    <DashboardDrawer
      open={open}
      onClose={onClose}
      title="Filters"
      widthClassName="max-w-[420px]"
      footer={
        <div className="flex items-center justify-between gap-3">
          <DashboardToolbarButton onClick={onClose}>Close</DashboardToolbarButton>
          <div className="flex items-center gap-2">
            <DashboardToolbarButton onClick={onClearAll}>
              Clear all
            </DashboardToolbarButton>
            <DashboardToolbarButton
              variant="primary"
              onClick={() => {
                onApply();
                onClose();
              }}
            >
              Apply
            </DashboardToolbarButton>
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        <FilterRow label="Field">
          <input
            value={value.field}
            onChange={(e) => patch({ field: e.target.value })}
            className={filterControlClass}
            placeholder=""
          />
        </FilterRow>
        <FilterRow label="Type">
          <input
            value={value.type}
            onChange={(e) => patch({ type: e.target.value })}
            className={filterControlClass}
            placeholder=""
          />
        </FilterRow>
        <FilterRow label="Status">
          <FilterSelect
            value={value.status}
            onChange={(status) => patch({ status })}
            options={statusOptions}
          />
        </FilterRow>
        <FilterRow label="Msa status">
          <FilterSelect
            value={value.msaStatus}
            onChange={(msaStatus) => patch({ msaStatus })}
            options={msaOptions}
          />
        </FilterRow>
        <FilterRow label="Has open jobs?">
          <InlineToggle
            checked={value.hasOpenJobs}
            onCheckedChange={(checked) => patch({ hasOpenJobs: checked })}
          />
        </FilterRow>
        <FilterRadioRow
          label="Pricing"
          value={value.pricing}
          onChange={(pricing) => patch({ pricing })}
        />
        <FilterRadioRow
          label="Req. forms"
          value={value.reqForms}
          onChange={(reqForms) => patch({ reqForms })}
        />
        <FilterRadioRow
          label="Route rules"
          value={value.routeRules}
          onChange={(routeRules) => patch({ routeRules })}
        />
        <FilterRow label="Assigned reps">
          <FilterSelect
            value={value.assignedReps}
            onChange={(assignedReps) => patch({ assignedReps })}
            options={repOptions}
          />
        </FilterRow>
      </div>
    </DashboardDrawer>
  );
}

const filterControlClass =
  "h-8 w-full max-w-[200px] rounded-md border-0 bg-[#18181B] px-2.5 font-sans text-[12px] font-normal uppercase leading-none text-[#E4E4E7] outline-none";

function FilterChevronIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M6 9l6 6 6-6"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FilterSelect({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="relative w-full max-w-[200px]">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(filterControlClass, "max-w-none appearance-none pr-8")}
      >
        {options.map((opt) => (
          <option key={opt.value || "__blank"} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-[#E4E4E7]">
        <FilterChevronIcon />
      </span>
    </div>
  );
}

function FilterRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="shrink-0 font-sans text-[12px] font-normal uppercase leading-none text-[#E4E4E7]">
        {label}
      </span>
      <div className="flex min-w-0 flex-1 justify-end">{children}</div>
    </div>
  );
}

function InlineToggle({
  checked,
  onCheckedChange,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "relative h-5 w-9 shrink-0 rounded-full transition-colors",
        checked ? "bg-[#E4E4E7]" : "bg-[#27272A]",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 left-0.5 h-4 w-4 rounded-full transition-transform",
          checked ? "translate-x-4 bg-[#18181B]" : "bg-[#71717B]",
        )}
      />
    </button>
  );
}

function FilterRadioRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: DashboardFilterRadioValue;
  onChange: (value: DashboardFilterRadioValue) => void;
}) {
  const options: DashboardFilterRadioValue[] = ["yes", "no", "any"];
  return (
    <FilterRow label={label}>
      <div className="flex items-center gap-4">
        {options.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => onChange(option)}
            className="inline-flex items-center gap-1.5 font-sans text-[12px] font-normal uppercase leading-none text-[#E4E4E7]"
          >
            <span
              className={cn(
                "inline-flex h-4 w-4 items-center justify-center rounded-full border-[0.5px]",
                value === option ? "border-[#E4E4E7]" : "border-[#71717B]",
              )}
            >
              {value === option ? (
                <span className="h-2 w-2 rounded-full bg-[#E4E4E7]" />
              ) : null}
            </span>
            {option}
          </button>
        ))}
      </div>
    </FilterRow>
  );
}

export interface DashboardSavedView {
  id: string;
  label: string;
  /** Built-in presets — still shown in the list; delete/rename are no-ops. */
  builtin?: boolean;
}

export interface DashboardSaveViewsModalProps {
  open: boolean;
  onClose: () => void;
  views: DashboardSavedView[];
  activeViewId?: string | null;
  onSelectView: (id: string) => void;
  onSaveNewView: () => void;
  onViewAction?: (viewId: string, action: string) => void;
}

function KebabIcon({ className }: { className?: string }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden
      className={className}
    >
      <circle cx="12" cy="5" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <circle cx="12" cy="19" r="1.75" />
    </svg>
  );
}

/** Saved views list modal — Figma Save View panel. */
export function DashboardSaveViewsModal({
  open,
  onClose,
  views,
  activeViewId,
  onSelectView,
  onSaveNewView,
  onViewAction,
}: DashboardSaveViewsModalProps) {
  const [menuFor, setMenuFor] = React.useState<string | null>(null);
  const menuAnchorRef = React.useRef<HTMLButtonElement | null>(null);
  const buttonRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});

  const menuItems: DashboardMenuItem[] = [
    {
      id: "rename",
      label: "Rename",
      onSelect: () => menuFor && onViewAction?.(menuFor, "rename"),
    },
    {
      id: "duplicate",
      label: "Duplicate",
      onSelect: () => menuFor && onViewAction?.(menuFor, "duplicate"),
    },
    {
      id: "share",
      label: "Share",
      onSelect: () => menuFor && onViewAction?.(menuFor, "share"),
    },
    {
      id: "delete",
      label: "Delete",
      destructive: true,
      onSelect: () => menuFor && onViewAction?.(menuFor, "delete"),
    },
  ];

  return (
    <>
      <DashboardModal
        open={open}
        onClose={onClose}
        title="Save view"
        widthClassName="max-w-[420px]"
        footer={
          <>
            <button
              type="button"
              onClick={onClose}
              className="font-sans text-[13px] font-normal uppercase leading-none text-[#71717B] transition-colors hover:text-[#E4E4E7]"
            >
              Cancel
            </button>
            <DashboardToolbarButton
              variant="primary"
              onClick={() => {
                onClose();
                onSaveNewView();
              }}
            >
              Save new view
            </DashboardToolbarButton>
          </>
        }
      >
        <p className="mb-4 font-sans text-[12px] font-normal uppercase leading-none text-[#71717B]">
          Current saved views
        </p>
        {views.length === 0 ? (
          <p className="py-6 text-center font-sans text-[13px] uppercase text-[#71717B]">
            No saved views yet
          </p>
        ) : (
          <ul className="space-y-0">
            {views.map((view) => {
              const active = view.id === activeViewId;
              return (
                <li
                  key={view.id}
                  className="flex items-center gap-2 py-2.5"
                >
                  <button
                    type="button"
                    onClick={() => onSelectView(view.id)}
                    className="inline-flex min-w-0 flex-1 items-center gap-2.5 text-left font-sans text-[13px] font-normal uppercase leading-none text-[#E4E4E7] transition-opacity hover:opacity-80"
                  >
                    <span className="truncate">{view.label}</span>
                    {active ? <CheckGlyph /> : null}
                  </button>
                  <button
                    ref={(node) => {
                      buttonRefs.current[view.id] = node;
                    }}
                    type="button"
                    aria-label={`${view.label} actions`}
                    onClick={(event) => {
                      event.stopPropagation();
                      const node = buttonRefs.current[view.id] ?? null;
                      menuAnchorRef.current = node;
                      setMenuFor((prev) => (prev === view.id ? null : view.id));
                    }}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#71717B] transition-colors hover:bg-white/5 hover:text-[#E4E4E7]"
                  >
                    <KebabIcon />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </DashboardModal>
      <DashboardMenuPopover
        open={Boolean(menuFor)}
        onClose={() => setMenuFor(null)}
        anchorRef={menuAnchorRef}
        items={menuItems}
        className="min-w-[140px]"
      />
    </>
  );
}

export interface DashboardSaveNewViewModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (payload: { name: string; shareWithTeam: boolean }) => void;
  defaultName?: string;
}

/** Save new view name + share toggle modal. */
export function DashboardSaveNewViewModal({
  open,
  onClose,
  onConfirm,
  defaultName = "",
}: DashboardSaveNewViewModalProps) {
  const [name, setName] = React.useState(defaultName);
  const [shareWithTeam, setShareWithTeam] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setName(defaultName);
      setShareWithTeam(false);
    }
  }, [open, defaultName]);

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Save new view"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="font-sans text-[13px] font-normal uppercase leading-none text-[#71717B] transition-colors hover:text-[#E4E4E7]"
          >
            Cancel
          </button>
          <DashboardToolbarButton
            variant="primary"
            onClick={() => {
              onConfirm({ name: name.trim() || "Untitled view", shareWithTeam });
              onClose();
            }}
          >
            Confirm
          </DashboardToolbarButton>
        </>
      }
    >
      <div className="space-y-5">
        <DashboardTextField
          label="Name"
          value={name}
          placeholder="Example view"
          onChange={(e) => setName(e.target.value)}
        />
        <div className="flex items-center justify-between gap-3">
          <span className="font-sans text-[13px] font-normal uppercase leading-none text-[#E4E4E7]">
            Share with team
          </span>
          <InlineToggle
            checked={shareWithTeam}
            onCheckedChange={setShareWithTeam}
          />
        </div>
      </div>
    </DashboardModal>
  );
}

function CheckGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M5 12.5l5 5L19 7"
        stroke="#22C55E"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
