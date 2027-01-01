"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardExportMenu,
  DashboardMenuPopover,
  DashboardModal,
  DashboardPagination,
  DashboardRowActionMenu,
  DashboardSearchInput,
  DashboardSelectField,
  DashboardTextField,
  DashboardToolbarButton,
  cn,
  personCase,
  sentenceCase,
} from "@dark-horse-safety/ui";
import { fleetApi, type FleetInventoryLine } from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDate } from "@/lib/yard-time";
import { useDebouncedValue, useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";
import { useCanManage } from "@/features/app-shell/managers-only";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { ListSkeleton } from "@/features/loading/skeletons";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { FigureRow, type Figure } from "@/features/records/figures";
import { FilterChip, FilterChoice, RecordSelect, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordLink } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { downloadCsv, everyPage } from "./fleet-ui";

/** `show`: the figure on top that is pressed. */
const FILTERS = { truck: "", item: "", show: "", year: "" };
const URL_DEFAULTS = { ...FILTERS, sort: "item", page: "1", pageSize: "25" };
const SORTS = [
  { value: "item", label: "By item" },
  { value: "truck", label: "By truck" },
  { value: "checked", label: "Checked longest ago" },
];

const quiet = "text-[#A1A1AA]";
const count = (n: number) => n.toLocaleString("en-US");

/** The crews' form asks yes or no; the office writes a number. */
function onTruck(line: FleetInventoryLine) {
  const counted = line.formCount || !line.formHref;
  if (!line.qty) return "No";
  return counted ? `${count(line.qty)}${line.unit ? ` ${line.unit.toLowerCase()}` : ""}` : "Yes";
}
function noteOf(line: FleetInventoryLine) {
  if (line.formCount) return `The form said ${line.formCount.note ? `“${line.formCount.note}”` : line.formCount.qty ? "yes" : "no"}`;
  return line.countNote;
}
const placeHref = (line: FleetInventoryLine) => (line.kind === "TRUCK" ? `/fleet/trucks/${line.placeId}?tab=stock` : `/fleet/trucks/locations/${line.placeId}`);

const COLUMNS: RecordColumn<FleetInventoryLine>[] = [
  { id: "item", header: "Item", cell: (line) => sentenceCase(line.item) },
  { id: "truck", header: "Truck", className: "w-[120px]", cell: (line) => line.place },
  {
    id: "has",
    header: "On the truck?",
    className: "w-[130px]",
    cell: (line) => (
      <>
        <span className={line.qty ? undefined : "text-[#FFB900]"}>{onTruck(line)}</span>
        {line.minimum != null ? <span className={cn("block", quiet)}>At least {line.minimum}</span> : null}
      </>
    ),
  },
  { id: "note", header: "Note", className: "w-[190px]", cell: (line) => noteOf(line) },
  { id: "checked", header: "Last checked", className: "w-[130px]", cell: (line) => (line.countedAt ? formatYardDate(line.countedAt.slice(0, 10)) : <span className={quiet}>Never</span>) },
  {
    id: "person",
    header: "Checked by",
    className: "w-[170px]",
    cell: (line) => (line.countedBy ? <RecordLink href={line.person?.id && `/hr/employees/${line.person.id}`}>{personCase(line.countedBy)}</RecordLink> : <span className={quiet}>Not written down</span>),
  },
  { id: "form", header: "Form", className: "w-[130px]", cell: (line) => (line.formHref ? <RecordLink href={line.formHref}>{line.formNumber}</RecordLink> : <span className={quiet}>Entered in the office</span>) },
];

/** Splits CSV text into rows, honouring quoted fields ("a, b" and "" escapes). */
function parseCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

function wholeOrNull(value: string | undefined) {
  if (value == null || value.trim() === "") return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : Number.NaN;
}

const LOADING = <ListSkeleton what="truck stock" look="records" heading tiles={3} filters={5} cols={COLUMNS.length + 1} />;

/** Fleet, Truck stock: what the crews said is on each truck, on which form, and what the office counted since. */
export function InventoryPage() {
  useRememberListUrl();
  // The first render may still read the previous page's URL: wait for this page's filters.
  return useUrlReady() ? <StockList /> : LOADING;
}

function StockList() {
  const router = useRouter();
  const canManage = useCanManage();
  const { askConfirm, dialogs } = useCrmDialogs();
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const [typed, setTyped] = useUrlSearch();
  const q = useDebouncedValue(typed.trim());
  const addRef = React.useRef<HTMLButtonElement>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [adding, setAdding] = React.useState(false);
  const [counting, setCounting] = React.useState<FleetInventoryLine | null>(null);

  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const sort = SORTS.some(({ value }) => value === url.sort) ? url.sort : URL_DEFAULTS.sort;
  const asked = { q, truck: url.truck, item: url.item, show: url.show, year: url.year };
  const narrowed = Object.values(asked).some(Boolean);
  const list = useRecordData(JSON.stringify([asked, sort, page, pageSize]), () => fleetApi.listStock({ ...asked, sort, page, pageSize }));
  const filter = (patch: Partial<typeof FILTERS>) => setUrl({ ...patch, page: "1" });
  const clear = () => {
    setTyped("");
    filter(FILTERS);
  };

  if (!list.data) {
    return (
      <OpsDetailStateGate loading={!list.error} skeleton={LOADING} error={list.error ?? undefined} onRetry={list.reload}>
        {null}
      </OpsDetailStateGate>
    );
  }
  const { items, total, choices, places } = list.data;

  /** Every figure is a filter, and shows the number of lines it gives. */
  const figure = (show: string, look: Pick<Figure, "kind" | "label" | "about" | "tone">) => {
    const n = choices.show.find(({ value }) => value === (show || "TRACKED"))?.n ?? 0;
    const on = url.show === show;
    return n || on || !show ? { ...look, value: count(n), on, onPick: () => filter({ show: on ? "" : show }) } : null;
  };

  async function track(line: FleetInventoryLine, tracked: boolean) {
    if (
      !tracked &&
      !(await askConfirm({
        title: `Stop tracking ${sentenceCase(line.item)} on ${line.place}?`,
        description: "It leaves this list and no longer counts for the truck. What was counted is kept, and you can track it again.",
        confirmLabel: "Stop tracking",
        destructive: true,
      }))
    )
      return;
    try {
      await fleetApi.updateTruckInventory(line.placeId, line.id, { tracked });
      toastSuccess(`${sentenceCase(line.item)} is ${tracked ? "tracked again" : "no longer tracked"} on ${line.place}`);
      list.reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function importCsv(text: string) {
    const rows = parseCsv(text);
    const header = rows[0]?.map((cell) => cell.toLowerCase()) ?? [];
    const hasHeader = header.includes("item");
    const col = (name: string, fallback: number) => (hasHeader ? header.indexOf(name) : fallback);
    const at = { place: col("place", 0), item: col("item", 1), sku: col("sku", 2), qty: col("qty", 3), minimum: col("minimum", 4) };
    const plan: Array<{ placeId: string; place: string; item: string; sku?: string; qty: number; minimum: number | null }> = [];
    const skipped: string[] = [];
    (hasHeader ? rows.slice(1) : rows).forEach((row, i) => {
      const line = i + (hasHeader ? 2 : 1);
      const get = (index: number) => (index >= 0 ? row[index] ?? "" : "");
      const match = places.find((entry) => entry.name.toUpperCase() === get(at.place).toUpperCase());
      const qty = wholeOrNull(get(at.qty));
      const minimum = wholeOrNull(get(at.minimum));
      if (!match) skipped.push(`line ${line}: no truck or yard is called "${get(at.place)}"`);
      else if (!get(at.item)) skipped.push(`line ${line}: no item`);
      else if (qty == null || Number.isNaN(qty) || Number.isNaN(minimum)) skipped.push(`line ${line}: the amounts must be whole numbers`);
      else plan.push({ placeId: match.id, place: match.name, item: get(at.item), sku: get(at.sku) || undefined, qty, minimum });
    });
    const ok = await askConfirm({
      title: plan.length ? `Import ${plan.length} ${plan.length === 1 ? "line" : "lines"}?` : "Nothing in this file can be imported",
      description: [
        "Columns: place, item, sku, qty, minimum. Sku and minimum may be empty.",
        skipped.length ? `Skipped ${skipped.length}: ${skipped.slice(0, 8).join("; ")}${skipped.length > 8 ? " and more" : ""}` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      confirmLabel: plan.length ? "Import" : "Close",
    });
    if (!ok || !plan.length) return;
    const failed: string[] = [];
    for (const row of plan) {
      try {
        await fleetApi.addTruckInventory(row.placeId, { item: row.item, sku: row.sku, qty: row.qty, minimum: row.minimum });
      } catch {
        failed.push(`${row.place} ${row.item}`);
      }
    }
    const added = plan.length - failed.length;
    if (added) toastSuccess(`${added} ${added === 1 ? "line" : "lines"} imported`);
    if (failed.length) toastApiError(new Error(`${failed.length} not imported: ${failed.slice(0, 3).join(", ")}${failed.length > 3 ? " and more" : ""}`));
    list.reload();
  }

  const exportAll = () =>
    everyPage((next) => fleetApi.listStock({ ...asked, sort, page: next, pageSize: 100 })).then(
      (lines) =>
        downloadCsv(
          "truck-stock.csv",
          ["Item", "Truck", "On the truck", "Note", "Minimum", "Last checked", "Checked by", "Form", "Sku", "Vendor"],
          lines.map((line) => [sentenceCase(line.item), line.place, onTruck(line), noteOf(line), line.minimum, line.countedAt?.slice(0, 10), line.countedBy && personCase(line.countedBy), line.formNumber, line.sku, line.vendor]),
        ),
      toastApiError,
    );

  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-sans text-[18px] font-[590] text-[#E4E4E7] md:text-[22px]">Truck stock</h1>
          <p className={cn("mt-1 font-sans text-[13px] leading-5", quiet)}>What the crews marked on their truck inventory forms, and what the office counted since.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DashboardExportMenu items={[{ id: "csv", label: `Export these ${count(total)} lines (CSV)`, onSelect: () => void exportAll() }]} />
          {canManage ? (
            <>
              <DashboardToolbarButton ref={addRef} variant="primary" onClick={() => setMenuOpen((open) => !open)}>Add item</DashboardToolbarButton>
              <DashboardMenuPopover
                open={menuOpen}
                onClose={() => setMenuOpen(false)}
                anchorRef={addRef}
                items={[
                  { id: "single", label: "Add one item", onSelect: () => setAdding(true) },
                  { id: "csv", label: "Import items (CSV)", hint: "Columns: place, item, sku, qty, minimum", onSelect: () => fileRef.current?.click() },
                ]}
              />
              <input
                ref={fileRef}
                type="file"
                accept=".csv,text/csv"
                aria-label="Items to import (CSV)"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void file.text().then(importCsv).catch(toastApiError);
                }}
              />
            </>
          ) : null}
        </div>
      </div>

      <FigureRow
        figures={[
          figure("", { label: "All lines" }),
          figure("ON", { kind: "done", label: "On the truck", about: "Marked yes, or counted" }),
          figure("OFF", { kind: "problem", label: "Not on the truck", about: "Marked no, or counted as none", tone: "act" }),
          figure("LOW", { kind: "waiting", label: "Below its minimum", about: "Only lines that have a minimum", tone: "act" }),
          figure("UNTRACKED", { kind: "paused", label: "No longer tracked" }),
        ]}
      />

      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          containerClassName="w-full flex-none sm:w-[260px]"
          aria-label="Search item, truck, person or form"
          placeholder="Search item, truck, person or form"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            if (page !== 1) setUrl({ page: "1" });
          }}
        />
        <FilterChoice label="Truck" all="All trucks" value={url.truck} choices={choices.truck} words={(name) => name} onChange={(truck) => filter({ truck })} />
        <FilterChoice label="Item" all="All items" value={url.item} choices={choices.item} words={sentenceCase} onChange={(item) => filter({ item })} />
        <FilterChoice label="Year checked" all="Checked any year" value={url.year} choices={[...choices.year].reverse()} words={(year) => (year === "NONE" ? "Never checked" : `Checked in ${year}`)} onChange={(year) => filter({ year })} />
        <RecordSelect label="Sort" value={sort} onChange={(next) => setUrl({ sort: next, page: "1" })} options={SORTS} />
        {narrowed ? <FilterChip on={false} onClick={clear}>Clear all filters</FilterChip> : null}
      </div>

      {total && !items.length ? (
        <RecordEmpty title="Nothing on this page" action={{ label: "First page", onClick: () => setUrl({ page: "1" }) }} />
      ) : items.length ? (
        <>
          <div aria-busy={list.busy} className={cn("overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 pt-3 transition-opacity sm:px-2 sm:pt-2", list.busy && "pointer-events-none opacity-50")}>
            <RecordTable
              label="Truck stock"
              className="sm:min-w-[1040px]"
              columns={COLUMNS}
              rows={items}
              getKey={(line) => `${line.placeId}-${line.id}`}
              rowHref={placeHref}
              menu={(line) => (
                <DashboardRowActionMenu
                  items={[
                    ...(canManage && line.tracked ? [{ id: "count", label: "Update the count", onSelect: () => setCounting(line) }] : []),
                    { id: "open", label: line.kind === "TRUCK" ? "Open truck" : "Open yard", onSelect: () => router.push(placeHref(line)) },
                    ...(line.formHref ? [{ id: "form", label: "Open the form", onSelect: () => router.push(line.formHref!) }] : []),
                    ...(canManage
                      ? [line.tracked ? { id: "stop", label: "Stop tracking", destructive: true, onSelect: () => void track(line, false) } : { id: "resume", label: "Track it again", onSelect: () => void track(line, true) }]
                      : []),
                  ]}
                />
              )}
            />
          </div>
          <DashboardPagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={(next) => setUrl({ page: String(next) })}
            onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
          />
        </>
      ) : narrowed ? (
        <RecordEmpty title="No line matches" why={q ? `Nothing found for “${q}” with these filters.` : "No line matches these filters together."} action={{ label: "Clear all filters", onClick: clear }} />
      ) : (
        <RecordEmpty title="No truck stock yet" why="Items show here once a truck inventory form lists them, or somebody adds them." />
      )}

      {adding ? (
        <AddItem
          places={places}
          names={choices.item.map(({ label }) => sentenceCase(label))}
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            list.reload();
          }}
        />
      ) : null}
      {counting ? (
        <UpdateCount
          line={counting}
          onClose={() => setCounting(null)}
          onDone={() => {
            setCounting(null);
            list.reload();
          }}
        />
      ) : null}
      {dialogs}
    </div>
  );
}

