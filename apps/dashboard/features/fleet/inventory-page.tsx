"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardSelect,
  DashboardBadge,
  DashboardDataTable,
  DashboardExportMenu,
  DashboardListToolbar,
  DashboardMenuPopover,
  DashboardModal,
  DashboardRowActionMenu,
  DashboardSearchInput,
  DashboardSortMenu,
  DashboardToolbarButton,
  DashboardToolbarIcons,
  type DashboardDataTableColumn,
  type DashboardSortDirection,
} from "@dark-horse-safety/ui";
import { fleetApi, type FleetInventoryLine } from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { downloadCsv, fleetBadgeTone } from "./fleet-ui";
import { useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { useSession } from "@/features/app-shell/session-context";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { FigureRow, onlyFilter } from "@/features/records/figures";
import { ListSkeleton } from "@/features/loading/skeletons";

const field =
  "h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase text-[#E4E4E7] outline-none";

const SORTS = [
  { id: "status", label: "Status (out first)" },
  { id: "item", label: "Item" },
  { id: "location", label: "Location" },
  { id: "updated", label: "Last counted" },
  { id: "qty", label: "Qty on hand" },
];
const STATUSES = ["OUT", "CRITICAL", "LOW", "STOCKED"];

// View, filters and sort live in the URL, so refresh and Back from a truck keep them.
const LIST_DEFAULTS = { view: "item", status: "", place: "", sort: "status", dir: "asc" };

type Line = FleetInventoryLine & { locations: number };

function rank(status: string) {
  const i = STATUSES.indexOf(status);
  return i < 0 ? STATUSES.length : i;
}

/** Same rule as the API (trucks.snapshot inventoryStatus): no minimum set means only OUT or STOCKED. */
function statusOf(qty: number, minimum: number | null) {
  if (qty <= 0) return "OUT";
  if (minimum != null && minimum > 0 && qty < minimum) return qty / minimum <= 0.3 ? "CRITICAL" : "LOW";
  return "STOCKED";
}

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

export function InventoryPage() {
  const router = useRouter();
  const addRef = React.useRef<HTMLButtonElement>(null);
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const { askConfirm, dialogs } = useCrmDialogs();
  const [loading, setLoading] = React.useState(true);
  const [lines, setLines] = React.useState<FleetInventoryLine[]>([]);
  const [places, setPlaces] = React.useState<Array<{ id: string; name: string; kind: string }>>([]);
  const [q, setQ] = useUrlSearch();
  const [params, setParams] = useUrlParams(LIST_DEFAULTS);
  const view = params.view === "location" ? "location" : "item";
  const { status, place } = params;
  const sortField = params.sort;
  const sortDirection: DashboardSortDirection = params.dir === "desc" ? "desc" : "asc";
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [addOpen, setAddOpen] = React.useState(false);
  const [adjust, setAdjust] = React.useState<FleetInventoryLine | null>(null);
  const [qty, setQty] = React.useState("");
  const blankDraft = { placeId: "", item: "", sku: "", qty: "", minimum: "", unit: "", vendor: "" };
  const [draft, setDraft] = React.useState(blankDraft);

  const load = React.useCallback(async () => {
    const res = await fleetApi.listInventory();
    setLines(res.data.items);
    setPlaces(res.data.places);
  }, []);

  React.useEffect(() => {
    void load()
      .catch(toastApiError)
      .finally(() => setLoading(false));
  }, [load]);

  const query = q.trim().toLowerCase();
  const filtered = lines.filter((line) => {
    const blob = `${line.item} ${line.sku} ${line.place} ${line.countNote ?? ""}`.toLowerCase();
    if (query && !blob.includes(query)) return false;
    if (place && line.place !== place) return false;
    return true;
  });

  // Status filters the grouped rows so it matches the badge shown on each row.
  const grouped: Line[] = (
    view === "location"
      ? filtered.map((line) => ({ ...line, locations: 1 }))
      : Object.values(
          filtered.reduce<Record<string, Line>>((acc, line) => {
            const key = (line.sku || line.item).toUpperCase();
            const current = acc[key];
            if (!current) {
              acc[key] = { ...line, locations: 1 };
              return acc;
            }
            current.qty += line.qty;
            // A total minimum only means something when every location has one.
            current.minimum = current.minimum != null && line.minimum != null ? current.minimum + line.minimum : null;
            current.docs += line.docs;
            current.locations += 1;
            current.place = `${current.locations} LOCATIONS`;
            if (current.unit !== line.unit) current.unit = "";
            current.countNote = null;
            // The group was last counted when its most recent line was.
            if (line.countedAt && (!current.countedAt || line.countedAt > current.countedAt)) current.countedAt = line.countedAt;
            current.status = statusOf(current.qty, current.minimum);
            current.statusTone = current.status === "OUT" || current.status === "CRITICAL" ? "danger" : current.status === "LOW" ? "warning" : "success";
            return acc;
          }, {}),
        )
  ).filter((row) => !status || row.status === status);

  grouped.sort((a, b) => {
    const dir = sortDirection === "asc" ? 1 : -1;
    const by =
      sortField === "status"
        ? rank(a.status) - rank(b.status)
        : sortField === "location"
          ? a.locations - b.locations || a.place.localeCompare(b.place)
          : sortField === "updated"
            ? String(a.countedAt ?? "").localeCompare(String(b.countedAt ?? ""))
            : sortField === "qty"
              ? a.qty - b.qty
              : 0;
    // Unique tie-break so rows keep their order between refreshes.
    return by * dir || a.item.localeCompare(b.item) || a.place.localeCompare(b.place) || a.id.localeCompare(b.id);
  });

  // KPI tiles count item types the way the By item table shows them (all locations together).
  const typeStatus = Object.values(
    lines.reduce<Record<string, { name: string; qty: number; minimum: number | null }>>((acc, line) => {
      const key = (line.sku || line.item).toUpperCase();
      const current = acc[key];
      if (!current) acc[key] = { name: line.item, qty: line.qty, minimum: line.minimum };
      else {
        current.qty += line.qty;
        current.minimum = current.minimum != null && line.minimum != null ? current.minimum + line.minimum : null;
      }
      return acc;
    }, {}),
  ).map((row) => ({ name: row.name, status: statusOf(row.qty, row.minimum) }));
  const low = typeStatus.filter((row) => row.status === "LOW" || row.status === "CRITICAL");
  const out = typeStatus.filter((row) => row.status === "OUT");
  // They count items, so they open the list by item.
  const only = onlyFilter({ view: LIST_DEFAULTS.view, status: "", place: "" }, params, q, (next) => {
    setParams(next);
    setQ("");
  });
  const truckLines = lines.filter((line) => line.kind === "TRUCK");
  const yardLines = lines.filter((line) => line.kind !== "TRUCK");
  const noMinimum = lines.filter((line) => line.minimum == null).length;
  const filterCount = [status, place].filter(Boolean).length;

  const placeHref = (row: Line) =>
    row.locations > 1 ? undefined : row.kind === "TRUCK" ? `/fleet/trucks/${row.placeId}` : `/fleet/trucks/locations/${row.placeId}`;

  async function stopTracking(row: Line) {
    const ok = await askConfirm({
      title: `Stop tracking ${row.item} on ${row.place}?`,
      description: "It leaves this list and the truck's readiness score. The change is kept in the truck's audit log.",
      confirmLabel: "Stop tracking",
      destructive: true,
    });
    if (!ok) return;
    try {
      await fleetApi.updateTruckInventory(row.placeId, row.id, { tracked: false });
      await load();
      toastSuccess(`${row.item} is no longer tracked on ${row.place}`);
    } catch (err) {
      toastApiError(err);
    }
  }

  const columns: DashboardDataTableColumn<Line>[] = [
    {
      id: "item",
      header: "Item",
      cell: (row) => (
        <div>
          <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">{row.item}</p>
          <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">{row.vendor || ""}</p>
        </div>
      ),
    },
    { id: "sku", header: "SKU", cell: (row) => row.sku || "—" },
    ...(view === "item"
      ? [
          {
            id: "location",
            header: "Location",
            cell: (row: Line) => (row.locations > 1 ? `${row.locations} LOCATIONS` : row.place),
          },
        ]
      : []),
    {
      id: "qty",
      header: "On hand",
      cell: (row) => (
        <div>
          <p>{`${row.qty}${row.unit ? ` ${row.unit}` : ""}`}</p>
          {row.countNote ? <p className="font-sans text-[12px] normal-case text-[#A1A1AA]">Form: “{row.countNote}”</p> : null}
        </div>
      ),
    },
    { id: "min", header: "Minimum", cell: (row) => (row.minimum == null ? "Not set" : `MIN ${row.minimum}`) },
    {
      id: "status",
      header: "Status",
      cell: (row) => <DashboardBadge variant={fleetBadgeTone(row.statusTone)}>{row.status}</DashboardBadge>,
    },
    {
      id: "counted",
      // The truck's latest consumables checklist; the truck page's "asset register count" is a different form.
      header: "Last counted",
      cell: (row) => (row.countedAt ? formatYardDate(row.countedAt.slice(0, 10)) : "—"),
    },
    { id: "docs", header: "Docs", cell: (row) => (row.docs ? `${row.docs} DOCS` : "—") },
    {
      id: "actions",
      header: "",
      cell: (row) =>
        row.locations > 1 || !canManage ? null : (
          <DashboardRowActionMenu
            items={[
              {
                id: "adjust",
                label: "Adjust count",
                onSelect: () => {
                  setAdjust(row);
                  setQty(String(row.qty));
                },
              },
              { id: "stop", label: "Stop tracking", destructive: true, onSelect: () => void stopTracking(row) },
            ]}
          />
        ),
    },
  ];

  async function addItem() {
    const qtyValue = wholeOrNull(draft.qty);
    const minimum = wholeOrNull(draft.minimum);
    if (!draft.placeId || !draft.item.trim() || qtyValue == null || Number.isNaN(qtyValue) || Number.isNaN(minimum)) {
      toastApiError(new Error("Pick a location, name the item and enter whole-number quantities (minimum is optional)"));
      return;
    }
    try {
      await fleetApi.addTruckInventory(draft.placeId, {
        item: draft.item.trim(),
        sku: draft.sku.trim() || undefined,
        qty: qtyValue,
        minimum,
        unit: draft.unit.trim() || undefined,
        preferredVendor: draft.vendor.trim() || undefined,
      });
      setAddOpen(false);
      setDraft(blankDraft);
      toastSuccess("Item added");
      await load();
    } catch (error) {
      toastApiError(error);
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
      const qtyValue = wholeOrNull(get(at.qty));
      const minimum = wholeOrNull(get(at.minimum));
      if (!match) skipped.push(`line ${line}: unknown location "${get(at.place)}"`);
      else if (!get(at.item)) skipped.push(`line ${line}: no item`);
      else if (qtyValue == null || Number.isNaN(qtyValue) || Number.isNaN(minimum)) skipped.push(`line ${line}: qty / minimum must be whole numbers`);
      else plan.push({ placeId: match.id, place: match.name, item: get(at.item), sku: get(at.sku) || undefined, qty: qtyValue, minimum });
    });
    const ok = await askConfirm({
      title: `Import ${plan.length} inventory line${plan.length === 1 ? "" : "s"}?`,
      description: [
        "Columns: place, item, sku, qty, minimum (minimum may be blank).",
        skipped.length ? `Skipped ${skipped.length}: ${skipped.slice(0, 8).join(" · ")}${skipped.length > 8 ? " …" : ""}` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      confirmLabel: "Import",
    });
    if (!ok || !plan.length) return;
    let added = 0;
    const failed: string[] = [];
    for (const row of plan) {
      try {
        await fleetApi.addTruckInventory(row.placeId, { item: row.item, sku: row.sku, qty: row.qty, minimum: row.minimum });
        added += 1;
      } catch {
        failed.push(`${row.place} ${row.item}`);
      }
    }
    toastSuccess(`${added} line${added === 1 ? "" : "s"} imported${failed.length ? `, ${failed.length} failed (${failed.slice(0, 3).join(", ")})` : ""}`);
    await load();
  }

  if (loading) return <ListSkeleton what="the inventory" className="space-y-4 bg-shell p-5" heading tiles={5} filters={5} cols={columns.length} />;

  const locationGroups =
    view === "location"
      ? Object.entries(
          grouped.reduce<Record<string, Line[]>>((acc, line) => {
            (acc[line.place] ??= []).push(line);
            return acc;
          }, {}),
        ).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
      : [];
  const emptyMessage =
    lines.length === 0
      ? "No consumables are recorded yet."
      : `No items match ${query ? `“${q.trim()}”` : "these filters"}.`;

  return (
    <div className="space-y-4 bg-shell p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-sans text-[18px] font-semibold uppercase tracking-wide text-[#E4E4E7]">
            Inventory / consumables
          </h1>
          <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
            {typeStatus.length} item types · {lines.length} stock lines
          </p>
        </div>
        {canManage ? (
          <>
            <DashboardToolbarButton ref={addRef} onClick={() => setMenuOpen((open) => !open)}>
              Add item
            </DashboardToolbarButton>
            <DashboardMenuPopover
              open={menuOpen}
              onClose={() => setMenuOpen(false)}
              anchorRef={addRef}
              items={[
                { id: "single", label: "Add single item", onSelect: () => { setDraft(blankDraft); setAddOpen(true); } },
                {
                  id: "csv",
                  label: "Import items (CSV)",
                  hint: "Columns: place, item, sku, qty, minimum",
                  onSelect: () => document.getElementById("inventory-csv")?.click(),
                },
              ]}
            />
            <input
              id="inventory-csv"
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                void file.text().then(importCsv).catch(toastApiError);
              }}
            />
          </>
        ) : null}
      </div>

      <FigureRow
        figures={[
          { label: "All items", value: String(typeStatus.length), note: `${lines.length} stock lines · ${noMinimum} no min`, ...only({}) },
          { kind: "problem", label: "Low stock", value: String(low.length), note: low.slice(0, 2).map((row) => row.name).join(" · ") || "None (needs a minimum)", tone: "act" },
          { kind: "stopped", label: "Out", value: String(out.length), note: out.slice(0, 2).map((row) => row.name).join(" · ") || "None", tone: "act", ...only({ status: "OUT" }) },
          { kind: "truck", label: "In trucks", value: String(truckLines.length), note: `Lines on ${new Set(truckLines.map((line) => line.placeId)).size} trucks` },
          { kind: "site", label: "In yard", value: String(yardLines.length), note: `Lines at ${new Set(yardLines.map((line) => line.placeId)).size} locations` },
        ]}
      />

      <DashboardListToolbar
        search={
          <DashboardSearchInput
            placeholder="Search item, SKU, location…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        }
        filters={
          <>
            <DashboardToolbarButton
              leftIcon={<DashboardToolbarIcons.Filter className="shrink-0" />}
              onClick={() => setFiltersOpen(true)}
            >
              {filterCount ? `Filter · ${filterCount}` : "Filter"}
            </DashboardToolbarButton>
            <DashboardToolbarButton variant={view === "item" ? "primary" : "glass"} onClick={() => setParams({ view: "item" })}>
              By item
            </DashboardToolbarButton>
            <DashboardToolbarButton variant={view === "location" ? "primary" : "glass"} onClick={() => setParams({ view: "location" })}>
              By location
            </DashboardToolbarButton>
          </>
        }
        actions={
          <>
            <DashboardSortMenu
              options={SORTS}
              field={sortField}
              direction={sortDirection}
              onFieldChange={(next) => setParams({ sort: next })}
              onDirectionChange={(next) => setParams({ dir: next })}
              showDirectionInTrigger={false}
            />
            <DashboardExportMenu
              items={[
                {
                  id: "csv",
                  label: "Export current view · CSV",
                  onSelect: () =>
                    downloadCsv(
                      "inventory.csv",
                      ["item", "sku", "location", "qty", "unit", "minimum", "status", "last counted", "form note"],
                      grouped.map((row) => [row.item, row.sku, row.place, row.qty, row.unit, row.minimum ?? "", row.status, row.countedAt?.slice(0, 10) ?? "", row.countNote ?? ""]),
                    ),
                },
              ]}
            />
          </>
        }
      />

      {view === "item" ? (
        <DashboardDataTable
          columns={columns}
          rows={grouped}
          getRowId={(row) => `${row.placeId}-${row.id}`}
          emptyMessage={emptyMessage}
          rowHref={placeHref}
          onRowClick={(row) => {
            const href = placeHref(row);
            if (href) router.push(href);
          }}
        />
      ) : locationGroups.length === 0 ? (
        <p className="py-10 text-center font-sans text-[13px] uppercase text-[#A1A1AA]">{emptyMessage}</p>
      ) : (
        <div className="space-y-4">
          {locationGroups.map(([name, rows]) => (
            <section key={name} className="space-y-2">
              <h2 className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                {name} · {rows.length} {rows.length === 1 ? "LINE" : "LINES"}
              </h2>
              <DashboardDataTable
                columns={columns}
                rows={rows}
                getRowId={(row) => `${row.placeId}-${row.id}`}
                rowHref={placeHref}
                onRowClick={(row) => {
                  const href = placeHref(row);
                  if (href) router.push(href);
                }}
              />
            </section>
          ))}
        </div>
      )}

      <DashboardModal
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title="Filters"
        footer={
          <DashboardToolbarButton disabled={!filterCount} onClick={() => setParams({ status: "", place: "" })}>
            Reset filters
          </DashboardToolbarButton>
        }
      >
        <div className="space-y-3">
          <label className="block space-y-1">
            <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">Status</span>
            <DashboardSelect className={field} value={status} onChange={(e) => setParams({ status: e.target.value })}>
              <option value="">ANY</option>
              {STATUSES.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </DashboardSelect>
          </label>
          <label className="block space-y-1">
            <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">Location</span>
            <DashboardSelect className={field} value={place} onChange={(e) => setParams({ place: e.target.value })}>
              <option value="">ANY</option>
              {[...new Set(lines.map((line) => line.place))]
                .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
                .map((name) => (
                  <option key={name}>{name}</option>
                ))}
            </DashboardSelect>
          </label>
        </div>
      </DashboardModal>

      <DashboardModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add item"
        footer={
          <>
            <DashboardToolbarButton onClick={() => setAddOpen(false)}>Cancel</DashboardToolbarButton>
            <DashboardToolbarButton variant="primary" onClick={() => void addItem()}>Save item</DashboardToolbarButton>
          </>
        }
      >
        <div className="grid gap-3">
          <Labeled label="Location *">
            <DashboardSelect className={field} value={draft.placeId} onChange={(e) => setDraft({ ...draft, placeId: e.target.value })}>
              <option value="">Select location</option>
              {places.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </DashboardSelect>
          </Labeled>
          <Labeled label="Item *">
            <input className={field} value={draft.item} onChange={(e) => setDraft({ ...draft, item: e.target.value })} />
          </Labeled>
          <Labeled label="SKU">
            <input className={field} value={draft.sku} onChange={(e) => setDraft({ ...draft, sku: e.target.value })} />
          </Labeled>
          <Labeled label="Qty on hand *">
            <input className={field} type="number" min={0} step={1} value={draft.qty} onChange={(e) => setDraft({ ...draft, qty: e.target.value })} />
          </Labeled>
          <Labeled label="Minimum (optional)">
            <input className={field} type="number" min={0} step={1} value={draft.minimum} onChange={(e) => setDraft({ ...draft, minimum: e.target.value })} />
          </Labeled>
          <Labeled label="Unit">
            <input className={field} placeholder="EA, ROLLS, LBS…" value={draft.unit} onChange={(e) => setDraft({ ...draft, unit: e.target.value })} />
          </Labeled>
          <Labeled label="Preferred vendor">
            <input className={field} value={draft.vendor} onChange={(e) => setDraft({ ...draft, vendor: e.target.value })} />
          </Labeled>
        </div>
      </DashboardModal>

      <DashboardModal
        open={Boolean(adjust)}
        onClose={() => setAdjust(null)}
        title={adjust ? `Adjust count · ${adjust.item} · ${adjust.place}` : "Adjust count"}
        footer={
          <>
            <DashboardToolbarButton onClick={() => setAdjust(null)}>Cancel</DashboardToolbarButton>
            <DashboardToolbarButton
              variant="primary"
              onClick={() => {
                if (!adjust) return;
                const next = wholeOrNull(qty);
                // A typo must not save 0.
                if (next == null || Number.isNaN(next)) {
                  toastApiError(new Error("Enter a whole number"));
                  return;
                }
                void fleetApi
                  .updateTruckInventory(adjust.placeId, adjust.id, { qty: next })
                  .then(load)
                  .then(() => {
                    setAdjust(null);
                    toastSuccess("Count updated");
                  })
                  .catch(toastApiError);
              }}
            >
              Save count
            </DashboardToolbarButton>
          </>
        }
      >
        <Labeled label={`On hand now${adjust ? ` (was ${adjust.qty}${adjust.unit ? ` ${adjust.unit}` : ""})` : ""}`}>
          <input className={field} type="number" min={0} step={1} value={qty} onChange={(e) => setQty(e.target.value)} />
        </Labeled>
      </DashboardModal>
      {dialogs}
    </div>
  );
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">{label}</span>
      {children}
    </label>
  );
}
