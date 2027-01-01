"use client";

import * as React from "react";
import { DashboardBadge, DashboardRowActionMenu, DashboardToolbarButton, nameCase, personCase, plainText, sentenceCase, type DashboardMenuItem } from "@dark-horse-safety/ui";
import { fleetApi, type FleetAssetOverview, type FleetInventoryItem, type FleetPlaceCard, type FleetTruckAsset, type FleetTruckDetail } from "@/lib/fleet-api";
import { jobStatusBadge } from "@/lib/job-label";
import { useUrlParams } from "@/lib/use-url-search";
import { dueWords, formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { RecordList, RecordLoad, RecordSearch, RecordSelect, useRecordData } from "@/features/records/record-list";
import { EmptyLine, Facts, RecordLink, RecordPanel, RecordRows, RelatedList, RelatedRow, money, type Fact } from "@/features/records/record-parts";
import { RecordTable } from "@/features/records/record-table";
import { CustomerLink, JobsTab, PersonLink, RepairsTab, TEXT_BUTTON, TextButton, dated, pageOf, withDates, words } from "./asset-tabs";
import { fleetBadgeTone } from "./fleet-ui";

type Tone = "error" | "warning";
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const assetHref = (code: string) => `/fleet/assets/${encodeURIComponent(code)}`;
/** The client's forms answer YES or NO; anything else reads as it was typed. */
const yes = (value: string | null | undefined) => value?.trim().toUpperCase() === "YES";
const no = (value: string | null | undefined) => value?.trim().toUpperCase() === "NO";
const answer = (value: string | null) => (value ? sentenceCase(value) : null);
const typedDate = (value: string | null) => (value && /^\d{4}-\d{2}-\d{2}/.test(value) ? formatYardDate(value.slice(0, 10)) : value);

/** The readiness rule's problems with a piece of equipment, worst first: what to call them and what they mean. */
export const PROBLEMS: Array<{ key: string; tone: Tone; label: string; title: (n: number) => string; means: string }> = [
  { key: "MISSING", tone: "error", label: "Missing", title: (n) => `${plural(n, "item")} reported missing`, means: "Mark each one found when it turns up." },
  { key: "OUT_OF_SERVICE", tone: "error", label: "Out of service", title: (n) => `${plural(n, "item")} out of service`, means: "Not to be used until repaired or replaced. The truck itself can still go out." },
  { key: "FAILED_INSPECTION", tone: "error", label: "Failed its last inspection", title: (n) => `${plural(n, "item")} failed the last inspection`, means: "Not to be used until a newer inspection passes." },
  { key: "CALIBRATION_FAILED", tone: "error", label: "Failed its last calibration", title: (n) => `${plural(n, "item")} failed the last calibration`, means: "Not to be used until a newer calibration passes." },
  { key: "OPEN_REPAIR", tone: "warning", label: "Open repair", title: (n) => plural(n, "open repair"), means: "" },
  { key: "CALIBRATION_EXPIRED", tone: "warning", label: "Calibration overdue", title: (n) => plural(n, "calibration overdue", "calibrations overdue"), means: "A warning only: overdue equipment can still go out." },
  { key: "UNCONFIRMED", tone: "warning", label: "Location not confirmed", title: (n) => `${plural(n, "item")} not confirmed`, means: "" },
  { key: "LOW_STOCK", tone: "warning", label: "Low stock", title: (n) => `${plural(n, "item")} low in stock`, means: "" },
];

/** How many pieces of equipment have each problem, in words, worst first. */
export const problemWords = (counts: Record<string, number>) =>
  PROBLEMS.filter(({ key }) => counts[key]).map(({ key, tone, label, title }) => ({ key, tone, label, title: title(counts[key]!) }));
export const shortStockWords = (n: number) => plural(n, "stock item out or low", "stock items out or low");

/** The Trucks list and the truck page call a truck's status the same. */
const TRUCK_STATUS: Record<string, string> = { IN_SHOP: "In the shop", MISSING: "Equipment missing", NEED_REVIEW: "Needs review", NO_EQUIPMENT: "No equipment listed", READY: "Ready" };
export const truckStatusBadge = (status: { key: string; label: string; tone: string }) => ({ label: TRUCK_STATUS[status.key] ?? sentenceCase(status.label), variant: fleetBadgeTone(status.tone) });

/** What to look at, in the truck page's words. */
export const reasonsOf = (card: FleetPlaceCard) => (card.truck ? [...problemWords(card.truck.problems).map(({ title }) => title), ...(card.truck.shortStock ? [shortStockWords(card.truck.shortStock)] : [])] : []);

export const TRUCK_STATUS_RANK: Record<string, number> = { IN_SHOP: 0, MISSING: 1, NEED_REVIEW: 2, NO_EQUIPMENT: 3, READY: 4 };
const urgency = (card: FleetPlaceCard) => {
  const problems = card.truck?.problems ?? {};
  const count = (tone: string) => PROBLEMS.reduce((sum, problem) => sum + (problem.tone === tone ? (problems[problem.key] ?? 0) : 0), 0);
  return [TRUCK_STATUS_RANK[card.truck?.key ?? card.status] ?? 5, -count("error"), -count("warning")] as const;
};
/** Trucks in the shop, then with the most serious problems, first. */
export const byUrgency = (a: FleetPlaceCard, b: FleetPlaceCard) => {
  const [left, right] = [urgency(a), urgency(b)];
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
};

/** The name the asset page gives it. */
export const equipmentName = (row: { name: string }) => sentenceCase(row.name);

/** A form that failed an item and put it out of service is one problem, not two. */
const problemsOf = (row: FleetTruckAsset) => row.exceptions.filter((key) => key !== "FAILED_INSPECTION" || !row.exceptions.includes("OUT_OF_SERVICE"));

export const stockOn = (truck: FleetTruckDetail) => truck.inventory.filter((item) => item.tracked !== false);
const short = (item: FleetInventoryItem) => item.qty <= 0 || (item.minimum != null && item.qty < item.minimum);

/** Everything on the truck that somebody has to look at, worst first. The header counts it, the panel lists it. */
export function attention(truck: FleetTruckDetail) {
  const { register } = truck;
  const equipment = PROBLEMS.map((problem) => ({ ...problem, items: truck.children.filter((row) => problemsOf(row).includes(problem.key)) }))
    .filter((group) => group.items.length)
    .map((group) => ({
      ...group,
      title: group.title(group.items.length),
      means:
        group.key === "UNCONFIRMED"
          ? `Not on ${truck.card.name}'s last inventory${register?.lastInventory ? ` (${formatYardDate(register.lastInventory)})` : ""}. Confirm the location and it can go out again.`
          : group.means,
    }));
  const stock = stockOn(truck).filter(short);
  const others: Array<{ key: string; tone: Tone; title: string; means: string; tab?: string }> = [];
  if (stock.length) others.push({ key: "STOCK", tone: "warning", title: shortStockWords(stock.length), means: stock.slice(0, 5).map((item) => sentenceCase(item.item)).join(", ") + (stock.length > 5 ? ` and ${stock.length - 5} more` : ""), tab: "stock" });
  if (yes(register?.missingEquipment) && !equipment.some((group) => group.key === "MISSING"))
    others.push({ key: "FORM_MISSING", tone: "warning", title: "The last inventory says equipment is missing", means: "The form does not say which. Ask the person who filled it in." });
  if (yes(register?.openRepair) && !truck.card.repairs)
    others.push({ key: "FORM_REPAIR", tone: "warning", title: "The last inventory says a repair is still waiting", means: "No repair is open here for the truck or its equipment. Create one if it still needs doing." });
  if (truck.recalls && !no(truck.recalls)) others.push({ key: "RECALL", tone: "warning", title: "Open recall", means: sentenceCase(truck.recalls) });
  if (yes(register?.serviceRecalls)) others.push({ key: "FORM_RECALL", tone: "warning", title: "The last vehicle inspection names a service recall", means: "" });
  if (no(register?.registrationCurrent)) others.push({ key: "REGISTRATION", tone: "warning", title: "Inspection or registration not current", means: "From the last vehicle inspection." });
  if (no(register?.maintenanceDone)) others.push({ key: "MAINTENANCE", tone: "warning", title: "Scheduled maintenance not done", means: "From the last vehicle inspection." });
  return { equipment, others };
}

/** "3 years 8 months overdue", only on the calibration line. */
const lateBy = (row: FleetTruckAsset, key: string) => (key === "CALIBRATION_EXPIRED" && row.calibrationDueOn ? dueWords(row.calibrationDueOn) : null);

export function AttentionPanel({ truck, openEquipment, openTab }: { truck: FleetTruckDetail; openEquipment: (problem: string) => void; openTab: (id: string) => void }) {
  const { equipment, others } = attention(truck);
  if (!equipment.length && !others.length) return null;
  return (
    <RecordPanel title="Needs attention" icon="lightning">
      <ul className="divide-y-[0.5px] divide-[#27272A] font-sans text-[14px] leading-5 text-[#E4E4E7]">
        {equipment.map((group) => (
          <li key={group.key} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
            <Dot tone={group.tone} />
            <div className="min-w-0 flex-1 break-words">
              <h3 className="font-[510]">{group.title}</h3>
              {group.means ? <p className="text-[13px] text-[#A1A1AA]">{group.means}</p> : null}
              <p className="mt-1">
                {group.items.slice(0, 5).map((row, index) => (
                  <React.Fragment key={row.id}>
                    {index ? "; " : null}
                    <RecordLink href={group.key === "OPEN_REPAIR" && row.repairId ? `/fleet/repair-requests/${row.repairId}` : assetHref(row.assetCode)}>
                      {row.assetCode} {equipmentName(row)}
                    </RecordLink>
                    {lateBy(row, group.key) ? <span className="text-[#A1A1AA]">, {lateBy(row, group.key)}</span> : null}
                  </React.Fragment>
                ))}
              </p>
            </div>
            <TextButton onClick={() => openEquipment(group.key)}>
              {group.items.length > 5 ? `See all ${group.items.length}` : "See list"}
              <span className="sr-only">, {group.title}</span>
            </TextButton>
          </li>
        ))}
        {others.map((item) => (
          <li key={item.key} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
            <Dot tone={item.tone} />
            <div className="min-w-0 flex-1 break-words">
              <h3 className="font-[510]">{item.title}</h3>
              {item.means ? <p className="text-[13px] text-[#A1A1AA]">{item.means}</p> : null}
            </div>
            {item.tab ? (
              <TextButton onClick={() => openTab(item.tab!)}>
                See {item.tab}
              </TextButton>
            ) : null}
          </li>
        ))}
      </ul>
    </RecordPanel>
  );
}

const Dot = ({ tone }: { tone: Tone }) => <span aria-hidden className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${tone === "error" ? "bg-[#FF6467]" : "bg-[#FFB900]"}`} />;

/** The newest reading of the truck's mileage, from whichever form is later. */
export function latestMileage(truck: FleetTruckDetail) {
  const { register } = truck;
  const inspected = Number((register?.vehicleMileage ?? "").replace(/,/g, ""));
  return [
    { miles: inspected, date: register?.vehicleInspection ?? "" },
    { miles: register?.mileage ?? 0, date: register?.lastInventory ?? "" },
  ]
    .filter((reading) => reading.miles > 0 && reading.date)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
}

type TruckTabProps = { truck: FleetTruckDetail; own: FleetAssetOverview | null; version: number };

export function TruckOverviewTab({ truck, own, version, openTab, openEquipment }: TruckTabProps & { openTab: (id: string) => void; openEquipment: (problem: string, type?: string) => void }) {
  const { register, children } = truck;
  const kinds = [...new Set(children.map((row) => row.equipmentType))]
    .map((type) => {
      const rows = children.filter((row) => row.equipmentType === type);
      return { type, total: rows.length, ready: rows.filter((row) => row.status === "READY").length };
    })
    .sort((a, b) => b.total - a.total || a.type.localeCompare(b.type));
  const due = children.filter((row) => row.calibrationDueOn).sort((a, b) => a.calibrationDueOn!.localeCompare(b.calibrationDueOn!) || a.assetCode.localeCompare(b.assetCode));
  const details: Fact[] = [
    { label: "Year and model", value: truck.model && nameCase(truck.model) },
    { label: "VIN", value: truck.vin },
    { label: "Plate", value: truck.plate },
    { label: "In service since", value: typedDate(truck.inService) },
    { label: "Recalls", value: truck.recalls && sentenceCase(truck.recalls) },
    { label: "Kept at", value: truck.baseLocation && nameCase(truck.baseLocation) },
  ];
  const blank = details.filter((fact) => !fact.value && fact.label !== "Recalls").map((fact) => fact.label.replace(/^[A-Z](?=[a-z])/, (letter) => letter.toLowerCase()));
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(300px,380px)]">
      <div className="min-w-0 space-y-4">
        {kinds.length ? (
          <RecordPanel title={`Equipment on the truck · ${children.length}`} icon="clipboard" trailing={<TextButton onClick={() => openTab("equipment")}>See all</TextButton>}>
            <RecordTable
              label="Equipment by type"
              rows={kinds}
              getKey={(kind) => kind.type}
              columns={[
                {
                  id: "type",
                  header: "Type",
                  cell: (kind) => (
                    <button type="button" onClick={() => openEquipment("", kind.type)} className="text-left underline decoration-[#52525B] underline-offset-2 hover:decoration-current">
                      {sentenceCase(kind.type)}
                    </button>
                  ),
                },
                { id: "total", header: "On it", align: "right", cell: (kind) => kind.total },
                { id: "ready", header: "Ready", align: "right", cell: (kind) => kind.ready },
                { id: "look", header: "To look at", align: "right", cell: (kind) => (kind.total > kind.ready ? <span className="text-[#FFB900]">{kind.total - kind.ready}</span> : <span className="text-[#A1A1AA]">0</span>) },
              ]}
            />
          </RecordPanel>
        ) : null}
        {due.length ? (
          <RecordPanel title="Next service due" icon="cycle">
            <RecordRows
              items={due}
              getKey={(row) => row.id}
              render={(row) => (
                <RelatedRow
                  title={
                    <RecordLink href={assetHref(row.assetCode)}>
                      {row.assetCode} {equipmentName(row)}
                    </RecordLink>
                  }
                  meta={[`Calibration due ${formatYardDate(row.calibrationDueOn)}`]}
                  trailing={<span className={row.calibration === "EXPIRED" ? "text-[#FFB900]" : undefined}>{dueWords(row.calibrationDueOn!)}</span>}
                />
              )}
            />
          </RecordPanel>
        ) : null}
        <RecentInspections truck={truck} own={own} version={version} openTab={openTab} />
      </div>
      <div className="min-w-0 space-y-4">
        {register?.lastInventory ? (
          <RecordPanel title="Last truck inventory" icon="clipboard">
            <Facts
              items={[
                { label: "Counted", value: <RecordLink href={register.lastInventoryId && `/fleet/inspections/${register.lastInventoryId}`}>{formatYardDate(register.lastInventory)}</RecordLink> },
                { label: "By", value: register.submittedByLink && <PersonLink person={register.submittedByLink} /> },
                { label: "Mileage", value: register.mileage ? register.mileage.toLocaleString("en-US") : null },
                { label: `Inventories in ${register.lastInventory.slice(0, 4)}`, value: register.inventoriesThisYear },
                {
                  label: "Lines on the form",
                  value:
                    register.linesOnLastInventory == null
                      ? null
                      : `${register.linesOnLastInventory}${register.linesWithoutAsset ? `, ${register.linesWithoutAsset} without a known asset number` : ", all with a known asset number"}`,
                },
                { label: "Client's count", value: register.assetsConfirmed == null ? null : `${register.assetsConfirmed} confirmed, ${register.assetsUnconfirmed ?? 0} not confirmed, ${register.outOfService ?? 0} out of service` },
                { label: "Missing equipment", value: answer(register.missingEquipment) },
                { label: "Repair still waiting", value: answer(register.openRepair) },
                { label: "Extra equipment", value: answer(register.extraEquipment) },
              ]}
            />
          </RecordPanel>
        ) : null}
        {register?.vehicleInspection ? (
          <RecordPanel title="Last vehicle inspection" icon="activity">
            <Facts
              items={[
                { label: "Inspected", value: <RecordLink href={register.vehicleInspectionId && `/fleet/inspections/${register.vehicleInspectionId}`}>{typedDate(register.vehicleInspection)}</RecordLink> },
                { label: "By", value: register.inspectedByLink && <PersonLink person={register.inspectedByLink} /> },
                { label: "Mileage", value: Number(register.vehicleMileage) ? Number(register.vehicleMileage).toLocaleString("en-US") : register.vehicleMileage },
                { label: "Last oil change", value: <OilChange register={register} /> },
                { label: "Registration current", value: answer(register.registrationCurrent) },
                { label: "Scheduled maintenance done", value: answer(register.maintenanceDone) },
                { label: "Service recalls", value: answer(register.serviceRecalls) },
              ]}
            />
          </RecordPanel>
        ) : null}
        {details.some((fact) => fact.value) ? (
          <RecordPanel title="Truck details" icon="document">
            <Facts items={details} />
          </RecordPanel>
        ) : null}
        {blank.length || !register?.lastInventory || !register.vehicleInspection ? (
          <EmptyLine>Not recorded: {[...blank, !register?.lastInventory && "truck inventory", !register?.vehicleInspection && "vehicle inspection"].filter(Boolean).join(", ")}</EmptyLine>
        ) : null}
      </div>
    </div>
  );
}

/** A day after the inspection cannot be its last oil change: what the form says is shown as typed, with the last one known before it. */
function OilChange({ register }: { register: NonNullable<FleetTruckDetail["register"]> }) {
  const { lastOilChange: known, lastOilChangeFrom: from, lastOilChangeTyped: typed } = register;
  if (!typed) return typedDate(known);
  return (
    <>
      {known ? typedDate(known) : "Not known"}
      <span className="block text-[13px] text-[#A1A1AA]">
        {known && from ? `From the inspection of ${formatYardDate(from)}. ` : null}
        The latest form says {formatYardDate(typed)}, which is after the inspection itself.
      </span>
    </>
  );
}

const RESULT = { FAILED: { label: "Failed", variant: "error" }, PASS: { label: "Passed", variant: "success" }, PASS_WITH_FINDINGS: { label: "Passed with findings", variant: "success" } } as const;
const resultOf = (result: string) => RESULT[result as keyof typeof RESULT] ?? { label: "No result on the form", variant: "neutral" as const };

/** The truck's own forms. One truck inventory is also one line per item on it, so the equipment is one line here. */
function RecentInspections({ truck, own, version, openTab }: TruckTabProps & { openTab: (id: string) => void }) {
  const seen = truck.children.flatMap((row) => (row.lastInspection?.date ? [row.lastInspection.date] : [])).sort();
  const newest = seen.at(-1);
  if (!own?.counts.inspections && !newest) return null;
  return (
    <RecordPanel title="Recent inspections" icon="activity" trailing={own?.counts.inspections ? <TextButton onClick={() => openTab("inspections")}>See all {own.counts.inspections}</TextButton> : null}>
      {own?.counts.inspections ? <LatestForms code={own.code} version={version} /> : null}
      {newest ? (
        <p className="mt-3 font-sans text-[13px] leading-5 text-[#A1A1AA] first:mt-0">
          The equipment on it was last inspected on {formatYardDate(newest)}.{" "}
          <button type="button" onClick={() => openTab("equipment")} className={TEXT_BUTTON.replace("text-[12px]", "text-[13px]")}>
            See each item
          </button>
        </p>
      ) : null}
    </RecordPanel>
  );
}

function LatestForms({ code, version }: { code: string; version: number }) {
  const { data, error, reload } = useRecordData(`${code}|${version}`, () => fleetApi.listAssetInspections(code, { page: 1, pageSize: 5 }));
  if (!data) return <RecordLoad what="inspections" error={error} onRetry={reload} />;
  return (
    <RecordRows
      items={data.items}
      getKey={(line) => line.id}
      render={(line) => (
        <RelatedRow
          title={<RecordLink href={`/fleet/inspections/${line.id}`}>{sentenceCase(line.form)}</RecordLink>}
          meta={[dated(line.date), line.person ? <PersonLink person={line.person} /> : null, line.finding ? sentenceCase(line.finding) : null]}
          trailing={<DashboardBadge variant={line.state === "fail" ? "error" : line.state === "pass" ? "success" : "neutral"}>{line.answer}</DashboardBadge>}
        />
      )}
    />
  );
}

export type EquipmentFilter = { eqSearch: string; eqType: string; eqProblem: string };

export function EquipmentTab({
  truck,
  filter,
  setFilter,
  menu,
}: {
  truck: FleetTruckDetail;
  filter: EquipmentFilter;
  setFilter: (patch: Partial<EquipmentFilter>) => void;
  menu: (row: FleetTruckAsset) => DashboardMenuItem[];
}) {
  const { children } = truck;
  const text = filter.eqSearch.trim().toLowerCase();
  const matches = (row: FleetTruckAsset, skip?: keyof EquipmentFilter) =>
    (!text || `${row.assetCode} ${row.name} ${row.equipmentType} ${row.serial ?? ""}`.toLowerCase().includes(text)) &&
    (skip === "eqType" || !filter.eqType || row.equipmentType === filter.eqType) &&
    (skip === "eqProblem" || !filter.eqProblem || (filter.eqProblem === "READY" ? row.status === "READY" : problemsOf(row).includes(filter.eqProblem)));
  const rank = (row: FleetTruckAsset) => {
    const at = PROBLEMS.findIndex((problem) => row.exceptions.includes(problem.key));
    return at < 0 ? PROBLEMS.length : at;
  };
  const shown = children.filter((row) => matches(row)).sort((a, b) => rank(a) - rank(b) || a.assetCode.localeCompare(b.assetCode));
  const on = Boolean(text || filter.eqType || filter.eqProblem);
  const clear = () => setFilter({ eqSearch: "", eqType: "", eqProblem: "" });
  const count = (key: "eqType" | "eqProblem", test: (row: FleetTruckAsset) => boolean) => children.filter((row) => matches(row, key) && test(row)).length;
  const options = (key: "eqType" | "eqProblem", all: string, items: Array<{ value: string; label: string; test: (row: FleetTruckAsset) => boolean }>) => [
    { value: "", label: all },
    ...items.map(({ value, label, test }) => ({ value, label, n: count(key, test) })).filter(({ value, n }) => n || value === filter[key]).map(({ value, label, n }) => ({ value, label: `${label} (${n})` })),
  ];
  return (
    <RecordPanel title={on ? `Equipment · ${shown.length} of ${children.length}` : `Equipment · ${children.length}`} icon="clipboard">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <RecordSearch label="Search number, name or serial" value={filter.eqSearch} onSearch={(eqSearch) => setFilter({ eqSearch })} />
        <RecordSelect
          label="Type"
          value={filter.eqType}
          onChange={(eqType) => setFilter({ eqType })}
          options={options("eqType", "All types", [...new Set(children.map((row) => row.equipmentType))].sort().map((type) => ({ value: type, label: sentenceCase(type), test: (row) => row.equipmentType === type })))}
        />
        <RecordSelect
          label="Status"
          value={filter.eqProblem}
          onChange={(eqProblem) => setFilter({ eqProblem })}
          options={options("eqProblem", "Any status", [
            ...PROBLEMS.map(({ key, label }) => ({ value: key, label, test: (row: FleetTruckAsset) => problemsOf(row).includes(key) })),
            { value: "READY", label: "Ready", test: (row) => row.status === "READY" },
          ])}
        />
        {on ? <DashboardToolbarButton onClick={clear}>Clear filters</DashboardToolbarButton> : null}
      </div>
      {shown.length ? (
        <RecordTable
          label={`Equipment on ${truck.card.name}`}
          rows={shown}
          getKey={(row) => row.id}
          menu={(row) => <DashboardRowActionMenu items={menu(row)} />}
          columns={[
            {
              id: "asset",
              header: "Equipment",
              cell: (row) => (
                <>
                  <RecordLink href={assetHref(row.assetCode)}>{equipmentName(row)}</RecordLink>
                  <span className="block text-[13px] text-[#A1A1AA]">{[row.assetCode, row.name.toUpperCase() === row.equipmentType ? null : sentenceCase(row.equipmentType)].filter(Boolean).join(" · ")}</span>
                </>
              ),
            },
            { id: "status", header: "Status", cell: (row) => <EquipmentStatus row={row} /> },
            {
              id: "cal",
              header: "Calibration due",
              cell: (row) =>
                row.calibrationDueOn ? (
                  <>
                    <span className="whitespace-nowrap">{formatYardDate(row.calibrationDueOn)}</span>
                    <span className={`block text-[13px] ${row.calibration === "EXPIRED" ? "text-[#FFB900]" : "text-[#A1A1AA]"}`}>{dueWords(row.calibrationDueOn)}</span>
                  </>
                ) : row.calibration === "N/A" ? null : (
                  <span className="text-[13px] text-[#A1A1AA]">No due date recorded</span>
                ),
            },
            {
              id: "seen",
              header: "Last inspected",
              cell: (row) =>
                row.lastInspection ? (
                  <>
                    <RecordLink href={`/fleet/inspections/${row.lastInspection.id}`}>{dated(row.lastInspection.date)}</RecordLink>
                    <span className="block text-[13px] text-[#A1A1AA]">
                      {row.lastInspection.result === "FAILED" ? <span className="text-[#FF6467]">Failed</span> : resultOf(row.lastInspection.result).label}
                      {row.lastInspection.by ? (
                        <>
                          , <PersonLink person={row.lastInspection.by} />
                        </>
                      ) : null}
                    </span>
                  </>
                ) : null,
            },
          ]}
        />
      ) : (
        <EmptyLine>Nothing on this truck matches these filters</EmptyLine>
      )}
    </RecordPanel>
  );
}

/** The status the Assets list and the asset page give it, and why. */
function EquipmentStatus({ row }: { row: FleetTruckAsset }) {
  const label = sentenceCase(row.statusLabel);
  const why = PROBLEMS.filter((problem) => problemsOf(row).includes(problem.key))
    .map((problem) => problem.label)
    // "Not confirmed: location not confirmed" says it twice.
    .filter((reason) => reason !== label && !(label === "Not confirmed" && reason === "Location not confirmed"));
  return (
    <>
      <DashboardBadge variant={fleetBadgeTone(row.statusLabel === "CHECKED OUT" ? "info" : row.statusTone)}>{label}</DashboardBadge>
      {row.statusLabel === "CHECKED OUT" && row.holder ? <span className="mt-1 block text-[13px]">To {personCase(row.holder)}</span> : null}
      {why.length ? <span className="mt-1 block text-[13px]">{why.join(", ")}</span> : null}
      {row.reviewNote && row.status !== "READY" ? <span className="mt-1 block text-[13px] text-[#A1A1AA]">{withDates(sentenceCase(row.reviewNote))}</span> : null}
    </>
  );
}

const EQUIPMENT_JOB_URL = { eqJobSearch: "", eqJobPage: "1" };

export function TruckJobsTab({ truck, version }: TruckTabProps) {
  const [url, setUrl] = useUrlParams(EQUIPMENT_JOB_URL);
  const { name, id } = truck.card;
  return (
    <>
      {truck.counts.jobs ? (
        <JobsTab asset={{ code: name }} version={version} title="This truck was on the job" />
      ) : (
        <RecordPanel title="This truck was on the job" icon="lightning">
          <EmptyLine>No technician took {name} on a job, and no work order or job form names it</EmptyLine>
        </RecordPanel>
      )}
      {truck.counts.equipmentJobs ? (
        <RecordList
          title="Only its equipment was on the job"
          icon="clipboard"
          what="jobs"
          listKey={`${id}|${version}|${url.eqJobSearch}`}
          load={(paging) => fleetApi.listTruckEquipmentJobs(id, { q: url.eqJobSearch || undefined, ...paging })}
          page={pageOf(url.eqJobPage)}
          onPage={(page) => setUrl({ eqJobPage: String(page) })}
          getKey={(job) => job.id}
          render={(job) => (
            <RelatedRow
              title={
                <span className="flex flex-wrap items-center gap-2">
                  <RecordLink href={`/operations/work-orders/${job.id}`}>{job.code}</RecordLink>
                  {!job.jobLabel && (job.shownStatus ?? job.status) === "COMPLETE" ? null : <DashboardBadge variant={jobStatusBadge(job).variant}>{jobStatusBadge(job).label}</DashboardBadge>}
                </span>
              }
              meta={[
                dated(job.date),
                job.customer ? <CustomerLink customer={job.customer} /> : null,
                job.location ? <RecordLink href={`/crm/locations/${job.location.id}`}>{nameCase(job.location.name)}</RecordLink> : null,
                <JobAssets key="assets" codes={job.assets} />,
              ]}
            />
          )}
          empty="No jobs"
          filtered={Boolean(url.eqJobSearch)}
          onClear={() => setUrl(EQUIPMENT_JOB_URL)}
        >
          <p className="w-full font-sans text-[13px] leading-5 text-[#A1A1AA]">Jobs that name equipment kept on {name} today. The forms do not say which truck brought it.</p>
          <RecordSearch label="Search job, customer or site" value={url.eqJobSearch} onSearch={(eqJobSearch) => setUrl({ eqJobSearch, eqJobPage: "1" })} />
        </RecordList>
      ) : null}
    </>
  );
}

function JobAssets({ codes }: { codes: string[] }) {
  const [all, setAll] = React.useState(false);
  return (
    <>
      {(all ? codes : codes.slice(0, 4)).map((code, index) => (
        <React.Fragment key={code}>
          {index ? ", " : null}
          <RecordLink href={assetHref(code)}>{code}</RecordLink>
        </React.Fragment>
      ))}
      {codes.length > 4 && !all ? (
        <>
          {" "}
          <button type="button" onClick={() => setAll(true)} className="underline decoration-[#52525B] underline-offset-2 hover:text-[#E4E4E7]">
            and {codes.length - 4} more
          </button>
        </>
      ) : null}
    </>
  );
}

export function TruckRepairsTab({ truck, own, version }: TruckTabProps) {
  return (
    <>
      {own && own.counts.repairs + own.counts.maintenance + own.counts.purchases ? <RepairsTab asset={own} version={version} /> : null}
      <RelatedList
        title="Repairs of equipment on it"
        icon="clipboard"
        first={25}
        items={truck.equipmentRepairs}
        getKey={(repair) => repair.id}
        render={(repair) => (
          <RelatedRow
            title={
              <span className="flex flex-wrap items-center gap-2">
                <RecordLink href={`/fleet/repair-requests/${repair.id}`}>{sentenceCase(repair.issue)}</RecordLink>
                <DashboardBadge variant={["CLOSED", "CANCELLED"].includes(repair.status) ? "neutral" : "warning"}>{words(repair.status)}</DashboardBadge>
              </span>
            }
            meta={[
              <RecordLink key="asset" href={assetHref(repair.asset)}>
                {repair.asset} {sentenceCase(repair.assetName)}
              </RecordLink>,
              `Reported ${dated(repair.date)}`,
              repair.vendor ? nameCase(repair.vendor) : null,
              repair.done ? `Done: ${sentenceCase(repair.done)}` : null,
            ]}
            trailing={repair.cost ? money(repair.cost) : null}
          />
        )}
      />
    </>
  );
}

export function StockTab({ truck, menu, onAdd }: { truck: FleetTruckDetail; menu: ((item: FleetInventoryItem) => DashboardMenuItem[]) | null; onAdd: (() => void) | null }) {
  const items = stockOn(truck);
  const { register } = truck;
  const days = [...new Set(items.map((item) => item.countedAt ?? ""))];
  const once = days.length === 1 && days[0] ? days[0] : null;
  return (
    <RecordPanel title={`Stock · ${items.length}`} icon="document" trailing={onAdd ? <TextButton onClick={onAdd}>Add item</TextButton> : null}>
      {once ? (
        <p className="mb-3 font-sans text-[13px] leading-5 text-[#A1A1AA]">
          Counted {formatYardDate(once)}
          {once === register?.lastInventory && register.submittedByLink ? (
            <>
              , on the truck inventory of <PersonLink person={register.submittedByLink} />
            </>
          ) : null}
        </p>
      ) : null}
      <RecordTable
        label={`Stock on ${truck.card.name}`}
        rows={items}
        getKey={(item) => item.id}
        menu={menu ? (item) => <DashboardRowActionMenu items={menu(item)} /> : undefined}
        columns={[
          {
            id: "item",
            header: "Item",
            cell: (item) => (
              <>
                {sentenceCase(item.item)}
                {item.sku || item.preferredVendor ? <span className="block text-[13px] text-[#A1A1AA]">{[item.sku, item.preferredVendor && nameCase(item.preferredVendor)].filter(Boolean).join(" · ")}</span> : null}
              </>
            ),
          },
          {
            id: "qty",
            header: "On hand",
            align: "right",
            cell: (item) => (
              <>
                <span className={short(item) ? "text-[#FFB900]" : undefined}>
                  {item.qty}
                  {item.unit ? ` ${item.unit.toLowerCase()}` : ""}
                </span>
                {item.formCount ? (
                  <span className="block text-[13px] text-[#A1A1AA]">The form said {item.formCount.note ? <>&ldquo;{item.formCount.note}&rdquo;</> : item.formCount.qty ? "yes" : "no"}</span>
                ) : null}
                {item.countNote ? <span className="block text-[13px] text-[#A1A1AA]">Form says &ldquo;{item.countNote}&rdquo;</span> : null}
              </>
            ),
          },
          { id: "min", header: "Minimum", align: "right", cell: (item) => item.minimum ?? <span className="text-[#A1A1AA]">Not set</span> },
          ...(once ? [] : [{ id: "at", header: "Counted", cell: (item: FleetInventoryItem) => (item.countedAt ? formatYardDate(item.countedAt) : null) }]),
        ]}
      />
    </RecordPanel>
  );
}

export function TruckMovesTab({ truck }: { truck: FleetTruckDetail }) {
  const known = new Map(truck.trucks.map((item) => [item.name, item.id]));
  const place = (name: string) => (known.has(name) ? <RecordLink href={`/fleet/trucks/${known.get(name)}`}>{name}</RecordLink> : name === "UNASSIGNED" ? "no truck" : nameCase(name));
  return (
    <RelatedList
      title="Equipment moved on or off"
      icon="sync"
      first={25}
      items={truck.movements}
      getKey={(move) => move.id}
      render={(move) => (
        <RelatedRow
          title={
            <>
              <RecordLink href={assetHref(move.asset)}>{move.asset}</RecordLink>
              {move.to === "UNACCOUNTED" ? (
                " was marked missing"
              ) : (
                <>
                  {move.to === truck.card.name ? " came from " : " went to "}
                  {place(move.to === truck.card.name ? move.from : move.to)}
                </>
              )}
            </>
          }
          meta={[
            move.source === "app" ? formatYardDateTime(move.when) : dated(move.when),
            move.person ? <PersonLink person={move.person} /> : null,
            move.source === "app" ? `Entered in the app${move.why && !["MOVED", "MARKED MISSING"].includes(move.why) ? `: ${sentenceCase(move.why)}` : ""}` : sentenceCase(move.why),
          ]}
        />
      )}
    />
  );
}

export function TruckDocumentsTab({ truck, upload }: { truck: FleetTruckDetail; upload: (() => void) | null }) {
  return (
    <RecordPanel title={`Documents · ${truck.documents.length}`} icon="document" trailing={upload ? <TextButton onClick={upload}>Upload</TextButton> : null}>
      <RecordRows
        items={truck.documents}
        getKey={(doc) => doc.id}
        render={(doc) => (
          <RelatedRow
            title={
              <a href={doc.url} target="_blank" rel="noreferrer" className="break-all underline decoration-[#52525B] underline-offset-2 hover:decoration-current">
                {doc.name}
              </a>
            }
            meta={[doc.at ? `Added ${formatYardDateTime(doc.at)}` : null]}
          />
        )}
      />
    </RecordPanel>
  );
}

export function TruckHistoryTab({ truck }: { truck: FleetTruckDetail }) {
  return (
    <div className="space-y-4">
      {truck.overrides.length ? (
        <RelatedList
          title="Put on a job anyway"
          icon="clipboard"
          first={25}
          items={truck.overrides}
          getKey={(row) => row.id}
          render={(row) => (
            <RelatedRow
              title={row.passed}
              meta={[<RecordLink key="job" href={`/operations/work-orders/${row.job.id}`}>{row.job.code}</RecordLink>, `For ${formatYardDate(row.day)}`, row.reason && `Reason: ${plainText(row.reason)}`, `${personCase(row.who)}, ${formatYardDateTime(row.when)}`]}
            />
          )}
        />
      ) : null}
      {truck.audit.length ? <TruckChanges truck={truck} /> : null}
    </div>
  );
}

function TruckChanges({ truck }: { truck: FleetTruckDetail }) {
  return (
    <RelatedList
      title="Changes made in the app"
      icon="activity"
      first={25}
      items={truck.audit}
      getKey={(row) => row.id}
      render={(row) => (
        <RelatedRow title={sentenceCase(row.field)} meta={[formatYardDateTime(row.when), personCase(row.who)]} trailing={<span className="break-words">{`${sentenceCase(row.from)} to ${sentenceCase(row.to)}`}</span>} />
      )}
    />
  );
}

