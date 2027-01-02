"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { HugeiconsIcon } from "@hugeicons/react";
import { TruckIcon } from "@hugeicons/core-free-icons";
import { DashboardModal, DashboardSelectField, DashboardTextField, DashboardToolbarButton, nameCase, personCase, sentenceCase, type DashboardMenuItem } from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { crmApi } from "@/lib/crm-api";
import { fleetApi, type FleetAssetOverview, type FleetInventoryItem, type FleetTruckAsset, type FleetTruckDetail } from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { listBackHref, useUrlParams } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useCanManage } from "@/features/app-shell/managers-only";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { RecordHeader, RecordLink, RecordMedia, RecordMenu, RecordNeighbors } from "@/features/records/record-parts";
import { MissingParts } from "@/features/records/missing-parts";
import { RecordTabs, useRecordTab } from "@/features/records/record-tabs";
import { AssetPicture } from "./asset-detail-page";
import { InspectionsTab, PersonLink, ReasonsPanel, mainProblem } from "./asset-tabs";
import { downloadCsv } from "./fleet-ui";
import { TruckSwitcher } from "./truck-switcher";
import {
  AttentionPanel,
  EquipmentTab,
  StockTab,
  TruckDocumentsTab,
  TruckHistoryTab,
  TruckJobsTab,
  TruckMovesTab,
  TruckOverviewTab,
  TruckRepairsTab,
  attention,
  equipmentName,
  latestMileage,
  stockOn,
  truckStatusBadge,
} from "./truck-tabs";

/** Previous / Next opens another truck in the same place: a new key starts it clean, on its own address. */
export function TruckDetailPage({ id }: { id: string }) {
  return <TruckPage key={id} id={id} />;
}

const EQUIPMENT_URL = { eqSearch: "", eqType: "", eqProblem: "" };

type StockAction = { kind: "add" | "count" | "min" | "po" | "move" | "docs"; itemId?: string };

/** The truck, and its own record in the asset list (its forms and repairs). A truck no form names has none. */
async function loadTruck(id: string) {
  const [truck, own] = await Promise.all([
    fleetApi.truckDetail(id),
    fleetApi.getAssetOverview(id).catch((err: unknown) => {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }),
  ]);
  return { truck: truck.data, own: own?.data ?? null };
}

