"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardExportMenu,
  DashboardFilterTabs,
  DashboardMenuPopover,
  DashboardModal,
  DashboardSearchInput,
  DashboardSelectField,
  DashboardToolbarButton,
  cn,
  nameCase,
  personCase,
  sentenceCase,
} from "@dark-horse-safety/ui";
import { fleetApi, type FleetKpiCell, type FleetPlaceCard } from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";
import { useCanManage } from "@/features/app-shell/managers-only";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { RecordSelect } from "@/features/records/record-list";
import { Facts, RecordEmpty, RecordLink } from "@/features/records/record-parts";
import { downloadCsv, fleetBadgeTone, monthName } from "./fleet-ui";
import { dayText } from "@/features/dashboard/period-picker";
import { FigureRow, type Figure } from "@/features/records/figures";
import { CardBones, ListSkeleton } from "@/features/loading/skeletons";
import { PROBLEMS, TRUCK_STATUS_RANK, byUrgency, reasonsOf, truckStatusBadge } from "./truck-tabs";

// Tab, filters (comma list) and sort live in the URL, so refresh and Back from a truck keep the view.
// `noForm` is a month (2026-09): only the trucks that filed no truck form then.
const LIST_DEFAULTS = { tab: "ALL", filters: "", sort: "ATTENTION", noForm: "" };
/** Shows the truck numbers that are not on the vehicle list and have no driver; they are left out otherwise. */
const OLD = "OLD";
const SORTS = [
  { value: "ATTENTION", label: "Needs attention first" },
  { value: "NAME", label: "Truck number" },
  { value: "DRIVER", label: "Driver" },
];
type Overview = { cells: FleetKpiCell[]; cards: FleetPlaceCard[]; employees: Array<{ id: string; name: string; assignedTruck: string | null }> };

/** The truck page's status; a yard has its own words. */
const statusOf = (card: FleetPlaceCard) =>
  card.truck ? truckStatusBadge(card.truck) : { label: sentenceCase(card.statusLabel), variant: fleetBadgeTone(card.status === "IN_REPAIR" ? "error" : card.status === "AT_CAPACITY" ? "warning" : "neutral") };
const statusKey = (card: FleetPlaceCard) => card.truck?.key ?? card.status;
const modelOf = (card: FleetPlaceCard) => (card.unit && card.unit !== "—" ? nameCase(card.unit) : null);

const matches = (card: FleetPlaceCard, filter: string) => statusKey(card) === filter || Boolean(card.truck?.problems[filter]);

const LOOKS: Record<string, Pick<Figure, "kind" | "tone"> & { pieces?: boolean }> = {
  READY: { kind: "done", tone: "good" },
  NEED_REVIEW: { kind: "problem", tone: "act" },
  IN_SHOP: { kind: "repair" },
  CALIBRATION_EXPIRED: { kind: "date", tone: "act", pieces: true },
  UNCONFIRMED: { kind: "equipment", pieces: true },
};

