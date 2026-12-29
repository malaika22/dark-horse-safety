"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardSelect,
  DashboardExportMenu,
  DashboardMenuPopover,
  DashboardSearchInput,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  cn,
  Dialog,
  DialogContent,
  DialogTitle,
} from "@dark-horse-safety/ui";
import { fleetApi, type FleetPlaceCard } from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { PageLoader } from "@/features/loading/brand-loader";
import { downloadCsv } from "./fleet-ui";
import { useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { useSession } from "@/features/app-shell/session-context";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";

type Tab = "TRUCKS" | "LOCATIONS" | "ALL";
type Sort = "READINESS" | "NAME" | "TECH";

// Tab, filters (comma list) and sort live in the URL, so refresh and Back from a truck keep the view.
const LIST_DEFAULTS = { tab: "ALL", filters: "", sort: "READINESS" };

const FILTERS = [
  { id: "READY", label: "Ready" },
  { id: "NEEDS_REVIEW", label: "Need review" },
  { id: "REPAIRS", label: "Has open repairs" },
  { id: "CALIB", label: "Expired calib" },
  { id: "BAY", label: "In repair bay" },
  { id: "ACTIVE", label: "Active" },
  { id: "AT_CAPACITY", label: "At capacity" },
] as const;

function matches(card: FleetPlaceCard, filter: string) {
  if (filter === "READY" || filter === "ACTIVE" || filter === "AT_CAPACITY") return card.status === filter;
  if (filter === "NEEDS_REVIEW") return card.status === "NEED_REVIEW";
  if (filter === "REPAIRS") return card.repairs > 0;
  if (filter === "CALIB") return card.calibExpired > 0;
  if (filter === "BAY") return /BAY|REPAIR/i.test(card.name) || card.status === "IN_REPAIR";
  return true;
}

function barColor(readiness: number) {
  if (readiness < 75) return "bg-[#E06A7A]";
  if (readiness < 90) return "bg-[#C9A227]";
  return "bg-[#3DDC97]";
}

export function TrucksPage() {
  const router = useRouter();
  const [loading, setLoading] = React.useState(true);
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const { askConfirm, dialogs } = useCrmDialogs();
  const [params, setParams] = useUrlParams(LIST_DEFAULTS);
  const tab = (["TRUCKS", "LOCATIONS", "ALL"].includes(params.tab) ? params.tab : "ALL") as Tab;
  const setTab = (next: Tab) => setParams({ tab: next });
  const filters = params.filters ? params.filters.split(",").filter(Boolean) : [];
  const setFilters = (update: (current: string[]) => string[]) => setParams({ filters: update(filters).join(",") });
  const sort = (["READINESS", "NAME", "TECH"].includes(params.sort) ? params.sort : "READINESS") as Sort;
  const setSort = (next: Sort) => setParams({ sort: next });
  const [q, setQ] = useUrlSearch();
  const [cards, setCards] = React.useState<FleetPlaceCard[]>([]);
  const [cells, setCells] = React.useState<Array<{ title: string; value: string; meta?: string; filterKey?: string }>>([]);
  const [employees, setEmployees] = React.useState<Array<{ id: string; name: string; assignedTruck: string | null }>>([]);
  const [limit, setLimit] = React.useState(6);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [assignOpen, setAssignOpen] = React.useState(false);
  const [truckName, setTruckName] = React.useState("");
  const [employeeId, setEmployeeId] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [sortOpen, setSortOpen] = React.useState(false);
  const addMenuRef = React.useRef<HTMLButtonElement>(null);
  const sortRef = React.useRef<HTMLButtonElement>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fleetApi.trucksOverview();
      setCards(res.data.cards);
      setCells(res.data.cells);
      setEmployees(res.data.employees);
    } catch (err) {
      toastApiError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const visible = cards.filter((card) => {
    if (tab === "TRUCKS" && card.kind !== "TRUCK") return false;
    if (tab === "LOCATIONS" && card.kind !== "LOCATION") return false;
    if (filters.length && !filters.every((filter) => matches(card, filter))) return false;
    const query = q.trim().toLowerCase();
    if (!query) return true;
    // Same text the card prints, "Unassigned" included.
    return [card.name, card.driver ?? card.site ?? "Unassigned", card.unit, card.site]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(query));
  });
  // Sort the whole list first, then show the first `limit`.
  visible.sort((a, b) => {
    if (sort === "NAME") return a.name.localeCompare(b.name);
    if (sort === "TECH") return (a.driver ?? "").localeCompare(b.driver ?? "") || a.name.localeCompare(b.name);
    return (a.readiness ?? 101) - (b.readiness ?? 101) || a.name.localeCompare(b.name);
  });
  const shown = visible.slice(0, limit);
  const truckNames = cards.filter((card) => card.kind === "TRUCK").map((card) => card.name);

  async function importCsv(text: string) {
    const plan: Array<{ truck: string; employee: { id: string; name: string } }> = [];
    const skipped: string[] = [];
    for (const line of text.split(/\r?\n/).map((row) => row.trim()).filter(Boolean)) {
      const [truck, person] = line.split(",").map((part) => part.trim().replace(/^"|"$/g, ""));
      if (!truck || !person || (/truck/i.test(truck) && /tech|driver|employee/i.test(person))) continue;
      // Exact names only: a partial match could pick the wrong driver.
      const people = employees.filter((row) => row.name.toLowerCase() === person.toLowerCase());
      const known = truckNames.find((name) => name.toLowerCase() === truck.toLowerCase());
      if (!known) skipped.push(`${truck}: not a fleet truck`);
      else if (people.length !== 1) skipped.push(`${truck}: ${people.length ? "more than one" : "no"} active employee named ${person}`);
      else plan.push({ truck: known, employee: people[0] });
    }
    const ok = await askConfirm({
      title: `Assign ${plan.length} truck${plan.length === 1 ? "" : "s"}?`,
      description: [
        plan.map((row) => `${row.truck} → ${row.employee.name}`).join(" · ") || "Nothing to import.",
        skipped.length ? `Skipped ${skipped.length}: ${skipped.join(" · ")}` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      confirmLabel: "Import",
    });
    if (!ok || !plan.length) return;
    for (const row of plan) await fleetApi.assignTruck(row.employee.id, row.truck);
    toastSuccess(`${plan.length} truck assignment${plan.length === 1 ? "" : "s"} imported`);
    await load();
  }

  async function assign() {
    if (!employeeId || !truckName.trim()) {
      toastApiError(new Error("Choose a truck and a driver"));
      return;
    }
    setBusy(true);
    try {
      const res = await fleetApi.assignTruck(employeeId, truckName.trim());
      toastSuccess(res.data.message);
      setAssignOpen(false);
      setTruckName("");
      await load();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  if (loading && cards.length === 0) {
    return (
      <PageLoader label="Loading trucks" />
    );
  }

  return (
    <div className="space-y-5 bg-[#09090B] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-sans text-[18px] font-[590] uppercase text-[#E4E4E7] md:text-[22px]">
          Trucks & Locations
        </h1>
        <div className="flex gap-2">
          <DashboardExportMenu
            items={[{ id: "csv", label: "Export current view · CSV", onSelect: () => downloadCsv("trucks.csv", ["Name", "Unit", "Driver", "Readiness", "Assets", "Repairs", "Status"], visible.map((card) => [card.name, card.unit, card.driver, card.readiness, card.assets, card.repairs, card.statusLabel])) }]}
          />
          {canManage ? (
          <div className="relative">
            <DashboardToolbarButton ref={addMenuRef} variant="primary" onClick={() => setMenuOpen((open) => !open)}>
              Add Truck / Location
            </DashboardToolbarButton>
            <DashboardMenuPopover
              open={menuOpen}
              onClose={() => setMenuOpen(false)}
              anchorRef={addMenuRef}
              className="w-52"
              items={[
                { id: "truck", label: "Assign driver to truck", onSelect: () => { setTruckName(""); setEmployeeId(""); setAssignOpen(true); } },
                { id: "location", label: "Add Location", onSelect: () => router.push("/fleet/trucks/locations/new") },
                { id: "import", label: "Import driver assignments (CSV)", onSelect: () => fileRef.current?.click() },
              ]}
            />
          </div>
          ) : null}
        </div>
      </div>

      <DashboardStatGrid>
        <DashboardStatRow columns={5} className="xl:grid-cols-6">
          {cells.map((cell) => {
            const key = cell.filterKey;
            const stat = <DashboardStatCell title={cell.title} value={cell.value} meta={cell.meta} />;
            // Only cells with a filter are buttons.
            if (!key) return <div key={cell.title}>{stat}</div>;
            return (
              <button
                key={cell.title}
                type="button"
                className="text-left"
                onClick={() =>
                  setParams({
                    tab: "TRUCKS",
                    filters: filters.includes(key) ? filters.filter((item) => item !== key).join(",") : key,
                  })
                }
              >
                {stat}
              </button>
            );
          })}
        </DashboardStatRow>
      </DashboardStatGrid>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border-[0.5px] border-[#27272A] p-0.5">
          {(["TRUCKS", "LOCATIONS", "ALL"] as const).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => {
                setTab(item);
                setLimit(6);
              }}
              className={cn(
                "rounded-md px-3 py-1.5 font-sans text-[12px] uppercase",
                tab === item ? "bg-[#E4E4E7] text-[#111]" : "text-[#71717B]",
              )}
            >
              {item}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            className="font-sans text-[12px] uppercase text-[#8EB4FF]"
            onClick={() => router.push("/fleet/trucks/locations")}
          >
            Location register
          </button>
          <div className="relative">
            <button ref={sortRef} type="button" className="font-sans text-[12px] uppercase text-[#71717B]" onClick={() => setSortOpen((open) => !open)}>
              Sort · {sort === "READINESS" ? "readiness lowest first" : sort === "NAME" ? "truck number" : "technician"}
            </button>
            <DashboardMenuPopover
              open={sortOpen}
              onClose={() => setSortOpen(false)}
              anchorRef={sortRef}
              className="w-56"
              items={(
                [
                  ["READINESS", "Readiness lowest first"],
                  ["NAME", "Truck number"],
                  ["TECH", "Technician"],
                ] as const
              ).map(([key, label]) => ({ id: key, label, onSelect: () => setSort(key) }))}
            />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-[220px] flex-1 sm:max-w-sm">
          <DashboardSearchInput
            placeholder="Search truck #, unit # or tech"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        {FILTERS.map((filter) => {
          const on = filters.includes(filter.id);
          return (
            <button
              key={filter.id}
              type="button"
              onClick={() =>
                setFilters((current) =>
                  on ? current.filter((item) => item !== filter.id) : [...current, filter.id],
                )
              }
              className={cn(
                "rounded-full border-[0.5px] px-3 py-1 font-sans text-[12px] uppercase",
                on ? "border-[#E4E4E7] text-[#E4E4E7]" : "border-[#27272A] text-[#71717B]",
              )}
            >
              {filter.label}
              {on ? " ×" : ""}
            </button>
          );
        })}
        {filters.length ? (
          <button
            type="button"
            className="font-sans text-[12px] uppercase text-[#8EB4FF]"
            onClick={() => setParams({ filters: "" })}
          >
            Clear all
          </button>
        ) : null}
      </div>

      {visible.length === 0 ? (
        <p className="rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] p-6 text-center font-sans text-[13px] uppercase text-[#71717B]">
          No trucks or locations match {q.trim() ? `“${q.trim()}”` : "these filters"}.
          {filters.length ? " Clear the filters to see more." : ""}
        </p>
      ) : null}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {shown
          .map((card) => (
            <article key={card.id} className="rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] p-4">
              <div className="relative mb-3 flex h-28 items-center justify-center overflow-hidden rounded-lg border-[0.5px] border-dashed border-[#27272A] bg-[#101010]">
                {card.photoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- R2 photos, not optimised by next/image
                  <img src={card.photoUrl} alt={`${card.name} from its latest truck inspection`} loading="lazy" className="h-full w-full object-cover" />
                ) : (
                  <span className="font-sans text-[12px] uppercase text-[#6B6B6D]">
                    {card.kind === "TRUCK" ? "No photo" : "Location"}
                  </span>
                )}
                <span
                  className={cn(
                    "absolute right-3 top-3 rounded-full px-2 py-0.5 font-sans text-[12px] uppercase",
                    card.status === "NEED_REVIEW" && "bg-[#3A3418] text-[#E8C547]",
                    card.status === "READY" && "bg-[#143024] text-[#7DCEA0]",
                    card.status === "ACTIVE" && "bg-[#143024] text-[#7DCEA0]",
                    card.status === "IN_REPAIR" && "bg-[#3A1820] text-[#FF8A9A]",
                    card.status === "AT_CAPACITY" && "bg-[#3A3418] text-[#E8C547]",
                  )}
                >
                  {card.statusLabel}
                </span>
              </div>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-sans text-[14px] font-[590] uppercase text-[#E4E4E7]">{card.name}</p>
                  <p className="font-sans text-[12px] uppercase text-[#71717B]">
                    {card.driver ?? card.site ?? "Unassigned"}
                  </p>
                </div>
                <p className="font-sans text-[12px] uppercase text-[#6B6B6D]">{card.unit}</p>
              </div>
              {card.readiness != null ? (
                <div className="mt-3">
                  <div className="mb-1 flex justify-between font-sans text-[12px] uppercase text-[#71717B]">
                    <span>Readiness</span>
                    <span>{card.readiness}%</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-[#18181B]">
                    <div className={cn("h-full", barColor(card.readiness))} style={{ width: `${card.readiness}%` }} />
                  </div>
                </div>
              ) : null}
              {/* Figma: counts sit in grey rounded chips, number highlighted. */}
              <div className="mt-3 flex flex-wrap gap-1.5 font-sans text-[12px] uppercase leading-4 text-[#71717B]">
                {([
                  [card.assets, "assets"],
                  [card.repairs, "repairs"],
                  [card.calibExpired, "calib exp"],
                  [card.inspFailed, "insp fail"],
                ] as const).map(([n, label]) => (
                  <span key={label} className="rounded-full bg-[#27272A] px-2 py-0.5">
                    <span className="text-[#E4E4E7]">{n}</span> {label}
                  </span>
                ))}
                {card.lastAudit ? (
                  <span className="rounded-full bg-[#27272A] px-2 py-0.5">
                    <span className="text-[#E4E4E7]">{card.lastAudit}</span> last audit
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                className="mt-4 w-full rounded-lg border-[0.5px] border-[#27272A] py-2 font-sans text-[12px] uppercase text-[#E4E4E7]"
                onClick={() =>
                  router.push(
                    card.kind === "TRUCK"
                      ? `/fleet/trucks/${card.id}`
                      : `/fleet/trucks/locations/${card.id}`,
                  )
                }
              >
                {card.kind === "TRUCK" ? "View Truck" : "View Location"}
              </button>
            </article>
          ))}
      </div>

      <div className="flex items-center justify-between font-sans text-[12px] uppercase text-[#71717B]">
        <span>
          Showing {Math.min(limit, visible.length)} of {visible.length}
          {filters.includes("NEEDS_REVIEW") ? " needing review" : ""}
        </span>
        {visible.length > limit ? (
          <button type="button" className="text-[#8EB4FF]" onClick={() => setLimit(visible.length)}>
            Load all {visible.length}
          </button>
        ) : null}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          void file.text().then(importCsv).catch(toastApiError);
          event.target.value = "";
        }}
      />
      <Dialog open={assignOpen} onOpenChange={setAssignOpen}>
          <DialogContent className="max-w-md p-5">
            <DialogTitle className="font-sans text-[14px] uppercase text-[#E4E4E7]">Assign driver to truck</DialogTitle>
            <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
              Makes the employee the truck&apos;s driver; anyone else on that truck is moved off it.
            </p>
            <label className="mt-4 block">
              <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#71717B]">Truck</span>
              <DashboardSelect
                value={truckName}
                onChange={(e) => setTruckName(e.target.value)}
                className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
              >
                <option value="">Pick a truck</option>
                {truckNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </DashboardSelect>
            </label>
            <label className="mt-3 block">
              <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#71717B]">Driver</span>
              <DashboardSelect
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value)}
                className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
              >
                <option value="">Pick a driver</option>
                {employees.map((employee) => (
                  <option key={employee.id} value={employee.id}>
                    {employee.name}
                    {employee.assignedTruck ? ` · ${employee.assignedTruck}` : ""}
                  </option>
                ))}
              </DashboardSelect>
            </label>
            <div className="mt-5 flex justify-end gap-2">
              <DashboardToolbarButton onClick={() => setAssignOpen(false)}>Cancel</DashboardToolbarButton>
              <DashboardToolbarButton variant="primary" disabled={busy || !truckName || !employeeId} onClick={() => void assign()}>
                Assign driver
              </DashboardToolbarButton>
            </div>
          </DialogContent>
      </Dialog>
      {dialogs}
    </div>
  );
}