function TruckPage({ id }: { id: string }) {
  const router = useRouter();
  const canManage = useCanManage();
  const [tab, setTab] = useRecordTab();
  const [filter, setFilter] = useUrlParams(EQUIPMENT_URL);
  const { askConfirm, dialogs } = useCrmDialogs();
  const [data, setData] = React.useState<{ truck: FleetTruckDetail; own: FleetAssetOverview | null } | null>(null);
  const [error, setError] = React.useState<{ message: string; missing: boolean } | null>(null);
  const [version, setVersion] = React.useState(0);
  const [assignOpen, setAssignOpen] = React.useState(false);
  const [stockAction, setStockAction] = React.useState<StockAction | null>(null);
  const fileInput = React.useRef<HTMLInputElement>(null);

  useSetHeaderBreadcrumb(`Fleet / Trucks / ${data?.truck.card.name ?? id.toUpperCase()}`);

  const reload = () => {
    setError(null);
    setVersion((v) => v + 1);
  };

  // A reload keeps the page (and the open tab) on screen until the new data is in.
  React.useEffect(() => {
    let live = true;
    loadTruck(id)
      .then((next) => {
        if (!live) return;
        // A yard has its own page.
        if (next.truck.card.kind === "LOCATION") router.replace(`/fleet/trucks/locations/${next.truck.card.id}`);
        else setData(next);
      })
      .catch((err: unknown) => {
        if (!live) return;
        toastApiError(err);
        setError({ message: err instanceof Error ? err.message : "Failed to load this truck", missing: err instanceof ApiError && err.status === 404 });
      });
    return () => {
      live = false;
    };
  }, [id, version, router]);

  if (!data) {
    return (
      <OpsDetailStateGate
        loading={!error}
        error={error?.message}
        errorTitle={error?.missing ? "Truck not found" : undefined}
        backHref={error?.missing ? listBackHref("/fleet/trucks") : undefined}
        onRetry={error?.missing ? undefined : reload}
      >
        {null}
      </OpsDetailStateGate>
    );
  }

  const { truck, own } = data;
  const { name } = truck.card;
  const nameParam = encodeURIComponent(name);

  /** Does it, says so, and loads the page again. */
  async function run(work: () => Promise<string>) {
    try {
      toastSuccess(await work());
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function reportMissing(row: FleetTruckAsset) {
    const ok = await askConfirm({
      title: `Report ${row.assetCode} missing?`,
      description: `This opens a missing equipment case for ${row.assetCode} from ${name}.`,
      confirmLabel: "Report missing",
      destructive: true,
    });
    if (ok) await run(async () => (await fleetApi.markTruckAssetMissing(id, { assetCode: row.assetCode, assetLabel: row.assetLabel, holder: truck.technician ?? undefined })).data.message);
  }

  async function unassign() {
    const ok = await askConfirm({
      title: `Take the driver off ${name}?`,
      description: `${truck.driver ? personCase(truck.driver.name) : "The driver"} is taken off this truck. The truck and its records stay.`,
      confirmLabel: "Take driver off",
      destructive: true,
    });
    if (ok) await run(async () => (await fleetApi.unassignTruck(name)).data.message);
  }

  async function stopTracking(item: FleetInventoryItem) {
    const ok = await askConfirm({
      title: `Stop tracking ${sentenceCase(item.item)}?`,
      description: `It leaves the stock of ${name}. The change is kept in History.`,
      confirmLabel: "Stop tracking",
      destructive: true,
    });
    if (ok)
      await run(async () => {
        await fleetApi.updateTruckInventory(id, item.id, { tracked: false });
        return `${sentenceCase(item.item)} is no longer tracked`;
      });
  }

  const uploadDocument = (file: File) =>
    run(async () => {
      const uploaded = await crmApi.uploadFile({ folder: "fleet-trucks", fileName: file.name, mimeType: file.type || "application/octet-stream", contentBase64: await fileToBase64(file) });
      await fleetApi.addTruckDocument(id, { name: file.name, url: uploaded.data.url });
      return "Document saved";
    });

  const go = (key: string, label: string, href: string): DashboardMenuItem => ({ id: key, label, onSelect: () => router.push(href) });

  function assetMenu(row: FleetTruckAsset): DashboardMenuItem[] {
    const code = encodeURIComponent(row.assetCode);
    const open = go("open", "Open asset", `/fleet/assets/${code}`);
    if (!canManage) return [open];
    return [
      open,
      go("move", "Move", `/fleet/assets/${code}/move`),
      go("cal", "Add calibration", `/fleet/calibration/new?asset=${code}`),
      go("insp", "Add inspection", `/fleet/inspections/new?asset=${code}`),
      go("repair", "Create repair", `/fleet/repair-requests/new?asset=${code}&truck=${nameParam}`),
      ...(row.status === "OUT_OF_SERVICE" ? [] : [{ ...go("oos", "Mark out of service", `/fleet/assets/${code}?action=oos`), destructive: true }]),
      ...(row.exceptions.includes("MISSING") ? [] : [{ id: "missing", label: "Mark missing", destructive: true, onSelect: () => void reportMissing(row) }]),
    ];
  }

  function stockMenu(item: FleetInventoryItem): DashboardMenuItem[] {
    const act = (kind: StockAction["kind"], label: string): DashboardMenuItem => ({ id: kind, label, onSelect: () => setStockAction({ kind, itemId: item.id }) });
    return [
      act("count", "Adjust count"),
      act("min", "Set minimum"),
      act("po", "Ask to buy more"),
      act("move", "Move stock"),
      act("docs", "Documents"),
      { id: "stop", label: "Stop tracking", destructive: true, onSelect: () => void stopTracking(item) },
    ];
  }

  const exportEquipment = () =>
    downloadCsv(
      `${name.replace(/\s+/g, "-").toLowerCase()}-equipment.csv`,
      ["Asset", "Name", "Type", "Status", "Can go out", "Calibration due", "Last inspected"],
      truck.children.map((row) => [row.assetCode, equipmentName(row), row.equipmentType, row.statusLabel, row.checkoutLabel, row.calibrationDueOn, row.lastInspection?.date]),
    );

  const openEquipment = (eqProblem: string, eqType = "") => {
    setFilter({ eqSearch: "", eqType, eqProblem });
    setTab("equipment");
  };

  const stock = stockOn(truck);
  const inspections = own?.counts.inspections ?? 0;
  const jobs = truck.counts.jobs + truck.counts.equipmentJobs;
  const repairs = (own ? own.counts.repairs + own.counts.maintenance + own.counts.purchases : 0) + truck.equipmentRepairs.length;
  const newRepair = `/fleet/repair-requests/new?asset=${nameParam}&truck=${nameParam}`;
  const tabProps = { truck, own, version };

  return (
    <OpsDetailStateGate>
      <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
        <TruckHeader
          truck={truck}
          own={own}
          tab={tab}
          canManage={canManage}
          newRepair={newRepair}
          onAssign={() => setAssignOpen(true)}
          onUnassign={() => void unassign()}
          onExport={exportEquipment}
        />
        {own ? <ReasonsPanel asset={own} /> : null}
        <AttentionPanel truck={truck} openEquipment={openEquipment} openTab={setTab} />
        <MissingParts of={truck} onRetry={reload} />
        <RecordTabs
          label={`Truck ${name}`}
          value={tab}
          onChange={setTab}
          tabs={[
            {
              id: "overview",
              label: "Overview",
              empty: !truck.children.length &&
                !truck.register &&
                !inspections &&
                !truck.model && {
                  icon: "document",
                  title: `Nothing recorded for ${name} yet`,
                  why: "It is on the truck list, but no form, equipment or job names it.",
                  later: "Its equipment, inspections and mileage show here after its first truck inventory.",
                  action: canManage && { label: "Add inspection", href: `/fleet/inspections/new?asset=${nameParam}` },
                },
              render: () => <TruckOverviewTab {...tabProps} openTab={setTab} openEquipment={openEquipment} />,
            },
            {
              id: "equipment",
              label: "Equipment",
              count: truck.children.length,
              empty: !truck.children.length && {
                icon: "clipboard",
                title: "No equipment on this truck",
                why: `No asset is listed on ${name}.`,
                later: "Equipment moved to it, or named on its truck inventory, shows here with its status.",
                link: { label: "Open the asset list", href: "/fleet/assets" },
              },
              render: () => <EquipmentTab truck={truck} filter={filter} setFilter={setFilter} menu={assetMenu} />,
            },
            {
              id: "inspections",
              label: "Inspections",
              count: inspections,
              empty: !inspections && {
                icon: "clipboard",
                title: "No inspections of the truck itself",
                why: `None of the inspection forms on file is about ${name}.${truck.children.length ? " The latest inspection of each item on it is on the Equipment tab." : ""}`,
                later: "Vehicle inspections and truck inventories show here with their result and who did them.",
                action: canManage && { label: "Add inspection", href: `/fleet/inspections/new?asset=${nameParam}` },
              },
              render: () => (own ? <InspectionsTab asset={own} version={version} /> : null),
            },
            {
              id: "jobs",
              label: "Work orders",
              count: jobs,
              empty: !jobs && {
                icon: "lightning",
                title: "Not used on a job yet",
                why: `No work order or job form names ${name} or anything on it.`,
                later: "Jobs the truck was on, and jobs that only used its equipment, show here.",
              },
              render: () => <TruckJobsTab {...tabProps} />,
            },
            {
              id: "repairs",
              label: "Repairs & purchases",
              count: repairs,
              empty: !repairs && {
                icon: "sync",
                title: "No repairs or purchases",
                why: `No repair request, maintenance report or purchase order names ${name} or anything on it.`,
                later: "Repairs, their cost and parts bought show here.",
                action: canManage && { label: "Report a problem", href: newRepair },
              },
              render: () => <TruckRepairsTab {...tabProps} />,
            },
            {
              id: "stock",
              label: "Stock",
              count: stock.length,
              empty: !stock.length && {
                icon: "document",
                title: "No stock counted",
                why: `No truck inventory lists supplies on ${name}.`,
                later: "Supplies such as filters and tape show here with how many are left and when they were counted.",
                action: canManage && { label: "Add item", onClick: () => setStockAction({ kind: "add" }) },
              },
              render: () => <StockTab truck={truck} menu={canManage ? stockMenu : null} onAdd={canManage ? () => setStockAction({ kind: "add" }) : null} />,
            },
            {
              id: "movement",
              label: "Movement",
              count: truck.movements.length,
              empty: !truck.movements.length && {
                icon: "activity",
                title: "Nothing moved on or off",
                why: `No form or move in the app takes equipment on or off ${name}.`,
                later: "Equipment moved in the app, or seen on another truck on a form, shows here.",
              },
              render: () => <TruckMovesTab truck={truck} />,
            },
            {
              id: "documents",
              label: "Documents",
              count: truck.documents.length,
              empty: !truck.documents.length && {
                icon: "document",
                title: "No documents yet",
                why: "The client's files hold no document that names a single truck.",
                later: "Registration, insurance and other papers uploaded for this truck show here.",
                action: canManage && { label: "Upload document", onClick: () => fileInput.current?.click() },
              },
              render: () => <TruckDocumentsTab truck={truck} upload={canManage ? () => fileInput.current?.click() : null} />,
            },
            {
              id: "history",
              label: "History",
              count: truck.audit.length + truck.overrides.length,
              empty: !truck.audit.length && !truck.overrides.length && {
                icon: "activity",
                title: "No changes made in the app",
                why: "Everything shown here still stands as it came from the client.",
                later: "A new driver, a corrected stock count, or a job the truck was sent to against a check shows here, with who did it and when.",
              },
              render: () => <TruckHistoryTab truck={truck} />,
            },
          ]}
        />
      </div>
      <input
        ref={fileInput}
        type="file"
        aria-label="Truck document"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void uploadDocument(file);
        }}
      />
      {assignOpen ? (
        <AssignDriverModal
          truck={truck}
          onClose={() => setAssignOpen(false)}
          onDone={() => {
            setAssignOpen(false);
            reload();
          }}
        />
      ) : null}
      {stockAction ? (
        <StockActionModal
          key={`${stockAction.kind}-${stockAction.itemId}`}
          truck={truck}
          action={stockAction.kind}
          item={stock.find((item) => item.id === stockAction.itemId) ?? null}
          onClose={() => setStockAction(null)}
          onDone={() => {
            setStockAction(null);
            reload();
          }}
        />
      ) : null}
      {dialogs}
    </OpsDetailStateGate>
  );
}

