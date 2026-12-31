"use client";

import * as React from "react";
import { DashboardSelect, personCase } from "@dark-horse-safety/ui";
import { operationsApi, type DispatchTechnicians } from "@/lib/operations-api";
import { toastApiError } from "@/lib/toast";
import { useDebouncedValue } from "@/lib/use-url-search";

const fieldClass =
  "h-10 w-full appearance-none rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] text-[#E4E4E7] outline-none placeholder:text-[#A1A1AA]";

/** Under a list of people: who is in it, and how to find somebody who is not. */
export function PeopleNote({ q, shown, total }: { q: string; shown: number; total: number }) {
  const cut = total > shown ? `Showing ${shown} of ${total}. ${q ? "Type more of the name" : "Search by name"} to find the others.` : null;
  const text = cut ?? (q ? null : "People who do field work. Search to find anybody else who works here.");
  return text ? <span className="font-sans text-[12px] text-[#A1A1AA]">{text}</span> : null;
}

/** The technician field of the dispatch dialogs: the field staff, and everybody else who works here by searching the name. */
export function TechnicianPicker({
  open,
  value,
  name,
  onChange,
}: {
  open: boolean;
  value: string;
  /** Of the person the dialog opened with, who may not be in the list. */
  name?: string | null;
  onChange: (employeeId: string) => void;
}) {
  const [search, setSearch] = React.useState("");
  const q = useDebouncedValue(search.trim());
  const [found, setFound] = React.useState<DispatchTechnicians & { q?: string }>({ items: [], total: 0 });
  const [picked, setPicked] = React.useState<{ value: string; label: string } | null>(null);
  // Closed: the next one starts without the last search.
  if (!open && (search || picked)) {
    setSearch("");
    setPicked(null);
  }

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void operationsApi
      .dispatchTechnicians(q || undefined)
      .then((res) => !cancelled && setFound({ ...res.data, q }))
      .catch((err) => {
        if (cancelled) return;
        // The last list stays, and is no longer "searching".
        setFound((last) => ({ ...last, q }));
        toastApiError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [open, q]);

  // The chosen one stays in the list while another is searched.
  const chosen = picked?.value === value ? picked : value && name ? { value, label: name } : null;
  const list = chosen && !found.items.some((item) => item.value === value) ? [chosen, ...found.items] : found.items;
  return (
    <div className="flex flex-col gap-2">
      <span className="font-sans text-[12px] text-[#A1A1AA]">Technician</span>
      <DashboardSelect
        aria-label="Technician"
        className={fieldClass}
        value={value}
        onSearch={setSearch}
        loading={found.q !== search.trim()}
        emptyMessage="Nobody who works here has that name"
        onChange={(event) => {
          setPicked(list.find((item) => item.value === event.target.value) ?? null);
          onChange(event.target.value);
        }}
      >
        <option value="">Select technician</option>
        {list.map((item) => (
          <option key={item.value} value={item.value}>
            {personCase(item.label)}
          </option>
        ))}
      </DashboardSelect>
      <PeopleNote q={q} shown={found.items.length} total={found.total} />
    </div>
  );
}