const NUMBER = { type: "number", min: 0, step: 1, inputMode: "numeric" } as const;

/** A dialog that saves, and keeps what was typed when saving fails. */
function SaveDialog({ title, label, onClose, save, children }: { title: string; label: string; onClose: () => void; save: () => Promise<void>; children: React.ReactNode }) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <DashboardModal
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton
            variant="primary"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError(null);
              save().catch((err: unknown) => {
                setError(err instanceof Error ? err.message : "That did not work");
                setBusy(false);
              });
            }}
          >
            {label}
          </DashboardToolbarButton>
        </>
      }
    >
      <div className="space-y-4">
        {children}
        {error ? <p role="alert" className="font-sans text-[13px] leading-5 text-[#FF6467]">{error}</p> : null}
      </div>
    </DashboardModal>
  );
}

function AddItem({ places, names, onClose, onDone }: { places: Array<{ id: string; name: string }>; names: string[]; onClose: () => void; onDone: () => void }) {
  const [form, setForm] = React.useState({ placeId: "", item: "", qty: "", minimum: "", unit: "" });
  const namesId = React.useId();
  const field = (key: keyof typeof form) => ({ value: form[key], onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [key]: event.target.value }) });
  return (
    <SaveDialog
      title="Add item"
      label="Add item"
      onClose={onClose}
      save={async () => {
        const qty = wholeOrNull(form.qty);
        const minimum = wholeOrNull(form.minimum);
        if (!form.placeId) throw new Error("Pick the truck or yard");
        if (!form.item.trim()) throw new Error("Enter the item's name");
        if (qty == null || Number.isNaN(qty)) throw new Error("Enter how many there are, as a whole number");
        if (Number.isNaN(minimum)) throw new Error("Enter a whole number for the minimum, or leave it empty");
        await fleetApi.addTruckInventory(form.placeId, { item: form.item.trim(), qty, minimum, unit: form.unit.trim() || undefined });
        toastSuccess(`${form.item.trim()} added`);
        onDone();
      }}
    >
      <DashboardSelectField label="Truck or yard" placeholder="Pick one" options={places.map(({ id, name }) => ({ value: id, label: name }))} {...field("placeId")} />
      <DashboardTextField label="Item" list={namesId} {...field("item")} />
      <datalist id={namesId}>{names.map((name) => <option key={name} value={name} />)}</datalist>
      <DashboardTextField label="How many" {...NUMBER} {...field("qty")} />
      <DashboardTextField label="Counted in (optional)" placeholder="Each, rolls, pounds" {...field("unit")} />
      <DashboardTextField label="Minimum (optional)" hint="Below this it shows as low" {...NUMBER} {...field("minimum")} />
    </SaveDialog>
  );
}

function UpdateCount({ line, onClose, onDone }: { line: FleetInventoryLine; onClose: () => void; onDone: () => void }) {
  const [qty, setQty] = React.useState("");
  const said = line.formCount ? noteOf(line) : line.formHref ? `The form said ${line.countNote ? `“${line.countNote}”` : line.qty ? "yes" : "no"}` : null;
  return (
    <SaveDialog
      title="Update the count"
      label="Save count"
      onClose={onClose}
      save={async () => {
        const next = wholeOrNull(qty);
        // A typo must not save 0.
        if (next == null || Number.isNaN(next)) throw new Error("Enter a whole number");
        await fleetApi.updateTruckInventory(line.placeId, line.id, { qty: next });
        toastSuccess("Count saved");
        onDone();
      }}
    >
      <p className="font-sans text-[14px] leading-5 text-[#E4E4E7]">{sentenceCase(line.item)} on {line.place}</p>
      {said ? <p className={cn("font-sans text-[13px] leading-5", quiet)}>{said}. That answer stays on the line, next to your count.</p> : null}
      <DashboardTextField label="How many are there now?" {...NUMBER} value={qty} onChange={(event) => setQty(event.target.value)} />
    </SaveDialog>
  );
}