export function TrucksPage() {
  const router = useRouter();
  const canManage = useCanManage();
  const { askConfirm, dialogs } = useCrmDialogs();
  const [params, setParams] = useUrlParams(LIST_DEFAULTS);
  const urlReady = useUrlReady();
  const noForm = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.noForm) ? params.noForm : "";
  const [q, setQ] = useUrlSearch();
  const [data, setData] = React.useState<Overview | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [version, setVersion] = React.useState(0);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [assignOpen, setAssignOpen] = React.useState(false);
  const addMenuRef = React.useRef<HTMLButtonElement>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const load = () => {
    setError(null);
    setVersion((v) => v + 1);
  };
  React.useEffect(() => {
    if (!urlReady) return;
    let live = true;
    fleetApi
      .trucksOverview(noForm || undefined)
      .then((res) => live && setData(res.data))
      .catch((err: unknown) => {
        if (!live) return;
        toastApiError(err);
        setError(err instanceof Error ? err.message : "Could not load the trucks");
      });
    return () => {
      live = false;
    };
  }, [version, noForm, urlReady]);

  if (!data) {
    return (
      <OpsDetailStateGate
        loading={!error}
        skeleton={
          <ListSkeleton what="trucks" look="records" heading tiles={6} filterTabs={3} filters={6}>
            <CardBones photo lines={4} />
          </ListSkeleton>
        }
        error={error ?? undefined} onRetry={load}>
        {null}
      </OpsDetailStateGate>
    );
  }

  const { cells, employees } = data;
  const tab = ["TRUCKS", "LOCATIONS"].includes(params.tab) ? params.tab : "ALL";
  const showOld = params.filters.split(",").includes(OLD);
  const cards = data.cards.filter((card) => card.old === showOld);
  const oldCount = data.cards.filter((card) => card.old).length;
  const inTab = cards.filter((card) => tab === "ALL" || (card.kind === "TRUCK") === (tab === "TRUCKS"));
  const statuses = [...new Map(cards.map((card) => [statusKey(card), statusOf(card).label] as const))].sort((a, b) => (TRUCK_STATUS_RANK[a[0]] ?? 5) - (TRUCK_STATUS_RANK[b[0]] ?? 5));
  const known = [...statuses.map(([id, label]) => ({ id, label })), ...PROBLEMS.map(({ key, label }) => ({ id: key, label })), { id: OLD, label: "Not on the vehicle list" }].filter((filter, index, all) => all.findIndex(({ id }) => id === filter.id) === index);
  const cellFilters = cells.flatMap(({ filterKey }) => (filterKey ? [filterKey] : []));
  const filters = params.filters.split(",").filter((id) => known.some((filter) => filter.id === id) || cellFilters.includes(id));
  const isStatus = (id: string) => !PROBLEMS.some(({ key }) => key === id);
  /** One status at a time (a truck has one); problems add up. */
  const toggle = (id: string) => (filters.includes(id) ? filters.filter((item) => item !== id) : [...filters.filter((item) => !(isStatus(id) && isStatus(item))), id]).join(",");
  const query = q.trim().toLowerCase();
  const visible = inTab
    .filter((card) => filters.every((filter) => filter === OLD || matches(card, filter)))
    .filter((card) => !noForm || card.truck?.noForm)
    .filter((card) => !query || [card.name, card.driver ?? (card.kind === "TRUCK" ? "Nobody assigned" : null), card.unit, card.site].some((value) => value?.toLowerCase().includes(query)))
    .sort((a, b) => (params.sort === "NAME" ? 0 : params.sort === "DRIVER" ? Number(!a.driver) - Number(!b.driver) || (a.driver ?? "").localeCompare(b.driver ?? "") : byUrgency(a, b)) || a.name.localeCompare(b.name));
  const chips = known.map(({ id, label }) => ({ id, label, n: id === OLD ? oldCount : inTab.filter((card) => matches(card, id)).length })).filter(({ id, n }) => n || filters.includes(id));
  const truckNames = data.cards.filter((card) => card.kind === "TRUCK" && !card.old).map((card) => card.name);
  const count = (kind: FleetPlaceCard["kind"]) => cards.filter((card) => card.kind === kind).length;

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
        plan.map((row) => `${row.truck}: ${personCase(row.employee.name)}`).join("; ") || "Nothing to import.",
        skipped.length ? `Skipped ${skipped.length}: ${skipped.join("; ")}` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      confirmLabel: "Assign",
    });
    if (!ok || !plan.length) return;
    for (const row of plan) await fleetApi.assignTruck(row.employee.id, row.truck);
    toastSuccess(`${plan.length} driver${plan.length === 1 ? "" : "s"} assigned`);
    load();
  }

  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-sans text-[18px] font-[590] text-[#E4E4E7] md:text-[22px]">Trucks and locations</h1>
        <div className="flex gap-2">
          <DashboardExportMenu
            items={[
              {
                id: "csv",
                label: "Export this list (CSV)",
                onSelect: () =>
                  downloadCsv(
                    "trucks.csv",
                    ["Name", "Model", "Driver", "Status", "To look at", "Equipment", "Equipment ready", "Last truck form"],
                    visible.map((card) => [card.name, modelOf(card), card.driver, statusOf(card).label, reasonsOf(card).join(", "), card.assets, card.truck?.ready, card.truck?.lastForm?.day]),
                  ),
              },
            ]}
          />
          {canManage ? (
            <>
              <DashboardToolbarButton ref={addMenuRef} variant="primary" showChevron aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>
                Add or assign
              </DashboardToolbarButton>
              <DashboardMenuPopover
                open={menuOpen}
                onClose={() => setMenuOpen(false)}
                anchorRef={addMenuRef}
                className="w-60"
                items={[
                  { id: "truck", label: "Assign a driver to a truck", onSelect: () => setAssignOpen(true) },
                  { id: "location", label: "Add a location", onSelect: () => router.push("/fleet/trucks/locations/new") },
                  { id: "import", label: "Import drivers (CSV)", onSelect: () => fileRef.current?.click() },
                ]}
              />
            </>
          ) : null}
        </div>
      </div>

      <FigureRow
        figures={cells.map(({ title, value, meta, filterKey: key }) =>
          key
            ? {
                kind: LOOKS[key]?.kind,
                tone: LOOKS[key]?.tone,
                label: title,
                value,
                // Two of them count equipment, and list the trucks it is on.
                [LOOKS[key]?.pieces ? "note" : "about"]: meta,
                on: filters.includes(key),
                onPick: () => setParams({ tab: "TRUCKS", filters: toggle(key) }),
              }
            : {
                label: "All trucks",
                value,
                about: meta,
                on: tab === "TRUCKS" && !filters.length && !noForm && !query,
                onPick: () => {
                  setQ("");
                  setParams({ tab: "TRUCKS", filters: "", noForm: "" });
                },
              },
        )}
      />

      <div className="flex flex-wrap items-center gap-2">
        <DashboardFilterTabs
          ariaLabel="Trucks or locations"
          className="w-auto"
          value={tab}
          onChange={(next) => setParams({ tab: next })}
          tabs={[
            { id: "ALL", label: "All", count: cards.length },
            { id: "TRUCKS", label: "Trucks", count: count("TRUCK") },
            { id: "LOCATIONS", label: "Locations", count: count("LOCATION") },
          ]}
        />
        <DashboardSearchInput containerClassName="w-full flex-none sm:w-[260px]" aria-label="Search truck, model or driver" placeholder="Search truck, model or driver" value={q} onChange={(event) => setQ(event.target.value)} />
        <RecordSelect label="Sort" value={SORTS.some(({ value }) => value === params.sort) ? params.sort : "ATTENTION"} onChange={(sort) => setParams({ sort })} options={SORTS} />
        <RecordLink href="/fleet/trucks/locations" className="font-sans text-[13px] text-[#A1A1AA] sm:ml-auto">
          Location details
        </RecordLink>
      </div>

      <div role="group" aria-label="Filters" className="flex flex-wrap items-center gap-2">
        {chips.map(({ id, label, n }) => {
          const on = filters.includes(id);
          return (
            <button
              key={id}
              type="button"
              aria-pressed={on}
              onClick={() => setParams({ filters: toggle(id) })}
              className={cn("rounded-full border-[0.5px] px-3 py-1 font-sans text-[13px] leading-5", on ? "border-[#E4E4E7] bg-[#27272A] text-[#E4E4E7]" : "border-[#3F3F46] text-[#A1A1AA] hover:text-[#E4E4E7]")}
            >
              {label} <span className="tabular-nums">({n})</span>
            </button>
          );
        })}
        {noForm ? (
          <button type="button" aria-pressed onClick={() => setParams({ noForm: "" })} className="rounded-full border-[0.5px] border-[#E4E4E7] bg-[#27272A] px-3 py-1 font-sans text-[13px] leading-5 text-[#E4E4E7]">
            No truck form in {monthName(noForm)} <span className="tabular-nums">({inTab.filter((card) => card.truck?.noForm).length})</span>
          </button>
        ) : null}
        {filters.length || noForm ? <DashboardToolbarButton onClick={() => setParams({ filters: "", noForm: "" })}>Clear filters</DashboardToolbarButton> : null}
      </div>

      {visible.length ? (
        <>
          {visible.length < inTab.length ? <p className="font-sans text-[13px] text-[#A1A1AA]">Showing {visible.length} of {inTab.length}</p> : null}
          <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {visible.map((card) => (
              <PlaceCard key={card.id} card={card} />
            ))}
          </ul>
        </>
      ) : (
        <RecordEmpty
          icon="clipboard"
          title="Nothing matches"
          why={query ? `No truck or location matches “${q.trim()}”${filters.length || noForm ? " with these filters" : ""}.` : "No truck or location matches these filters."}
          action={{ label: "Show all", onClick: () => { setQ(""); setParams({ filters: "", noForm: "" }); } }}
        />
      )}

      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        aria-label="Driver list (CSV)"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          void file.text().then(importCsv).catch(toastApiError);
          event.target.value = "";
        }}
      />
      {assignOpen ? (
        <AssignModal
          trucks={truckNames}
          employees={employees}
          onClose={() => setAssignOpen(false)}
          onDone={() => {
            setAssignOpen(false);
            load();
          }}
        />
      ) : null}
      {dialogs}
    </div>
  );
}

