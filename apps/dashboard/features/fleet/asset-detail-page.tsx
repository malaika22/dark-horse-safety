"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { DashboardBadge, DashboardModal, DashboardRowActionMenu, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { fleetApi, type FleetAssetDetail } from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { PageLoader } from "@/features/loading/brand-loader";
import { CrmLoadFailedState } from "@/features/crm/crm-states";
import { useSession } from "@/features/app-shell/session-context";
import { formatYardDate, formatYardDateTime, yardDateTimeToIso } from "@/lib/yard-time";
const TABS = ["OVERVIEW", "CALIBRATION & DATES", "HISTORY", "WORK ORDERS", "MOVEMENT", "INCIDENTS", "DOCUMENTS", "PHOTOS", "NOTES"] as const;

/** Yard (Texas) day; date-only values keep their day. */
function shortDate(value: string) {
  return formatYardDate(value).toUpperCase();
}

/** Yard date and time ("… CT") for real timestamps (moves, notes). */
function shortDateTime(value: string) {
  return formatYardDateTime(value).toUpperCase();
}

/** Readiness colours: green from 85, amber from 60, red below. */
function scoreColor(value: number | null) {
  if (value == null) return "#71717B";
  return value >= 85 ? "#3DDC97" : value >= 60 ? "#E8C547" : "#FF6B7A";
}

function statusTone(status: string) {
  const value = status.toUpperCase();
  if (value === "READY" || value === "STOCKED") return "success" as const;
  if (value === "OUT OF SERVICE" || value === "RETIRED" || value === "CRITICAL") return "error" as const;
  return "warning" as const;
}