function TruckHeader({
  truck,
  own,
  tab,
  canManage,
  newRepair,
  onAssign,
  onUnassign,
  onExport,
}: {
  truck: FleetTruckDetail;
  own: FleetAssetOverview | null;
  tab: string;
  canManage: boolean;
  newRepair: string;
  onAssign: () => void;
  onUnassign: () => void;
  onExport: () => void;
}) {
  const router = useRouter();
  const { card, driver, register, children } = truck;
  const nameParam = encodeURIComponent(card.name);
  const { equipment, others } = attention(truck);
  const mileage = latestMileage(truck);
  const ready = children.filter((row) => row.status === "READY").length;
  const why = [...equipment.map((group) => group.title), ...others.filter((item) => item.key === "STOCK").map((item) => item.title)];
  const report: DashboardMenuItem = { id: "repair", label: "Report a problem", onSelect: () => router.push(newRepair) };
  const assign: DashboardMenuItem = { id: "assign", label: driver ? "Change driver" : "Assign driver", onSelect: onAssign };
  const main = !canManage ? undefined : driver ? report : assign;
  const menu: DashboardMenuItem[] = [
    ...(canManage ? [assign, report, { id: "inspection", label: "Add inspection", onSelect: () => router.push(`/fleet/inspections/new?asset=${nameParam}`) }] : []),
    ...(own ? [{ id: "asset", label: "Open its asset record", onSelect: () => router.push(`/fleet/assets/${nameParam}`) }] : []),
    ...(children.length ? [{ id: "export", label: "Export equipment list (CSV)", onSelect: onExport }] : []),
    { id: "print", label: "Print this page", onSelect: () => window.print() },
    ...(canManage && driver ? [{ id: "unassign", label: "Take driver off", destructive: true, onSelect: onUnassign }] : []),
  ].filter((item) => item.id !== main?.id);
  const openNeighbor = (id: string) => router.push(`/fleet/trucks/${id}${tab ? `?tab=${encodeURIComponent(tab)}` : ""}`);
  const small = (text: React.ReactNode) => <span className="block text-[13px] leading-5 text-[#A1A1AA]">{text}</span>;

  return (
    <RecordHeader
      title={card.name}
      code={["Truck", truck.model && nameCase(truck.model)].filter(Boolean).join(" · ")}
      media={
        own ? (
          <AssetPicture asset={own} />
        ) : (
          <RecordMedia>
            <HugeiconsIcon icon={TruckIcon} strokeWidth={1.5} aria-hidden className="h-8 w-8 sm:h-12 sm:w-12" />
          </RecordMedia>
        )
      }
      status={truckStatusBadge(truck.status)}
      statusNote={why.length ? <span>{sentenceCase(why.join(", "))}</span> : children.length || truck.status.key === "NO_EQUIPMENT" ? null : <span>No equipment listed on it</span>}
      problem={own ? mainProblem(own) : null}
      neighbors={
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          <TruckSwitcher current={card.name} onPick={openNeighbor} />
          <RecordNeighbors
            what="truck"
            position={truck.index + 1}
            total={truck.total}
            onPrevious={truck.prevId ? () => openNeighbor(truck.prevId!) : null}
            onNext={truck.nextId ? () => openNeighbor(truck.nextId!) : null}
          />
        </div>
      }
      facts={[
        { label: "Driver", value: driver ? <RecordLink href={`/hr/employees/${driver.id}`}>{personCase(driver.name)}</RecordLink> : "Nobody assigned" },
        {
          label: "Mileage",
          value: mileage ? (
            <>
              {mileage.miles.toLocaleString("en-US")}
              {small(`On ${formatYardDate(mileage.date)}`)}
            </>
          ) : null,
        },
        {
          label: "Last inventory",
          value: register?.lastInventory ? (
            <>
              <RecordLink href={register.lastInventoryId && `/fleet/inspections/${register.lastInventoryId}`}>{formatYardDate(register.lastInventory)}</RecordLink>
              {register.submittedByLink ? small(<PersonLink person={register.submittedByLink} />) : null}
            </>
          ) : (
            "None on file"
          ),
        },
        {
          label: "Last vehicle inspection",
          value: register?.vehicleInspection ? (
            <>
              <RecordLink href={register.vehicleInspectionId && `/fleet/inspections/${register.vehicleInspectionId}`}>{formatYardDate(register.vehicleInspection)}</RecordLink>
              {register.inspectedByLink ? small(<PersonLink person={register.inspectedByLink} />) : null}
            </>
          ) : null,
        },
        {
          label: "Equipment",
          value: children.length ? (
            <>
              {children.length} {children.length === 1 ? "item" : "items"}
              {small(`${ready} ready`)}
            </>
          ) : null,
        },
        { label: "Kept at", value: truck.baseLocation && nameCase(truck.baseLocation) },
      ]}
      actions={
        <>
          {menu.length ? <RecordMenu items={menu} /> : null}
          {main ? (
            <DashboardToolbarButton variant="primary" onClick={main.onSelect}>
              {main.label}
            </DashboardToolbarButton>
          ) : null}
        </>
      }
    />
  );
}

function fileToBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? "").split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function SaveButtons({ label, busy, disabled, onClose, onSave }: { label: string; busy: boolean; disabled?: boolean; onClose: () => void; onSave: () => void }) {
  return (
    <>
      <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
      <DashboardToolbarButton variant="primary" disabled={busy || disabled} onClick={onSave}>
        {label}
      </DashboardToolbarButton>
    </>
  );
}

function AssignDriverModal({ truck, onClose, onDone }: { truck: FleetTruckDetail; onClose: () => void; onDone: () => void }) {
  const [employeeId, setEmployeeId] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const { name } = truck.card;
  async function save() {
    setBusy(true);
    try {
      toastSuccess((await fleetApi.assignTruck(employeeId, name)).data.message);
      onDone();
    } catch (err) {
      toastApiError(err);
      setBusy(false);
    }
  }
  return (
    <DashboardModal open onClose={onClose} title={truck.driver ? "Change driver" : "Assign driver"} footer={<SaveButtons label="Assign" busy={busy} disabled={!employeeId} onClose={onClose} onSave={() => void save()} />}>
      {truck.driver ? <p className="mb-3 font-sans text-[13px] leading-5 text-[#A1A1AA]">The new driver replaces {personCase(truck.driver.name)} on {name}.</p> : null}
      <DashboardSelectField
        label="Driver"
        value={employeeId}
        onChange={(event) => setEmployeeId(event.target.value)}
        placeholder="Pick a driver"
        options={truck.employees
          .filter((employee) => employee.id !== truck.driver?.id)
          .map((employee) => ({ value: employee.id, label: `${personCase(employee.name)}${employee.assignedTruck ? ` (now on ${employee.assignedTruck})` : ""}` }))}
      />
    </DashboardModal>
  );
}