function PlaceCard({ card }: { card: FleetPlaceCard }) {
  const truck = card.kind === "TRUCK";
  const badge = statusOf(card);
  const reasons = reasonsOf(card);
  return (
    <li className="relative flex min-w-0 flex-col rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-4 font-sans hover:border-[#52525B]">
      {card.photoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- R2 photos, not optimised by next/image
        <img src={card.photoUrl} alt={`${card.name} from its latest truck inspection`} loading="lazy" className="mb-3 h-36 w-full rounded-lg object-cover" />
      ) : null}
      <div className="flex items-start justify-between gap-3">
        <h2 className="min-w-0 break-words text-[16px] font-[590] leading-6 text-[#E4E4E7]">
          {/* The whole card opens it. */}
          <Link href={`/fleet/trucks/${truck ? "" : "locations/"}${card.id}`} className="after:absolute after:inset-0 after:rounded-lg">
            {truck ? card.name : nameCase(card.name)}
          </Link>
        </h2>
        <DashboardBadge variant={badge.variant}>{badge.label}</DashboardBadge>
      </div>
      <p className="text-[13px] leading-5 text-[#A1A1AA]">{truck ? (modelOf(card) ?? "Model not recorded") : ["Location", card.site && card.site !== "—" ? nameCase(card.site) : null].filter(Boolean).join(" · ")}</p>
      {reasons.length ? <p className="mt-2 text-[14px] leading-5 text-[#E4E4E7]">{sentenceCase(reasons.join(", "))}</p> : null}
      <Facts
        className="mt-3 grid-cols-2 gap-y-3 border-t-[0.5px] border-[#27272A] pt-3"
        items={[
          truck ? { label: "Driver", value: card.driver ? personCase(card.driver) : "Nobody assigned" } : { label: "In charge", value: card.driver && personCase(card.driver) },
          { label: "Equipment", value: card.assets ? `${card.assets} ${card.assets === 1 ? "item" : "items"}${card.truck ? `, ${card.truck.ready} ready` : ""}` : "None listed" },
          { label: "Last truck form", value: card.truck?.lastForm ? dayText(card.truck.lastForm.day) : truck ? "No form yet" : null },
        ]}
      />
    </li>
  );
}