export function AssetDetailPage({ code }: { code: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { user } = useSession();
  // Everything but notes is admins and supervisors only (the API refuses others).
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [loading, setLoading] = React.useState(true);
  const [detail, setDetail] = React.useState<FleetAssetDetail | null>(null);
  const [failure, setFailure] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState<(typeof TABS)[number]>("OVERVIEW");
  const [note, setNote] = React.useState("");
  const [action, setAction] = React.useState<null | "checkout" | "checkin" | "oos" | "missing" | "retire" | "cal">(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    setFailure(null);
    try {
      const res = await fleetApi.getAsset(code);
      setDetail(res.data);
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Couldn't load this asset.");
      setDetail(null);
    } finally {
      setLoading(false);
    }
  }, [code]);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    const requested = params.get("action");
    if (!canManage) return;
    if (
      requested === "checkout" ||
      requested === "checkin" ||
      requested === "oos" ||
      requested === "missing" ||
      requested === "retire" ||
      requested === "cal"
    ) {
      setAction(requested);
    }
  }, [params, canManage]);

  if (!loading && !detail) {
    return (
      <div className="space-y-3 bg-shell p-3 sm:p-5">
        <CrmLoadFailedState description={failure ?? "Couldn't load this asset."} onRetry={() => void load()} />
        <Link href="/fleet/assets" className="font-sans text-[12px] uppercase text-[#8EB4FF]">Back to assets</Link>
      </div>
    );
  }

  if (loading || !detail) {
    return (
      <PageLoader label="Loading asset" />
    );
  }

  const asset = detail.asset;
  const record = detail.record;
  const index = detail.peers.indexOf(asset.assetCode);
  const prev = index > 0 ? detail.peers[index - 1] : null;
  const next = index >= 0 && index < detail.peers.length - 1 ? detail.peers[index + 1] : null;
  const score = record.weighted;
  const status = (asset.status || "").toUpperCase();
  const outOfService = status === "OUT OF SERVICE" || status === "RETIRED";
  const checkedOut = Boolean(asset.checkedOutTo);
  const historyCount = (record.historyTotal ?? record.history.length) + (detail.maintenance?.length ?? 0);
  const codeParam = encodeURIComponent(asset.assetCode);
  const closeAction = () => {
    setAction(null);
    // Drop ?action= so a refresh doesn't reopen the dialog.
    if (params.get("action")) router.replace(pathname);
  };

  async function saveNote() {
    if (!note.trim()) return;
    try {
      await fleetApi.addAssetNote(asset.assetCode, note.trim());
      setNote("");
      toastSuccess("Note saved");
      await load();
    } catch (err) {
      toastApiError(err);
    }
  }

  return (
    <div className="space-y-4 bg-shell p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] uppercase text-[#E4E4E7]">{asset.assetCode}</span>
          {index >= 0 ? (
            <>
              <button type="button" disabled={!prev} onClick={() => prev && router.push(`/fleet/assets/${encodeURIComponent(prev)}`)} className="rounded border-[0.5px] border-[#27272A] px-2 py-1 text-[#E4E4E7] disabled:opacity-40">‹</button>
              <span className="font-sans text-[12px] uppercase text-[#71717B]">{index + 1} of {detail.peers.length}</span>
              <button type="button" disabled={!next} onClick={() => next && router.push(`/fleet/assets/${encodeURIComponent(next)}`)} className="rounded border-[0.5px] border-[#27272A] px-2 py-1 text-[#E4E4E7] disabled:opacity-40">›</button>
            </>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <DashboardRowActionMenu
            items={[
              ...(canManage
                ? [
                    { id: "edit", label: "Edit", onSelect: () => router.push(`/fleet/assets/${codeParam}/edit`) },
                    { id: "move", label: "Move", onSelect: () => router.push(`/fleet/assets/${codeParam}/move`) },
                  ]
                : []),
              ...(canManage && !checkedOut && !outOfService ? [{ id: "out", label: "Check out", onSelect: () => setAction("checkout") }] : []),
              ...(canManage && checkedOut ? [{ id: "in", label: "Check in", onSelect: () => setAction("checkin") }] : []),
              ...(canManage
                ? [
                    { id: "cal", label: "Mark calibration complete", onSelect: () => setAction("cal") },
                    { id: "insp", label: "Add inspection", onSelect: () => router.push(`/fleet/inspections/new?asset=${codeParam}`) },
                    { id: "repair", label: "Create repair request", onSelect: () => router.push(`/fleet/repair-requests/new?asset=${codeParam}`) },
                  ]
                : []),
              { id: "note", label: "Add note", onSelect: () => setTab("NOTES") },
              ...(detail.from ? [{ id: "truck", label: "View parent truck", onSelect: () => router.push(`/fleet/trucks/${detail.from!.id}`) }] : []),
              ...(canManage && !outOfService ? [{ id: "oos", label: "Mark out of service", destructive: true, onSelect: () => setAction("oos") }] : []),
              ...(canManage ? [{ id: "missing", label: "Mark missing", destructive: true, onSelect: () => setAction("missing") }] : []),
              ...(canManage && status !== "RETIRED" ? [{ id: "retire", label: "Retire asset", destructive: true, onSelect: () => setAction("retire") }] : []),
            ]}
          />
          {canManage ? (
            <>
              <DashboardToolbarButton onClick={() => router.push(`/fleet/assets/${codeParam}/edit`)}>Edit asset</DashboardToolbarButton>
              <DashboardToolbarButton variant="primary" onClick={() => router.push(`/fleet/assets/${codeParam}/move`)}>Move asset</DashboardToolbarButton>
            </>
          ) : null}
        </div>
      </div>

      <section className="grid gap-4 rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] p-4 lg:grid-cols-[1fr_180px]">
        <div>
          <h1 className="font-sans text-[20px] uppercase text-[#E4E4E7]">{asset.name}</h1>
          <div className="mt-3 grid gap-3 font-sans text-[12px] uppercase text-[#C8C8C8] sm:grid-cols-4">
            <Info label="Serial" value={asset.serial || "—"} />
            <Info label="Location" value={asset.checkedOutTo ? `Checked out · ${asset.checkedOutTo}` : asset.home ? `On ${asset.home}` : "—"} />
            <Info label="Home" value={asset.home || "—"} />
            <Info label="Technician" value={asset.technician || "—"} />
          </div>
        </div>
        <div className="text-right">
          <div className="font-sans text-[28px]" style={{ color: scoreColor(score) }}>{score != null ? `${score}%` : "—"}</div>
          <DashboardBadge pill variant={status ? statusTone(status) : "neutral"}>{status || "—"}</DashboardBadge>
          <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">Readiness</p>
        </div>
      </section>

      <div className="flex flex-wrap gap-2">
        {TABS.map((item) => (
          <button key={item} type="button" onClick={() => setTab(item)} className={`rounded-full px-3 py-1 font-sans text-[12px] uppercase ${tab === item ? "bg-[#E4E4E7] text-[#09090B]" : "bg-[#18181B] text-[#C8C8C8]"}`}>
            {item}
            {item === "HISTORY" ? ` ${historyCount}` : ""}
            {item === "MOVEMENT" ? ` ${record.movements.length + (detail.rentals?.length ?? 0)}` : ""}
            {item === "INCIDENTS" ? ` ${record.incidents.length}` : ""}
            {item === "DOCUMENTS" ? ` ${record.documents.length}` : ""}
            {item === "PHOTOS" ? ` ${detail.photoTotal ?? 0}` : ""}
            {item === "WORK ORDERS" ? ` ${detail.linkedWorkOrders?.length ?? 0}` : ""}
            {item === "NOTES" ? ` ${record.notes.length}` : ""}
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
        <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] p-4">
          {tab === "OVERVIEW" ? (
            <div className="grid gap-4 font-sans text-[13px] uppercase text-[#C8C8C8] sm:grid-cols-3">
              <Info label="Category" value={asset.category || asset.equipmentType} />
              <Info label="Type" value={asset.kind} />
              <Info label="Status" value={asset.status || "—"} />
              <Info label="Condition" value={asset.condition || "—"} />
              <Info label="Assigned tech" value={asset.technician || "—"} />
              <Info label="Vendor" value={asset.vendor || asset.preferredVendor || "—"} />
              <Info label="Replacement value" value={asset.replacementValue == null ? "—" : `$${asset.replacementValue.toLocaleString()}`} />
              <Info label="Purchase date" value={asset.purchaseDate || "—"} />
              {detail.clientRecord?.length ? (
                <div className="sm:col-span-3">
                  <h3 className="mb-2 mt-2 text-[12px] text-[#71717B]">From the client&apos;s records</h3>
                  <div className="grid gap-4 sm:grid-cols-3">
                    {detail.clientRecord.map((row) => (
                      <Info key={row.label} label={row.label} value={row.value} />
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
          {tab === "CALIBRATION & DATES" ? (
            <div className="grid gap-4 font-sans text-[13px] uppercase text-[#C8C8C8] sm:grid-cols-3">
              <Info label="Last calibration" value={shortDate(record.calibrationDate)} />
              <Info label="Next due" value={shortDate(record.nextCalibrationDue)} />
              <Info label="Result" value={asset.calibration} />
              <Info label="Bump test" value={shortDate(record.bumpTestDate)} />
              <Info label="Frequency" value={record.calibrationInterval || "—"} />
              <Info label="Bump result" value={record.bumpResult || "—"} />
              {record.clocks.map((clock) => (
                <Info key={clock.test} label={clock.test} value={`${shortDate(clock.lastDone)} → ${shortDate(clock.nextDue)} · ${clock.result || "—"}`} />
              ))}
            </div>
          ) : null}
          {tab === "HISTORY" ? (
            <div className="space-y-3">
            {(record.historyTotal ?? 0) > record.history.length ? (
              <p className="font-sans text-[12px] uppercase text-[#71717B]">Latest {record.history.length} of {record.historyTotal} inspections, calibrations and repairs</p>
            ) : null}
            <Rows
              empty="No inspections, calibrations, repairs or maintenance on this asset."
              rows={[
                ...record.history.map((row) => ({ key: row.id, title: `${row.code} · ${row.label}`, meta: `${shortDate(row.date)} · ${row.result.replace(/_/g, " ")}`, href: row.href })),
                ...(detail.maintenance ?? []).map((row) => ({
                  title: `Maintenance · ${row.description || "Vehicle maintenance"}`,
                  meta: [shortDate(row.date), row.cost != null ? `$${row.cost.toFixed(2)}` : "", row.mileage != null ? `${row.mileage.toLocaleString("en-US")} mi` : "", row.submittedBy, row.submission].filter(Boolean).join(" · "),
                })),
              ]}
            />
            </div>
          ) : null}
          {tab === "WORK ORDERS" ? <Rows empty="No work orders list this asset." rows={(detail.linkedWorkOrders ?? []).map((row) => ({ title: row.code, meta: [shortDate(row.date), row.customer].filter(Boolean).join(" · "), href: `/operations/work-orders/${row.id}` }))} /> : null}
          {tab === "MOVEMENT" ? (
            <Rows
              empty="No recorded moves."
              rows={[
                ...record.movements.map((row) => ({ title: `${row.from || "—"} → ${row.to || "—"}`, meta: `${row.who} · ${shortDateTime(row.when)} · ${row.why}` })),
                ...(detail.rentals ?? []).map((row) => ({
                  title: `Rental report · ${row.direction || "Equipment report"}`,
                  meta: [shortDate(row.date), row.customer, row.workOrder ? `WO ${row.workOrder}` : "", row.condition, row.submission].filter(Boolean).join(" · "),
                })),
              ]}
            />
          ) : null}
          {tab === "INCIDENTS" ? <Rows empty="No failed inspections or repair requests." rows={record.incidents.map((row) => ({ key: row.id, title: `${row.code} · ${row.severity}${row.status ? ` · ${row.status.replace(/_/g, " ")}` : ""}`, meta: `${row.summary || "Logged from the fleet record"} · ${shortDate(row.date)}`, href: row.href }))} /> : null}
          {tab === "DOCUMENTS" ? <Rows empty="No documents attached." rows={record.documents.map((row) => ({ title: row.name, meta: `${row.type} · ${row.expiry || "No expiry"} · ${row.status || "—"}`, href: row.url }))} /> : null}
          {tab === "PHOTOS" ? (
            detail.photos?.length ? (
              <div className="space-y-3">
                {(detail.photoTotal ?? 0) > detail.photos.length ? (
                  <p className="font-sans text-[12px] uppercase text-[#71717B]">Latest {detail.photos.length} of {detail.photoTotal} photos from GoCanvas inspection forms</p>
                ) : null}
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                  {detail.photos.map((photo) => (
                    <a key={photo.url} href={photo.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border-[0.5px] border-[#27272A] bg-[#141414]">
                      {/* eslint-disable-next-line @next/next/no-img-element -- R2 photos, not optimised by next/image */}
                      <img src={photo.url} alt={[photo.formName, photo.columnName].filter(Boolean).join(" · ") || "Asset photo"} loading="lazy" className="h-24 w-full object-cover" />
                      <span className="block truncate px-2 py-1 font-sans text-[11px] uppercase text-[#71717B]">{photo.columnName ?? photo.kind ?? "Photo"}</span>
                    </a>
                  ))}
                </div>
              </div>
            ) : (
              <Rows empty="No photos tied to this asset in the handoff." rows={[]} />
            )
          ) : null}
          {tab === "NOTES" ? (
            <div className="space-y-3">
              <Rows empty="No notes yet." rows={record.notes.map((row) => ({ key: row.id, title: row.text, meta: row.at ? shortDateTime(row.at) : "—" }))} />
              <div className="flex gap-2">
                <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Add a note" className="h-10 flex-1 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase text-[#E4E4E7]" />
                <DashboardToolbarButton variant="primary" onClick={() => void saveNote()}>Save note</DashboardToolbarButton>
              </div>
            </div>
          ) : null}
        </section>
        <aside className="rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] p-4">
          <h2 className="mb-3 font-sans text-[13px] uppercase text-[#E4E4E7]">Health / readiness</h2>
          <div className="space-y-3">
            {record.health.map((row) => (
              <div key={row.label}>
                <div className="mb-1 flex justify-between font-sans text-[12px] uppercase text-[#C8C8C8]"><span>{row.label}</span><span>{row.value}%</span></div>
                <div className="h-1.5 overflow-hidden rounded-full bg-[#18181B]"><div className="h-full" style={{ width: `${row.value}%`, backgroundColor: scoreColor(row.value) }} /></div>
              </div>
            ))}
          </div>
          <p className="mt-3 font-sans text-[12px] uppercase text-[#71717B]">Readiness · {record.readinessNote ?? (record.weighted != null ? `${record.weighted}%` : "—")}</p>
          {!canManage ? null : checkedOut || !outOfService ? (
            <DashboardToolbarButton className="mt-4" onClick={() => setAction(checkedOut ? "checkin" : "checkout")}>
              {checkedOut ? `Check in from ${asset.checkedOutTo}` : "Check out"}
            </DashboardToolbarButton>
          ) : (
            <p className="mt-4 font-sans text-[12px] uppercase text-[#71717B]">Out of service: can&apos;t be checked out</p>
          )}
        </aside>
      </div>
      <AssetActionModal
        key={action ?? "closed"}
        action={action}
        detail={detail}
        people={detail.employees.map((person) => person.name)}
        places={detail.places.map((place) => place.name)}
        onClose={closeAction}
        onDone={() => { closeAction(); void load(); }}
      />
    </div>
  );
}

const fieldClass = "mt-1 h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase text-[#E4E4E7]";

function AssetActionModal({
  action, detail, people, places, onClose, onDone,
}: {
  action: null | "checkout" | "checkin" | "oos" | "missing" | "retire" | "cal";
  detail: FleetAssetDetail;
  people: string[];
  places: string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const asset = detail.asset;
  const [person, setPerson] = React.useState(asset.technician || people[0] || "");
  const [when, setWhen] = React.useState("");
  const [due, setDue] = React.useState("");
  const [reference, setReference] = React.useState("");
  const [destination, setDestination] = React.useState(asset.home || places[0] || "");
  const [reason, setReason] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [result, setResult] = React.useState("PASS");
  const [createRepair, setCreateRepair] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [success, setSuccess] = React.useState<string | null>(null);

  async function readinessOf(name: string) {
    const overview = await fleetApi.trucksOverview().catch(() => null);
    return overview?.data.cards.find((card) => card.name.toUpperCase() === name.toUpperCase())?.readiness ?? null;
  }

  async function submit() {
    if (!action) return;
    if ((action === "checkout" || action === "checkin" || action === "cal") && !person.trim()) {
      setError("A person is required. Your other entries are preserved.");
      return;
    }
    if ((action === "oos" || action === "missing" || action === "retire") && !reason.trim()) {
      setError("A reason is required. Your other entries are preserved.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const home = asset.home || destination;
      if (action === "checkout") {
        await fleetApi.checkoutAsset(asset.assetCode, { technician: person.trim(), due: due || undefined, reference: reference.trim() || undefined });
        // The checkout itself has no notes field; keep them on the asset like check-in does.
        if (notes.trim()) await fleetApi.addAssetNote(asset.assetCode, `CHECK OUT · ${notes.trim()}`);
      }
      if (action === "checkin") {
        await fleetApi.checkInAsset(asset.assetCode);
        if (notes.trim() || reason.trim()) {
          await fleetApi.addAssetNote(asset.assetCode, `CHECK IN · ${reason || "NO CONDITION NOTED"}${notes.trim() ? ` · ${notes.trim()}` : ""}`);
        }
        if (destination && asset.home && destination.toUpperCase() !== asset.home.toUpperCase()) {
          try {
            await fleetApi.moveAsset(asset.assetCode, { to: destination, reason: reason.trim() || "CHECK IN" });
          } catch {
            setError(`${asset.assetCode} was checked in. The move to ${destination} did not complete.`);
            return;
          }
        }
      }
      if (action === "oos") {
        await fleetApi.bulkAssets({ codes: [asset.assetCode], action: "OUT_OF_SERVICE" });
        await fleetApi.addAssetNote(asset.assetCode, `OUT OF SERVICE · ${reason.trim()}`);
        if (createRepair) {
          await fleetApi.createRepair({ assetCode: asset.assetCode, assetLabel: asset.name, parentTruck: home || undefined, issue: reason.trim(), issueType: "OUT OF SERVICE" });
        }
      }
      if (action === "missing") {
        await fleetApi.reportMissing({
          assetCode: asset.assetCode,
          assetLabel: asset.name,
          replacementValue: asset.replacementValue ?? 0,
          lastTruck: home || undefined,
          lastHolder: asset.technician || person.trim() || undefined,
        });
        await fleetApi.addAssetNote(asset.assetCode, `MARKED MISSING · ${reason.trim()}`);
      }
      if (action === "retire") {
        await fleetApi.retireAsset(asset.assetCode);
        await fleetApi.addAssetNote(asset.assetCode, `RETIRED · ${reason.trim()}`);
      }
      if (action === "cal") {
        await fleetApi.createCalibration({
          assetCode: asset.assetCode,
          assetLabel: asset.name,
          serial: asset.serial || undefined,
          model: asset.model || undefined,
          parentTruck: home || undefined,
          technician: person.trim(),
          result,
          lastCalAt: (when && yardDateTimeToIso(when)) || new Date().toISOString(),
          notes: notes.trim() || undefined,
          calType: "FULL CALIBRATION",
        });
      }
      const score = home ? await readinessOf(home) : null;
      const readiness = score != null ? ` ${home} readiness is now ${score}%.` : "";
      const copy = {
        checkout: `${asset.assetCode} checked out to ${person.trim()}.${due ? ` Due back ${due}.` : ""}${readiness}`,
        checkin: `${asset.assetCode} returned to ${home || "its home"}.${readiness}`,
        oos: `${asset.assetCode} marked out of service.${readiness}`,
        missing: `${asset.assetCode} marked missing.${asset.replacementValue != null ? ` Value on the record is $${asset.replacementValue.toLocaleString()}.` : ""}`,
        retire: `${asset.assetCode} retired. History is kept. This action cannot be reversed.`,
        cal: `${asset.assetCode} calibration recorded.${readiness}`,
      }[action];
      setSuccess(copy);
      toastSuccess(copy);
    } catch (err) {
      setError("Couldn't complete this action. Your entries are preserved.");
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  const titles = {
    checkout: "Check out equipment",
    checkin: "Check in equipment",
    oos: "Mark out of service",
    missing: "Mark asset missing",
    retire: "Retire asset",
    cal: "Calibration complete",
  };
  if (!action) return null;
  return (
    <DashboardModal
      open
      onClose={onClose}
      title={titles[action]}
      widthClassName="max-w-xl"
      footer={
        <div className="flex justify-end gap-2">
          <DashboardToolbarButton onClick={success ? onDone : onClose}>{success ? "Done" : "Cancel"}</DashboardToolbarButton>
          {success ? null : (
            <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void submit()}>
              {action === "checkout" ? "Check out" : action === "checkin" ? "Check in" : action === "retire" ? "Retire asset" : action === "cal" ? "Mark complete" : action === "missing" ? "Mark missing" : "Mark out of service"}
            </DashboardToolbarButton>
          )}
        </div>
      }
    >
      <p className="mb-3 font-sans text-[13px] uppercase text-[#E4E4E7]">{asset.name} · {asset.assetCode}{asset.home ? ` · ${asset.home}` : ""}</p>
      {action === "checkout" || action === "checkin" || action === "cal" ? (
        <label className="mb-3 block font-sans text-[12px] uppercase text-[#71717B]">{action === "checkin" ? "Returned by" : action === "cal" ? "Completed by" : "Checked out to"}
          <input className={fieldClass} list="asset-action-people" value={person} onChange={(e) => setPerson(e.target.value)} />
          <datalist id="asset-action-people">{people.map((name) => <option key={name} value={name} />)}</datalist>
        </label>
      ) : null}
      {action === "checkout" ? (
        <div className="mb-3 grid gap-3 sm:grid-cols-2">
          <label className="font-sans text-[12px] uppercase text-[#71717B]">Work order<input className={fieldClass} value={reference} onChange={(e) => setReference(e.target.value)} /></label>
          <label className="font-sans text-[12px] uppercase text-[#71717B]">Due back<input type="date" className={fieldClass} value={due} onChange={(e) => setDue(e.target.value)} /></label>
        </div>
      ) : null}
      {action === "checkin" ? (
        <label className="mb-3 block font-sans text-[12px] uppercase text-[#71717B]">Return to
          <select className={fieldClass} value={destination} onChange={(e) => setDestination(e.target.value)}>
            {places.map((place) => <option key={place} value={place}>{place}</option>)}
          </select>
        </label>
      ) : null}
      {action === "cal" ? (
        <div className="mb-3 grid gap-3 sm:grid-cols-2">
          <label className="font-sans text-[12px] uppercase text-[#71717B]">Date and time<input type="datetime-local" className={fieldClass} value={when} onChange={(e) => setWhen(e.target.value)} /></label>
          <label className="font-sans text-[12px] uppercase text-[#71717B]">Result
            <select className={fieldClass} value={result} onChange={(e) => setResult(e.target.value)}>
              <option value="PASS">PASS</option>
              <option value="PASS_WITH_ADJUSTMENT">PASS WITH ADJUSTMENT</option>
              <option value="FAILED">FAIL</option>
            </select>
          </label>
        </div>
      ) : null}
      {action === "oos" || action === "missing" || action === "retire" || action === "checkin" ? (
        <label className="mb-3 block font-sans text-[12px] uppercase text-[#71717B]">{action === "checkin" ? "Condition on return" : "Reason"}
          <input className={fieldClass} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      ) : null}
      {action === "oos" ? (
        <label className="mb-3 flex items-center gap-2 font-sans text-[13px] uppercase text-[#E4E4E7]">
          <input type="checkbox" checked={createRepair} onChange={(e) => setCreateRepair(e.target.checked)} />
          Create a repair request from this reason
        </label>
      ) : null}
      {action === "missing" ? (
        <p className="mb-3 font-sans text-[12px] uppercase text-[#E8C547]">
          Replacement value on the asset record: {asset.replacementValue == null ? "not stored" : `$${asset.replacementValue.toLocaleString()}`}
        </p>
      ) : null}
      {action === "retire" ? (
        <p className="mb-3 font-sans text-[12px] uppercase text-[#E8C547]">Admins and supervisors only. This removes the asset from active inventory and cannot be reversed.</p>
      ) : null}
      <label className="block font-sans text-[12px] uppercase text-[#71717B]">Notes
        <textarea className={fieldClass} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      {error ? (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border-[0.5px] border-[#FF4D4D] bg-[#3A1717] px-3 py-2">
          <p className="font-sans text-[13px] uppercase text-[#FF8A9A]">{error}</p>
          <DashboardToolbarButton disabled={busy} onClick={() => void submit()}>Retry</DashboardToolbarButton>
        </div>
      ) : null}
      {success ? <p className="mt-3 rounded-lg border-[0.5px] border-[#2F6B45] bg-[#13281C] px-3 py-2 font-sans text-[13px] uppercase text-[#7DCEA0]">{success}</p> : null}
    </DashboardModal>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[12px] text-[#71717B]">{label}</div>
      <div className="mt-1 text-[#E4E4E7]">{value}</div>
    </div>
  );
}

function Rows({ rows, empty }: { rows: Array<{ key?: string; title: string; meta: string; href?: string }>; empty: string }) {
  if (!rows.length) return <p className="font-sans text-[13px] uppercase text-[#71717B]">{empty}</p>;
  return (
    <div className="divide-y divide-[#27272A]">
      {rows.map((row, i) => (
        <div key={row.key ?? `${row.title}-${row.meta}-${i}`} className="flex items-center justify-between gap-3 py-2">
          <div>
            <div className="font-sans text-[13px] uppercase text-[#E4E4E7]">{row.title}</div>
            <div className="font-sans text-[12px] uppercase text-[#71717B]">{row.meta}</div>
          </div>
          {row.href ? <a className="font-sans text-[12px] uppercase text-[#8EB4FF]" href={row.href}>Open</a> : null}
        </div>
      ))}
    </div>
  );
}