const STOCK_TITLES: Record<StockAction["kind"], string> = { add: "Add stock item", count: "Adjust count", min: "Set minimum", po: "Ask to buy more", move: "Move stock", docs: "Documents" };

/** A whole number, or null when it is not one. Blank is not 0. */
const whole = (value: string) => (/^\d+$/.test(value.trim()) ? Number(value) : null);

function StockActionModal({ truck, action, item, onClose, onDone }: { truck: FleetTruckDetail; action: StockAction["kind"]; item: FleetInventoryItem | null; onClose: () => void; onDone: () => void }) {
  const { id } = truck.card;
  const needed = item ? Math.max((item.minimum ?? 0) - item.qty, item.minimum || 1) : 1;
  const [name, setName] = React.useState("");
  const [sku, setSku] = React.useState("");
  const [vendor, setVendor] = React.useState(item?.preferredVendor ?? "");
  const [qty, setQty] = React.useState(action === "count" ? String(item?.qty ?? "") : action === "po" ? String(needed) : action === "move" ? "1" : "");
  const [minimum, setMinimum] = React.useState(item?.minimum == null ? "" : String(item.minimum));
  const [to, setTo] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  if (action !== "add" && !item) return null;
  const label = item ? sentenceCase(item.item) : name.trim();

  async function work(): Promise<string> {
    const n = whole(qty);
    const least = minimum.trim() ? whole(minimum) : null;
    if ((action === "add" || action === "min") && minimum.trim() && least === null) throw new Error("Enter a whole number for the minimum, or leave it blank");
    if (action !== "min" && (n === null || (n === 0 && (action === "po" || action === "move")))) throw new Error("Enter a whole number for the quantity");
    switch (action) {
      case "add":
        if (!name.trim()) throw new Error("Enter the item's name");
        await fleetApi.addTruckInventory(id, { item: name, qty: n!, minimum: least, sku: sku.trim() || undefined, preferredVendor: vendor.trim() || undefined });
        return `${label} added`;
      case "min":
        await fleetApi.updateTruckInventory(id, item!.id, { minimum: least });
        return `${label} updated`;
      case "po":
        await fleetApi.updateTruckInventory(id, item!.id, { purchaseQty: n!, ...(vendor.trim() ? { preferredVendor: vendor.trim() } : {}) });
        return `Request to buy ${label} saved`;
      case "move":
        if (!to) throw new Error("Pick where it goes");
        await fleetApi.moveTruckInventory(id, item!.id, { to, qty: n! });
        return `${n} ${label} moved to ${to}`;
      default:
        await fleetApi.updateTruckInventory(id, item!.id, { qty: n! });
        return `${label} updated`;
    }
  }

  async function save(job: () => Promise<string>) {
    setBusy(true);
    try {
      toastSuccess(await job());
      onDone();
    } catch (err) {
      toastApiError(err);
      setBusy(false);
    }
  }

  const upload = (file: File) =>
    save(async () => {
      const uploaded = await crmApi.uploadFile({ folder: "fleet-inventory", fileName: file.name, mimeType: file.type || "application/octet-stream", contentBase64: await fileToBase64(file) });
      await fleetApi.addTruckInventoryDocument(id, item!.id, { type: "DOCUMENT", name: file.name, url: uploaded.data.url });
      return "Document uploaded";
    });

  const number = { type: "number", min: 0, step: 1, inputMode: "numeric" } as const;
  return (
    <DashboardModal open onClose={onClose} title={STOCK_TITLES[action]} footer={action === "docs" ? undefined : <SaveButtons label={action === "add" ? "Add item" : "Save"} busy={busy} onClose={onClose} onSave={() => void save(work)} />}>
      <div className="space-y-4 font-sans text-[14px] leading-5 text-[#E4E4E7]">
        {item ? <p>{label}</p> : null}
        {action === "docs" ? (
          <>
            {item!.documents?.length ? (
              <ul className="space-y-2">
                {item!.documents.map((doc) => (
                  <li key={doc.id}>
                    <RecordFile name={doc.name} url={doc.url} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[#A1A1AA]">No documents on this item yet.</p>
            )}
            <label className="block text-[13px] text-[#A1A1AA]">
              Upload a document
              <input
                type="file"
                disabled={busy}
                className="mt-2 block w-full text-[13px] text-[#E4E4E7]"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void upload(file);
                }}
              />
            </label>
          </>
        ) : null}
        {action === "add" ? <DashboardTextField label="Item *" value={name} onChange={(event) => setName(event.target.value)} /> : null}
        {action === "add" || action === "count" || action === "po" || action === "move" ? (
          <DashboardTextField
            {...number}
            label={action === "po" ? "How many to buy" : action === "move" ? "How many to move" : "On hand now"}
            hint={action === "move" ? `${item!.qty} on hand` : action === "count" ? `It was ${item!.qty}` : null}
            value={qty}
            onChange={(event) => setQty(event.target.value)}
          />
        ) : null}
        {action === "add" || action === "min" ? <DashboardTextField {...number} label="Minimum to keep" hint="Leave blank when there is none" value={minimum} onChange={(event) => setMinimum(event.target.value)} /> : null}
        {action === "add" ? <DashboardTextField label="SKU" value={sku} onChange={(event) => setSku(event.target.value)} /> : null}
        {action === "add" || action === "po" ? <DashboardTextField label="Preferred vendor" value={vendor} onChange={(event) => setVendor(event.target.value)} /> : null}
        {action === "move" ? (
          <DashboardSelectField
            label="To"
            value={to}
            onChange={(event) => setTo(event.target.value)}
            placeholder="Pick a truck or the yard"
            options={[
              ...(truck.baseLocation ? [{ value: truck.baseLocation, label: nameCase(truck.baseLocation) }] : []),
              ...truck.trucks.filter((other) => other.id !== id).map((other) => ({ value: other.name, label: other.unit && other.unit !== "—" ? `${other.name}, ${nameCase(other.unit)}` : other.name })),
            ]}
          />
        ) : null}
      </div>
    </DashboardModal>
  );
}

function RecordFile({ name, url }: { name: string; url?: string }) {
  return url ? (
    <a href={url} target="_blank" rel="noreferrer" className="break-all underline decoration-[#52525B] underline-offset-2 hover:decoration-current">
      {name}
    </a>
  ) : (
    <span className="break-all">{name}</span>
  );
}