function AssignModal({ trucks, employees, onClose, onDone }: { trucks: string[]; employees: Overview["employees"]; onClose: () => void; onDone: () => void }) {
  const [truck, setTruck] = React.useState("");
  const [employeeId, setEmployeeId] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  async function save() {
    setBusy(true);
    try {
      toastSuccess((await fleetApi.assignTruck(employeeId, truck)).data.message);
      onDone();
    } catch (err) {
      toastApiError(err);
      setBusy(false);
    }
  }
  return (
    <DashboardModal
      open
      onClose={onClose}
      title="Assign a driver to a truck"
      footer={
        <>
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy || !truck || !employeeId} onClick={() => void save()}>
            Assign
          </DashboardToolbarButton>
        </>
      }
    >
      <p className="mb-3 font-sans text-[13px] leading-5 text-[#A1A1AA]">Anyone else who drives this truck now is taken off it.</p>
      <div className="space-y-3">
        <DashboardSelectField label="Truck" value={truck} onChange={(event) => setTruck(event.target.value)} placeholder="Pick a truck" options={trucks.map((name) => ({ value: name, label: name }))} />
        <DashboardSelectField
          label="Driver"
          value={employeeId}
          onChange={(event) => setEmployeeId(event.target.value)}
          placeholder="Pick a driver"
          options={employees.map((employee) => ({ value: employee.id, label: `${personCase(employee.name)}${employee.assignedTruck ? ` (now on ${employee.assignedTruck})` : ""}` }))}
        />
      </div>
    </DashboardModal>
  );
}
