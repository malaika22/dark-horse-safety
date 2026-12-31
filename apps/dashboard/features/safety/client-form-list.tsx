"use client";

import { DashboardPanel, DashboardSearchInput, DashboardToolbarButton, sentenceCase } from "@dark-horse-safety/ui";
import { FilterChoice, RecordLoad } from "@/features/records/record-list";
import { RecordEmpty, RecordLink } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import type { ClientForm } from "@/lib/safety-api";
import { useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { TableSkeleton } from "@/features/loading/skeletons";
import { clientFormName, filedFormsHref } from "./filed-form-words";

const DEFAULTS = { area: "" };
const count = (n: number) => n.toLocaleString("en-US");

const COLUMNS: RecordColumn<ClientForm>[] = [
  { id: "name", header: "Form", cell: ({ name }) => clientFormName(name) },
  { id: "area", header: "Area", className: "w-[150px]", cell: ({ category }) => sentenceCase(category) },
  { id: "last", header: "Last filed", className: "w-[140px]", cell: ({ last }) => (last ? formatYardDate(last) : null) },
  { id: "count", header: "Filed", align: "right", className: "w-[110px]", cell: (form) => count(form.count) },
  {
    id: "open",
    header: "In Filed forms",
    align: "right",
    className: "w-[140px]",
    cell: ({ kind, name, filed }) => (kind && filed ? <RecordLink href={filedFormsHref(kind, name)}>{count(filed)}</RecordLink> : null),
  },
];

/** Every form the client used in GoCanvas before this app, by name. */
export function ClientFormList({ forms, error, onRetry }: { forms?: ClientForm[]; error: string | null; onRetry: () => void }) {
  const [q, setQ] = useUrlSearch();
  const [{ area }, setUrl] = useUrlParams(DEFAULTS);
  if (!forms) {
    return (
      <DashboardPanel className="p-4">
        <RecordLoad what="the client's old forms" error={error} onRetry={onRetry} skeleton={<TableSkeleton what="the client's old forms" cols={COLUMNS.length} bare />} />
      </DashboardPanel>
    );
  }
  if (!forms.length) return <RecordEmpty title="No old forms on file" why="The client's forms from before this app have not been loaded here." />;

  const asked = q.trim().toLowerCase();
  const found = forms.filter(({ name }) => `${name}\n${clientFormName(name)}`.toLowerCase().includes(asked));
  const shown = found.filter(({ category }) => !area || category === area);
  const areas = [...new Set(forms.map(({ category }) => category))].sort().map((value) => ({ value, label: value, n: found.filter(({ category }) => category === value).length }));
  const clear = () => {
    setQ("");
    setUrl({ area: "" });
  };
  return (
    <>
      <p className="max-w-3xl font-sans text-[14px] leading-5 text-[#A1A1AA]">
        The forms the client used in GoCanvas before this app. They are history: nobody can fill them in again, and they are not on the phones. Vendor purchase orders are in{" "}
        <RecordLink href="/operations/purchase-orders">Operations, Purchase orders</RecordLink>.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput containerClassName="w-full flex-none sm:w-[260px]" aria-label="Search form name" placeholder="Search form name" value={q} onChange={(event) => setQ(event.target.value)} />
        <FilterChoice label="Area" all="All areas" value={area} choices={areas} words={sentenceCase} onChange={(next) => setUrl({ area: next })} />
        {asked || area ? <DashboardToolbarButton onClick={clear}>Clear filters</DashboardToolbarButton> : null}
      </div>
      {shown.length ? (
        <DashboardPanel className="p-4">
          <RecordTable label="The client's old forms" columns={COLUMNS} rows={shown} getKey={(form) => form.id} />
        </DashboardPanel>
      ) : (
        <RecordEmpty title="No old form matches" why="No form name fits the search and the area together." action={{ label: "Clear filters", onClick: clear }} />
      )}
    </>
  );
}
