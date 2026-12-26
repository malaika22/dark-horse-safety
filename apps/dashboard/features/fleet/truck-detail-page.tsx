"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardModal,
  DashboardRowActionMenu,
  DashboardToolbarButton,
} from "@dark-horse-safety/ui";
import { crmApi } from "@/lib/crm-api";
import { fleetApi, type FleetAsset, type FleetRepair, type FleetTruckDetail } from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { PageLoader } from "@/features/loading/brand-loader";
import { fleetBadgeTone } from "./fleet-ui";

const TABS = [
  "OVERVIEW",
  "CHILD ASSETS",
  "INVENTORY",
  "INSPECTIONS",
  "CALIBRATION",
  "REPAIR REQUESTS",
  "MOVEMENT",
  "DOCUMENTS",
  "AUDIT LOG",
] as const;

type Tab = (typeof TABS)[number];

function barColor(value: number) {
  if (value < 70) return "bg-[#E06A7A]";
  if (value < 85) return "bg-[#C9A227]";
  return "bg-[#3DDC97]";
}

function Gauge({ value }: { value: number }) {
  const angle = Math.max(0, Math.min(180, (value / 100) * 180));
  return (
    <div className="relative h-24 w-40">
      <svg viewBox="0 0 120 70" className="h-full w-full">
        <path d="M10 60 A50 50 0 0 1 110 60" fill="none" stroke="#18181B" strokeWidth="10" strokeLinecap="round" />
        <path
          d="M10 60 A50 50 0 0 1 110 60"
          fill="none"
          stroke={value < 70 ? "#E06A7A" : value < 85 ? "#C9A227" : "#3DDC97"}
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={`${(angle / 180) * 157} 157`}
        />
      </svg>
      <div className="absolute inset-x-0 bottom-1 text-center font-sans text-[22px] text-[#E4E4E7]">{value}%</div>
    </div>
  );
}

export function TruckDetailPage({ id }: { id: string }) {
  const router = useRouter();
  const [loading, setLoading] = React.useState(true);
  const [detail, setDetail] = React.useState<FleetTruckDetail | null>(null);
  const [repairs, setRepairs] = React.useState<FleetRepair[]>([]);
  const [tab, setTab] = React.useState<Tab>("OVERVIEW");
  const [childView, setChildView] = React.useState<"CARDS" | "LIST">("LIST");
  const [switcher, setSwitcher] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [assignOpen, setAssignOpen] = React.useState(false);
  const [employeeId, setEmployeeId] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [formula, setFormula] = React.useState(false);
  const [stock, setStock] = React.useState({ item: "", qty: "1", minimum: "1", sku: "", vendor: "" });
  const [invAction, setInvAction] = React.useState<null | { kind: "count" | "min" | "po" | "move" | "docs"; itemId: string }>(null);
  const [invValue, setInvValue] = React.useState("");
  const [invExtra, setInvExtra] = React.useState("");

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fleetApi.truckDetail(id);
      setDetail(res.data);
      setEmployeeId(res.data.employees[0]?.id ?? "");
      const repairRes = await fleetApi.listRepairs({ parentTruck: res.data.card.name, pageSize: 20 }).catch(() => null);
      setRepairs(repairRes?.data.items ?? []);
    } catch (err) {
      toastApiError(err);
      setDetail(null);
    } finally {
      setLoading(false);
    }
  }, [id]);

  React.useEffect(() => {
    void load();
  }, [load]);

  if (loading && !detail) {
    return (
      <PageLoader label="Loading truck" />
    );
  }
  if (!detail) {
    return <p className="p-6 font-sans text-[13px] uppercase text-[#71717B]">Truck not found.</p>;
  }

  const card = detail.card;
  const needsReview = detail.children.filter((row) => row.status !== "READY").length;
  const filteredTrucks = detail.trucks.filter((truck) => {
    const text = query.trim().toLowerCase();
    if (!text) return true;
    return truck.name.toLowerCase().includes(text) || truck.unit.toLowerCase().includes(text);
  });

  function exportChildren() {
    const header = ["Asset", "Code", "Type", "Status", "Readiness"];
    const body = detail!.children.map((row) =>
      [row.assetLabel, row.assetCode, row.equipmentType, row.statusLabel, row.readiness ?? ""]
        .map((value) => `"${String(value).replace(/"/g, '""')}"`)
        .join(","),
    );
    const blob = new Blob([[header.join(","), ...body].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${card.name.replace(/\s+/g, "-").toLowerCase()}-assets.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function assign() {
    setBusy(true);
    try {
      const res = await fleetApi.assignTruck(employeeId, card.name);
      toastSuccess(res.data.message);
      setAssignOpen(false);
      await load();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function missing(row: FleetAsset) {
    try {
      const res = await fleetApi.markTruckAssetMissing(id, {
        assetCode: row.assetCode,
        assetLabel: row.assetLabel,
        holder: detail?.technician ?? undefined,
      });
      toastSuccess(res.data.message);
      await load();
    } catch (err) {
      toastApiError(err);
    }
  }

  function openMove(row: FleetAsset) {
    router.push(`/fleet/assets/${encodeURIComponent(row.assetCode)}/move`);
  }

  async function deactivate() {
    setBusy(true);
    try {
      const res = await fleetApi.unassignTruck(card.name);
      toastSuccess(res.data.message);
      await load();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  const bars = [
    ["Required equipment ready", detail.breakdown.equipment],
    ["Calibration", detail.breakdown.calibration],
    ["Inspections", detail.breakdown.inspections],
    ["Repair status", detail.breakdown.repair],
    ["Inventory / consumables", detail.breakdown.inventory],
  ] as const;

  return (
    <div className="space-y-4 bg-shell p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative">
          <button
            type="button"
            onClick={() => setSwitcher((open) => !open)}
            className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] uppercase text-[#E4E4E7]"
          >
            {card.name} · {card.unit}
          </button>
          {switcher ? (
            <div className="absolute left-0 z-30 mt-2 w-72 rounded-lg border-[0.5px] border-[#27272A] bg-[#161616] p-2 shadow-2xl">
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search filtered trucks"
                className="mb-2 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#101010] px-3 py-2 font-sans text-[13px] text-[#E4E4E7]"
              />
              <p className="px-2 pb-1 font-sans text-[12px] uppercase text-[#71717B]">
                {detail.trucks.length} trucks
              </p>
              {filteredTrucks.map((truck) => (
                <button
                  key={truck.id}
                  type="button"
                  onClick={() => {
                    setSwitcher(false);
                    router.push(`/fleet/trucks/${truck.id}`);
                  }}
                  className="flex w-full items-center justify-between rounded px-2 py-2 text-left font-sans text-[13px] uppercase text-[#E4E4E7] hover:bg-[#18181B]"
                >
                  <span>{truck.name} · {truck.unit}</span>
                  {truck.id === card.id ? <span className="text-[12px] text-[#7DCEA0]">Current</span> : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="flex gap-2">
          <DashboardToolbarButton disabled={!detail.prevId} onClick={() => detail.prevId && router.push(`/fleet/trucks/${detail.prevId}`)}>
            Previous
          </DashboardToolbarButton>
          <span className="self-center font-sans text-[12px] uppercase text-[#71717B]">
            {detail.index >= 0 ? `${detail.index + 1} of ${detail.total}` : card.kind}
          </span>
          <DashboardToolbarButton disabled={!detail.nextId} onClick={() => detail.nextId && router.push(`/fleet/trucks/${detail.nextId}`)}>
            Next
          </DashboardToolbarButton>
        </div>
      </div>

      <section className="grid gap-4 rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] p-4 lg:grid-cols-[1fr_auto]">
        <div className="flex gap-4">
          <div className="flex h-24 w-24 items-center justify-center rounded-lg border-[0.5px] border-dashed border-[#27272A] font-sans text-[12px] uppercase text-[#71717B]">
            No photo
          </div>
          <div>
            <h1 className="font-sans text-[20px] uppercase text-[#E4E4E7]">{card.name} · {card.unit}</h1>
            <p className="mt-1 font-sans text-[13px] uppercase text-[#C8C8C8]">
              {[detail.technician, detail.baseLocation].filter(Boolean).join(" · ") || "No technician assigned"}
            </p>
            <p className="font-sans text-[12px] uppercase text-[#71717B]">
              Last inspection {detail.lastInspection ?? "—"} · {detail.openIssues}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Gauge value={detail.breakdown.weighted} />
          <div className="relative">
            <button type="button" className="font-sans text-[12px] uppercase text-[#71717B]" onClick={() => setFormula((open) => !open)}>
              Readiness
            </button>
            {formula ? (
              <div className="absolute right-4 z-20 mt-1 w-64 rounded-lg border-[0.5px] border-[#27272A] bg-[#161616] p-3 text-left shadow-xl">
                <p className="mb-2 font-sans text-[12px] uppercase text-[#E4E4E7]">Readiness formula · {card.name}</p>
                {[
                  ["Equipment ready", "30%"],
                  ["Calibration", "25%"],
                  ["Inspections", "20%"],
                  ["Repair status", "15%"],
                  ["Inventory", "10%"],
                ].map(([label, weight]) => (
                  <div key={label} className="flex justify-between font-sans text-[12px] uppercase text-[#C8C8C8]">
                    <span>{label}</span>
                    <span>× {weight}</span>
                  </div>
                ))}
                <div className="mt-2 flex justify-between border-t-[0.5px] border-[#27272A] pt-2 font-sans text-[13px] uppercase text-[#E4E4E7]">
                  <span>Weighted score</span>
                  <span>{detail.breakdown.weighted}%</span>
                </div>
              </div>
            ) : null}
            <DashboardBadge pill variant={card.status === "READY" ? "success" : "warning"}>{card.statusLabel}</DashboardBadge>
          </div>
        </div>
      </section>

      <div className="grid gap-4 xl:grid-cols-[1fr_280px]">
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {TABS.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setTab(item)}
                className={`rounded-lg px-3 py-1.5 font-sans text-[12px] uppercase ${tab === item ? "bg-[#E4E4E7] text-[#09090B]" : "bg-[#18181B] text-[#C8C8C8]"}`}
              >
                {item}
                {item === "CHILD ASSETS" ? ` ${detail.children.length}` : ""}
              </button>
            ))}
          </div>
          {tab === "OVERVIEW" ? (
            <div className="space-y-4">
              <div className="grid gap-3 md:grid-cols-2">
                <Panel title="Truck identity">
                  <Fact label="Fleet no." value={detail.fleetNo ?? "—"} />
                  <Fact label="Model" value={detail.model ?? "—"} />
                  <Fact label="VIN" value={detail.vin ?? "—"} />
                  <Fact label="Plate" value={detail.plate ?? "—"} />
                  <Fact label="Assigned technician" value={detail.technician ?? "—"} />
                  <Fact label="Base location" value={detail.baseLocation ?? "—"} />
                </Panel>
                <Panel title="Active work order">
                  {detail.workOrder ? (
                    <>
                      <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">{detail.workOrder.code}</p>
                      <p className="mt-1 font-sans text-[13px] uppercase text-[#C8C8C8]">{detail.workOrder.customer ?? "—"}</p>
                      <p className="font-sans text-[13px] text-[#71717B]">{detail.workOrder.title ?? "—"}</p>
                    </>
                  ) : (
                    <p className="font-sans text-[13px] uppercase text-[#71717B]">No work order is linked to this truck.</p>
                  )}
                </Panel>
              </div>
              <Panel title="Truck health breakdown">
                <div className="space-y-3">
                  {bars.map(([label, value]) => (
                    <div key={label}>
                      <div className="mb-1 flex justify-between font-sans text-[12px] uppercase text-[#C8C8C8]">
                        <span>{label}</span>
                        <span>{value}%</span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-[#18181B]">
                        <div className={`h-full ${barColor(value)}`} style={{ width: `${value}%` }} />
                      </div>
                    </div>
                  ))}
                  <p className="font-sans text-[12px] uppercase text-[#71717B]">
                    Weighted 30 / 25 / 20 / 15 / 10. Inventory is the share of consumables at or above their minimum.
                  </p>
                </div>
              </Panel>
              {detail.register ? (
                <Panel title="Last inventory & vehicle inspection · client records">
                  <Fact label="Last asset register count" value={detail.register.lastInventory ?? "—"} />
                  <Fact label="Submitted by" value={detail.register.submittedBy ?? "—"} />
                  <Fact label="Mileage" value={detail.register.mileage != null ? detail.register.mileage.toLocaleString("en-US") : "—"} />
                  <Fact label="Assets confirmed on truck" value={String(detail.register.assetsConfirmed ?? "—")} />
                  <Fact label="Last seen here, unconfirmed" value={String(detail.register.assetsUnconfirmed ?? "—")} />
                  <Fact label="Missing equipment" value={detail.register.missingEquipment ?? "—"} />
                  <Fact label="Out of service / needs service" value={String(detail.register.outOfService ?? "—")} />
                  <Fact label="Open repair request" value={detail.register.openRepair ?? "—"} />
                  <Fact label="Last vehicle inspection" value={detail.register.vehicleInspection ?? "—"} />
                  <Fact label="Mileage at inspection" value={detail.register.vehicleMileage ?? "—"} />
                  <Fact label="Last oil change" value={detail.register.lastOilChange ?? "—"} />
                  <Fact label="Registration current" value={detail.register.registrationCurrent ?? "—"} />
                  <Fact label="Scheduled maintenance done" value={detail.register.maintenanceDone ?? "—"} />
                  <Fact label="Open service recalls" value={detail.register.serviceRecalls ?? "—"} />
                </Panel>
              ) : null}
              <div className="grid gap-3 md:grid-cols-2">
                <Panel title="Next service due">
                  {detail.services.length === 0 ? (
                    <p className="font-sans text-[13px] uppercase text-[#71717B]">No calibration due dates on this truck.</p>
                  ) : (
                    detail.services.map((service) => (
                      <div key={service.label} className="mb-2 flex items-center justify-between gap-2">
                        <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">{service.label}</span>
                        <span className="font-sans text-[12px] text-[#C8C8C8]">{service.due ?? "—"}</span>
                        {service.days != null ? (
                          <DashboardBadge pill variant={fleetBadgeTone(service.tone)}>{service.days} days</DashboardBadge>
                        ) : null}
                      </div>
                    ))
                  )}
                </Panel>
                <Panel title="Recent activity · last 3">
                  {detail.activity.length === 0 ? (
                    <p className="font-sans text-[13px] uppercase text-[#71717B]">No inspections recorded on this truck.</p>
                  ) : (
                    detail.activity.map((row) => (
                      <div key={`${row.asset}-${row.when}`} className="mb-2 grid grid-cols-3 gap-2 font-sans text-[12px] uppercase">
                        <span className="text-[#E4E4E7]">{row.asset}</span>
                        <span className="text-[#C8C8C8]">{row.event}</span>
                        <span className="text-[#71717B]">{row.when ?? "—"}</span>
                      </div>
                    ))
                  )}
                </Panel>
              </div>
            </div>
          ) : null}
          {tab === "CHILD ASSETS" ? (
            <div>
              <div className="mb-3 flex items-center justify-between">
                <p className="font-sans text-[13px] uppercase text-[#C8C8C8]">
                  Child assets · {detail.children.length}
                  {needsReview ? ` · ${needsReview} need review` : ""}
                </p>
                <div className="flex gap-2">
                  <DashboardToolbarButton variant={childView === "CARDS" ? "primary" : "glass"} onClick={() => setChildView("CARDS")}>Cards</DashboardToolbarButton>
                  <DashboardToolbarButton variant={childView === "LIST" ? "primary" : "glass"} onClick={() => setChildView("LIST")}>List</DashboardToolbarButton>
                </div>
              </div>
              {detail.children.length === 0 ? (
                <p className="font-sans text-[13px] uppercase text-[#71717B]">No assets are assigned to this truck.</p>
              ) : childView === "LIST" ? (
                <div className="overflow-hidden rounded-lg border-[0.5px] border-[#27272A]">
                  {detail.children.map((row) => (
                    <ChildRow key={row.id} row={row} onMove={() => openMove(row)} onMissing={() => void missing(row)} />
                  ))}
                </div>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {detail.children.map((row) => (
                    <article key={row.id} className="rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">{row.assetLabel}</p>
                          <p className="font-sans text-[12px] uppercase text-[#71717B]">{row.equipmentType} · {row.assetCode}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <DashboardBadge pill variant={fleetBadgeTone(row.statusTone)}>{row.statusLabel}</DashboardBadge>
                          <AssetMenu row={row} onMove={() => openMove(row)} onMissing={() => void missing(row)} />
                        </div>
                      </div>
                      <p className="mt-3 font-sans text-[12px] uppercase text-[#C8C8C8]">
                        Calib {row.calibration} · Repair {row.repair}
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </div>
          ) : null}
          {tab === "INSPECTIONS" ? <SimpleList rows={detail.children.filter((row) => row.inspectionId)} empty="No inspections are tied to these assets." /> : null}
          {tab === "CALIBRATION" ? (
            <Panel title={`Calibration status · ${detail.children.filter((row) => row.calibration !== "N/A").length}`}>
              <div className="mb-3 flex justify-end">
                <DashboardToolbarButton variant="primary" onClick={() => router.push("/fleet/calibration")}>Add calibration</DashboardToolbarButton>
              </div>
              {detail.children.filter((row) => row.calibration !== "N/A").length === 0 ? (
                <p className="font-sans text-[13px] uppercase text-[#71717B]">No calibration records on this truck.</p>
              ) : (
                <div className="space-y-2">
                  {detail.children.filter((row) => row.calibration !== "N/A").map((row) => (
                    <div key={row.id} className="grid grid-cols-[1.4fr_auto_auto_auto] items-center gap-3 border-b-[0.5px] border-[#27272A] py-2">
                      <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">{row.assetCode} · {row.assetLabel}</span>
                      <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">{row.lastCalibration ?? "—"}</span>
                      <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">{row.nextDue ?? "—"}</span>
                      <DashboardBadge pill variant={row.calibration === "EXPIRED" ? "warning" : "success"}>
                        {row.dueDays != null && row.dueDays >= 0 && row.dueDays <= 14 ? `DUE IN ${row.dueDays} DAYS` : row.calibration}
                      </DashboardBadge>
                    </div>
                  ))}
                </div>
              )}
              <p className="mt-3 font-sans text-[12px] uppercase text-[#71717B]">
                Gas monitors require current calibration. Expired assets block dispatch when the job requires them.
              </p>
            </Panel>
          ) : null}
          {tab === "REPAIR REQUESTS" ? (
            <Panel title={`Repair requests · ${detail.card.name}`}>
              <div className="mb-3 flex justify-end">
                <DashboardToolbarButton variant="primary" onClick={() => router.push(`/fleet/repair-requests/new?truck=${encodeURIComponent(detail.card.name)}`)}>Create repair</DashboardToolbarButton>
              </div>
              {repairs.length === 0 ? (
                <p className="font-sans text-[13px] uppercase text-[#71717B]">
                  No repair requests are filed against this truck
                  {detail.register?.openRepair?.toUpperCase() === "YES" ? ", but the client's truck register marks a repair request open." : "."}
                </p>
              ) : (
                <div className="space-y-2">
                  {repairs.map((row) => (
                    <button key={row.id} type="button" onClick={() => router.push(`/fleet/repair-requests/${row.code}`)} className="grid w-full grid-cols-[auto_1.2fr_1fr_auto] items-center gap-3 border-b-[0.5px] border-[#27272A] py-2 text-left">
                      <span className="font-sans text-[13px] uppercase text-[#8EB4FF]">{row.code}</span>
                      <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">{row.assetLabel}</span>
                      <span className="truncate font-sans text-[12px] uppercase text-[#C8C8C8]">{row.issue}</span>
                      <DashboardBadge pill variant={fleetBadgeTone(row.statusTone)}>{row.statusLabel}</DashboardBadge>
                    </button>
                  ))}
                </div>
              )}
              <p className="mt-4 font-sans text-[12px] uppercase text-[#71717B]">
                Open {repairs.filter((row) => row.status !== "CLOSED" && row.status !== "CANCELLED").length} · On this truck {repairs.length}
              </p>
            </Panel>
          ) : null}
          {tab === "MOVEMENT" ? (
            <Panel title={`Movement log · ${(detail.movements?.length ?? 0) + detail.activity.length}`}>
              {(detail.movements?.length ?? 0) + detail.activity.length === 0 ? (
                <p className="font-sans text-[13px] uppercase text-[#71717B]">No movement is recorded for this truck.</p>
              ) : (
                <>
                  <div className="mb-2 grid grid-cols-5 gap-2 font-sans text-[12px] uppercase text-[#71717B]">
                    <span>What moved</span><span>From</span><span>To</span><span>Who</span><span>When / why</span>
                  </div>
                  {(detail.movements ?? []).map((row) => (
                    <div key={row.id} className="grid grid-cols-5 gap-2 border-b-[0.5px] border-[#27272A] py-2 font-sans text-[12px] uppercase">
                      <span className="text-[#E4E4E7]">{row.asset}</span>
                      <span className="text-[#C8C8C8]">{row.from}</span>
                      <span className="text-[#C8C8C8]">{row.to}</span>
                      <span className="text-[#C8C8C8]">{row.who}</span>
                      <span className="text-[#71717B]">{row.when.slice(0, 10)} · {row.why}</span>
                    </div>
                  ))}
                  {detail.activity.map((row) => (
                    <div key={`${row.asset}-${row.when}-${row.event}`} className="grid grid-cols-5 gap-2 border-b-[0.5px] border-[#27272A] py-2 font-sans text-[12px] uppercase">
                      <span className="text-[#E4E4E7]">{row.asset}</span>
                      <span className="text-[#C8C8C8]">{row.place ?? "—"}</span>
                      <span className="text-[#C8C8C8]">{card.name}</span>
                      <span className="text-[#C8C8C8]">{row.who ?? "—"}</span>
                      <span className="text-[#71717B]">{row.when ?? "—"} · {row.event}</span>
                    </div>
                  ))}
                </>
              )}
            </Panel>
          ) : null}
          {tab === "INVENTORY" ? (
            <Panel title={`Inventory · ${detail.inventory?.length ?? 0}`}>
              <form
                className="mb-4 grid gap-2 md:grid-cols-[1fr_120px_1fr_80px_80px_auto]"
                onSubmit={(event) => {
                  event.preventDefault();
                  void (async () => {
                    try {
                      await fleetApi.addTruckInventory(id, {
                        item: stock.item,
                        qty: Number(stock.qty),
                        minimum: Number(stock.minimum),
                        sku: stock.sku || undefined,
                        preferredVendor: stock.vendor || undefined,
                      });
                      setStock({ item: "", qty: "1", minimum: "1", sku: "", vendor: "" });
                      toastSuccess("Inventory item saved");
                      await load();
                    } catch (err) {
                      toastApiError(err);
                    }
                  })();
                }}
              >
                <input value={stock.item} onChange={(e) => setStock((s) => ({ ...s, item: e.target.value }))} placeholder="Item" className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] uppercase text-[#E4E4E7]" />
                <input value={stock.sku} onChange={(e) => setStock((s) => ({ ...s, sku: e.target.value }))} placeholder="SKU" className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] uppercase text-[#E4E4E7]" />
                <input value={stock.vendor} onChange={(e) => setStock((s) => ({ ...s, vendor: e.target.value }))} placeholder="Preferred vendor" className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] uppercase text-[#E4E4E7]" />
                <input value={stock.qty} onChange={(e) => setStock((s) => ({ ...s, qty: e.target.value }))} placeholder="Qty" className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] text-[#E4E4E7]" />
                <input value={stock.minimum} onChange={(e) => setStock((s) => ({ ...s, minimum: e.target.value }))} placeholder="Min" className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] text-[#E4E4E7]" />
                <DashboardToolbarButton variant="primary" type="submit">Add item</DashboardToolbarButton>
              </form>
              {(detail.inventory ?? []).length === 0 ? (
                <p className="font-sans text-[13px] uppercase text-[#71717B]">No consumables are recorded on this truck.</p>
              ) : (
                (detail.inventory ?? []).filter((item) => item.tracked !== false).map((item) => {
                  const needed = Math.max(item.minimum - item.qty, item.minimum || 1);
                  const sku = item.sku || item.item;
                  return (
                    <div key={item.id} className="grid grid-cols-[1.4fr_auto_auto_auto] items-center gap-3 border-b-[0.5px] border-[#27272A] py-2">
                      <div>
                        <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">{item.item}</span>
                        {item.sku ? <span className="ml-2 font-sans text-[12px] uppercase text-[#71717B]">{item.sku}</span> : null}
                      </div>
                      <span className="font-sans text-[13px] text-[#C8C8C8]">{item.qty}</span>
                      <span className={item.qty < item.minimum ? "font-sans text-[13px] text-[#FF8A9A]" : "font-sans text-[13px] text-[#71717B]"}>min {item.minimum}</span>
                      <DashboardRowActionMenu
                        items={[
                          { id: "open", label: "Open", onSelect: () => { setInvAction({ kind: "docs", itemId: item.id }); setInvValue(""); } },
                          { id: "count", label: "Adjust count", onSelect: () => { setInvAction({ kind: "count", itemId: item.id }); setInvValue(String(item.qty)); } },
                          { id: "min", label: "Set minimum", onSelect: () => { setInvAction({ kind: "min", itemId: item.id }); setInvValue(String(item.minimum)); } },
                          {
                            id: "po",
                            label: "Raise purchase order",
                            hint: `Opens add purchase order · ${sku} x${needed}${item.preferredVendor ? ` · ${item.preferredVendor}` : " · preferred vendor"}`,
                            onSelect: () => { setInvAction({ kind: "po", itemId: item.id }); setInvValue(String(needed)); setInvExtra(item.preferredVendor ?? ""); },
                          },
                          { id: "move", label: "Move stock", onSelect: () => { setInvAction({ kind: "move", itemId: item.id }); setInvValue("1"); setInvExtra(""); } },
                          { id: "stop", label: "Stop tracking", destructive: true, onSelect: () => void fleetApi.updateTruckInventory(id, item.id, { tracked: false }).then(() => { toastSuccess(`${item.item} is no longer tracked`); return load(); }).catch(toastApiError) },
                        ]}
                      />
                    </div>
                  );
                })
              )}
            </Panel>
          ) : null}
          {tab === "DOCUMENTS" ? (
            <Panel title={`Documents · ${detail.documents?.length ?? 0}`}>
              {(detail.documents ?? []).length === 0 ? (
                <div className="flex min-h-40 flex-col items-center justify-center rounded-lg border-[0.5px] border-dashed border-[#27272A] text-center">
                  <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">No documents attached</p>
                  <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">Upload a truck document to see it here.</p>
                </div>
              ) : (
                <ul className="mb-3 space-y-2">
                  {(detail.documents ?? []).map((doc) => (
                    <li key={doc.id}>
                      <a href={doc.url} className="font-sans text-[13px] uppercase text-[#8EB4FF]" target="_blank" rel="noreferrer">{doc.name}</a>
                    </li>
                  ))}
                </ul>
              )}
              <label className="mt-3 inline-flex cursor-pointer rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">
                Upload document
                <input
                  type="file"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    void (async () => {
                      try {
                        const contentBase64 = await fileToBase64(file);
                        const uploaded = await crmApi.uploadFile({
                          folder: "fleet-trucks",
                          fileName: file.name,
                          mimeType: file.type || "application/octet-stream",
                          contentBase64,
                        });
                        await fleetApi.addTruckDocument(id, { name: file.name, url: uploaded.data.url });
                        toastSuccess("Document saved");
                        await load();
                      } catch (err) {
                        toastApiError(err);
                      }
                    })();
                  }}
                />
              </label>
              <ul className="mt-4 space-y-2 font-sans text-[13px] uppercase text-[#C8C8C8]">
                {["Registration", "Insurance certificate", "DOT inspection record", "Driver qualification file", "Title"].map((item) => (
                  <li key={item}>○ {item}</li>
                ))}
              </ul>
            </Panel>
          ) : null}
          {tab === "AUDIT LOG" ? (
            <Panel title={`Audit log · ${detail.audit?.length ?? 0}`}>
              {(detail.audit ?? []).length === 0 ? (
                <p className="font-sans text-[13px] uppercase text-[#71717B]">No truck changes have been recorded yet.</p>
              ) : (
                (detail.audit ?? []).map((row) => (
                  <div key={row.id} className="grid grid-cols-4 gap-2 border-b-[0.5px] border-[#27272A] py-2 font-sans text-[12px] uppercase">
                    <span className="text-[#E4E4E7]">{row.field}</span>
                    <span className="text-[#C8C8C8]">{row.from} → {row.to}</span>
                    <span className="text-[#C8C8C8]">{row.who}</span>
                    <span className="text-[#71717B]">{row.when.slice(0, 16).replace("T", " ")}</span>
                  </div>
                ))
              )}
              <p className="mt-3 font-sans text-[12px] uppercase text-[#71717B]">
                Changes are kept with the acting user, timestamp, and before / after values.
              </p>
            </Panel>
          ) : null}
        </div>
        <aside className="h-fit rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] p-4">
          <p className="mb-3 font-sans text-[13px] uppercase text-[#E4E4E7]">Actions</p>
          <div className="space-y-2">
            <button type="button" onClick={() => setAssignOpen(true)} className="w-full rounded-lg bg-[#E4E4E7] py-2 font-sans text-[12px] uppercase text-[#09090B]">
              Reassign technician
            </button>
            <Action onClick={() => setAssignOpen(true)}>Edit truck</Action>
            <Action onClick={() => router.push("/fleet/repair-requests")}>Send to shop</Action>
            <Action onClick={() => window.print()}>Print manifest</Action>
            <Action onClick={exportChildren}>Export asset list</Action>
            <Action disabled>View on map</Action>
            <button
              type="button"
              disabled={busy || card.kind !== "TRUCK"}
              onClick={() => void deactivate()}
              className="w-full rounded-lg border-[0.5px] border-[#5C1F1F] py-2 font-sans text-[12px] uppercase text-[#FF8A9A] disabled:opacity-40"
            >
              Deactivate truck
            </button>
          </div>
        </aside>
      </div>

      <DashboardModal
        open={assignOpen}
        onClose={() => setAssignOpen(false)}
        title="Reassign technician"
        footer={
          <button type="button" disabled={busy || !employeeId} onClick={() => void assign()} className="rounded-lg bg-[#E4E4E7] px-4 py-2 font-sans text-[12px] uppercase text-[#09090B] disabled:opacity-40">
            Assign
          </button>
        }
      >
        <select
          value={employeeId}
          onChange={(event) => setEmployeeId(event.target.value)}
          className="w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] uppercase text-[#E4E4E7]"
        >
          {detail.employees.map((employee) => (
            <option key={employee.id} value={employee.id}>
              {employee.name}{employee.assignedTruck ? ` · ${employee.assignedTruck}` : ""}
            </option>
          ))}
        </select>
      </DashboardModal>
      <InventoryActionModal
        truckId={id}
        item={(detail.inventory ?? []).find((row) => row.id === invAction?.itemId) ?? null}
        action={invAction?.kind ?? null}
        value={invValue}
        extra={invExtra}
        onValue={setInvValue}
        onExtra={setInvExtra}
        onClose={() => setInvAction(null)}
        onDone={async () => {
          setInvAction(null);
          await load();
        }}
      />
    </div>
  );
}

function fileToBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result ?? "");
      resolve(raw.includes(",") ? raw.slice(raw.indexOf(",") + 1) : raw);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function AssetMenu({ row, onMove, onMissing }: { row: FleetAsset; onMove: () => void; onMissing: () => void }) {
  return (
    <DashboardRowActionMenu
      items={[
        { id: "open", label: "Open asset", onSelect: () => (window.location.href = `/fleet/assets/${encodeURIComponent(row.assetCode)}/edit`) },
        { id: "move", label: "Move", onSelect: onMove },
        { id: "cal", label: "Add calibration", onSelect: () => (window.location.href = "/fleet/calibration") },
        { id: "insp", label: "Add inspection", onSelect: () => (window.location.href = "/fleet/inspections/new") },
        { id: "repair", label: "Create repair", onSelect: () => (window.location.href = "/fleet/repair-requests") },
        {
          id: "oos",
          label: "Mark out of service",
          onSelect: () => {
            if (!row.calibrationId) return;
            void fleetApi.markCalibrationOutOfService(row.calibrationId).then(() => window.location.reload());
          },
        },
        { id: "missing", label: "Mark missing", destructive: true, onSelect: onMissing },
      ]}
    />
  );
}

function InventoryActionModal({
  truckId, item, action, value, extra, onValue, onExtra, onClose, onDone,
}: {
  truckId: string;
  item: FleetTruckDetail["inventory"] extends Array<infer T> | undefined ? T | null : null;
  action: "count" | "min" | "po" | "move" | "docs" | null;
  value: string;
  extra: string;
  onValue: (value: string) => void;
  onExtra: (value: string) => void;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  if (!item || !action) return null;
  const current = item;
  const needed = Math.max(current.minimum - current.qty, current.minimum || 1);
  async function save() {
    try {
      if (action === "count") await fleetApi.updateTruckInventory(truckId, current.id, { qty: Number(value) });
      if (action === "min") await fleetApi.updateTruckInventory(truckId, current.id, { minimum: Number(value) });
      if (action === "po") {
        if (extra.trim()) await fleetApi.updateTruckInventory(truckId, current.id, { preferredVendor: extra.trim() });
        await fleetApi.updateTruckInventory(truckId, current.id, { purchaseQty: Number(value) || needed });
        toastSuccess(`Purchase request saved for ${current.item}`);
      }
      if (action === "move") {
        await fleetApi.moveTruckInventory(truckId, current.id, { to: extra.trim(), qty: Number(value) || 1 });
        toastSuccess(`${current.item} moved to ${extra.trim()}`);
      }
      if (action !== "po" && action !== "move" && action !== "docs") toastSuccess(`${current.item} updated`);
      await onDone();
    } catch (err) {
      toastApiError(err);
    }
  }
  async function upload(file: File) {
    const contentBase64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    const uploaded = await crmApi.uploadFile({ folder: "fleet-inventory", fileName: file.name, mimeType: file.type, contentBase64 });
    await fleetApi.addTruckInventoryDocument(truckId, current.id, { type: "DOCUMENT", name: file.name, url: uploaded.data.url });
    toastSuccess("Document uploaded");
    await onDone();
  }
  const title = action === "count" ? "Adjust count" : action === "min" ? "Set minimum" : action === "po" ? "Raise purchase order" : action === "move" ? "Move stock" : `Documents · ${current.sku || current.item}`;
  return (
    <DashboardModal open onClose={onClose} title={title} widthClassName="max-w-md" footer={action === "docs" ? undefined : (
      <div className="flex justify-end gap-2">
        <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
        <DashboardToolbarButton variant="primary" onClick={() => void save()}>Save</DashboardToolbarButton>
      </div>
    )}>
      {action === "docs" ? (
        <div className="space-y-3">
          {(current.documents ?? []).length === 0 ? <p className="font-sans text-[13px] uppercase text-[#71717B]">No documents on this item.</p> : null}
          {(current.documents ?? []).map((doc) => (
            <div key={doc.id} className="flex items-center justify-between gap-3 border-b-[0.5px] border-[#27272A] py-2">
              <div>
                <p className="font-sans text-[12px] uppercase text-[#71717B]">{doc.type}</p>
                <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">{doc.name}</p>
              </div>
              {doc.url ? <a href={doc.url} target="_blank" rel="noreferrer" className="font-sans text-[12px] uppercase text-[#8EB4FF]">Open</a> : null}
            </div>
          ))}
          <label className="inline-flex cursor-pointer font-sans text-[13px] uppercase text-[#8EB4FF]">
            + Upload document
            <input type="file" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; if (file) void upload(file).catch(toastApiError); }} />
          </label>
        </div>
      ) : (
        <div className="space-y-3">
          {action === "po" ? (
            <p className="font-sans text-[12px] uppercase text-[#71717B]">
              {current.sku || current.item} x{value || needed}{extra ? ` · ${extra}` : current.preferredVendor ? ` · ${current.preferredVendor}` : ""}
            </p>
          ) : null}
          <input value={value} onChange={(e) => onValue(e.target.value)} placeholder={action === "move" ? "Quantity" : "Quantity"} className="w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] text-[#E4E4E7]" />
          {action === "po" || action === "move" ? (
            <input value={extra} onChange={(e) => onExtra(e.target.value)} placeholder={action === "move" ? "Destination truck or location" : "Preferred vendor"} className="w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] uppercase text-[#E4E4E7]" />
          ) : null}
        </div>
      )}
    </DashboardModal>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] p-4">
      <h2 className="mb-3 font-sans text-[13px] uppercase tracking-[0.06em] text-[#E4E4E7]">{title}</h2>
      {children}
    </section>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="mb-2 flex justify-between gap-3 font-sans text-[13px] uppercase">
      <span className="text-[#71717B]">{label}</span>
      <span className="text-[#E4E4E7]">{value}</span>
    </div>
  );
}

function Action({ children, onClick, disabled }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="w-full rounded-lg border-[0.5px] border-[#27272A] py-2 font-sans text-[12px] uppercase text-[#E4E4E7] disabled:opacity-40">
      {children}
    </button>
  );
}

function ChildRow({ row, onMove, onMissing }: { row: FleetAsset; onMove?: () => void; onMissing?: () => void }) {
  return (
    <div className="grid grid-cols-[1.4fr_1fr_auto_auto] items-center gap-3 border-b-[0.5px] border-[#27272A] px-4 py-3 last:border-b-0">
      <div>
        <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">{row.assetLabel}</p>
        <p className="font-sans text-[12px] uppercase text-[#71717B]">{row.assetCode}</p>
      </div>
      <p className="font-sans text-[13px] uppercase text-[#C8C8C8]">{row.equipmentType}</p>
      <DashboardBadge pill variant={fleetBadgeTone(row.statusTone)}>{row.statusLabel}</DashboardBadge>
      {onMove && onMissing ? <AssetMenu row={row} onMove={onMove} onMissing={onMissing} /> : null}
    </div>
  );
}

function SimpleList({ rows, empty }: { rows: FleetAsset[]; empty: string }) {
  if (rows.length === 0) return <p className="font-sans text-[13px] uppercase text-[#71717B]">{empty}</p>;
  return (
    <div className="overflow-hidden rounded-lg border-[0.5px] border-[#27272A]">
      {rows.map((row) => (
        <ChildRow key={row.id} row={row} />
      ))}
    </div>
  );
}
