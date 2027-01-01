"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardSelect,
  DashboardBadge,
  DashboardFilterTabs,
  DashboardModal,
  DashboardSearchInput,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  DashboardDateInput,
} from "@dark-horse-safety/ui";
import { fleetApi, type FleetAsset, type FleetRentalReport } from "@/lib/fleet-api";
import { CalibrationWarning } from "./asset-actions";
import { fleetBadgeTone } from "./fleet-ui";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useDebouncedValue, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate, formatYardDateTime, yardTodayYmd } from "@/lib/yard-time";
import { useSession } from "@/features/app-shell/session-context";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { ListSkeleton, PanelBones } from "@/features/loading/skeletons";

const field =
  "h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase text-[#E4E4E7] outline-none";

/** Whole yard (Texas) days past the "YYYY-MM-DD" due day; 0 on the due day itself or with no due date. */
function lateDays(due?: string | null, today = yardTodayYmd()) {
  if (!due || !/^\d{4}-\d{2}-\d{2}$/.test(due) || due >= today) return 0;
  return Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000);
}

type Reports = { out: FleetRentalReport[]; returns: FleetRentalReport[]; returnsTotal: number };
type ColumnId = "available" | "out" | "overdue" | "returned";

export function CheckoutPage() {
  const router = useRouter();
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const { askConfirm, dialogs } = useCrmDialogs();
  const [loading, setLoading] = React.useState(true);
  const [rows, setRows] = React.useState<FleetAsset[]>([]);
  const [people, setPeople] = React.useState<string[]>([]);
  const [yards, setYards] = React.useState<string[]>([]);
  const [q, setQ] = useUrlSearch();
  const query = useDebouncedValue(q);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [target, setTarget] = React.useState<FleetAsset | null>(null);
  // The header button opens the dialog with an asset picker instead of a fixed asset.
  const [picking, setPicking] = React.useState(false);
  const [technician, setTechnician] = React.useState("");
  const [due, setDue] = React.useState("");
  const [reference, setReference] = React.useState("");
  const [reports, setReports] = React.useState<Reports | null>(null);
  const [reportsVersion, setReportsVersion] = React.useState(0);
  const [column, setColumn] = React.useState<ColumnId>("available");
  // The card being dragged and the one column that takes it.
  const [drag, setDrag] = React.useState<{ row: FleetAsset; to: "out" | "returned" } | null>(null);

  const load = React.useCallback(async () => {
    const [assets, trucks, locations] = await Promise.all([fleetApi.listAssets(), fleetApi.trucksOverview(), fleetApi.listLocations()]);
    setRows(assets.data.items);
    setPeople(trucks.data.employees.map((person) => person.name).filter(Boolean));
    setYards(locations.data.items.map((place) => place.name.toUpperCase()));
  }, []);

  React.useEffect(() => {
    void load()
      .catch(toastApiError)
      .finally(() => setLoading(false));
  }, [load]);

  // Rental forms: the search goes to the API so it reaches every check-in, not just the latest page.
  React.useEffect(() => {
    let alive = true;
    void fleetApi
      .rentalReports(query)
      .then((rental) => {
        if (alive) setReports(rental.data);
      })
      .catch(toastApiError);
    return () => {
      alive = false;
    };
  }, [query, reportsVersion]);

  const reload = async () => {
    setReportsVersion((v) => v + 1);
    await load();
  };

  const needle = q.trim().toLowerCase();
  const filtered = rows.filter((row) => {
    const blob = `${row.assetCode} ${row.assetLabel} ${row.holder ?? ""} ${row.parentTruck ?? ""} ${row.checkoutRef ?? ""}`.toLowerCase();
    return blob.includes(needle);
  });
  // A missing asset is on the Missing or not confirmed tab of Assets, not with a technician: no Check in for them here.
  const isAppOut = (row: FleetAsset) => row.status === "CHECKED_OUT" && !row.unaccountedId;
  const today = yardTodayYmd();
  const checkedOut = filtered.filter(isAppOut);
  const overdue = checkedOut
    .filter((row) => lateDays(row.checkoutDue, today) > 0)
    .sort((a, b) => String(a.checkoutDue).localeCompare(String(b.checkoutDue)));
  const out = checkedOut.filter((row) => lateDays(row.checkoutDue, today) <= 0);
  const returned = filtered
    .filter((row) => row.status !== "CHECKED_OUT" && row.lastCheckInAt)
    .sort((a, b) => String(b.lastCheckInAt).localeCompare(String(a.lastCheckInAt)));
  const returnedCodes = new Set(returned.map((row) => row.assetCode));
  // The client's last rental report: read-only history. An app checkout wins over it.
  const labels = new Map(rows.map((row) => [row.assetCode, row.assetLabel]));
  const appOut = new Set(rows.filter(isAppOut).map((row) => row.assetCode));
  const reportOutAll = (reports?.out ?? []).filter((report) => !appOut.has(report.assetCode));
  const reportOutCodes = new Set(reportOutAll.map((report) => report.assetCode));
  const reportOut = reportOutAll.filter((report) =>
    `${report.assetCode} ${labels.get(report.assetCode) ?? ""} ${report.customer} ${report.workOrder ?? ""}`
      .toLowerCase()
      .includes(needle),
  );
  // Already searched by the API.
  const reportReturns = reports?.returns ?? [];
  const returnsTotal = reports?.returnsTotal ?? 0;
  const notOut = filtered.filter(
    (row) =>
      (row.status === "READY" || row.status === "NEEDS_REVIEW") &&
      !returnedCodes.has(row.assetCode) &&
      !reportOutCodes.has(row.assetCode),
  );
  // Assets that may not go out (failed inspection or calibration, out of service) stay off the board. An overdue
  // calibration only warns, on the card and again before the check-out is confirmed.
  const available = notOut.filter((row) => !row.blockingDispatch);
  const blocked = notOut.length - available.length;
  // Where they are kept, by the rule of the yard and truck pages: an asset in nobody's hands is not always in the yard.
  const kept = available.map((row) => row.parentTruck ?? row.location);
  const inYard = kept.filter((place) => place && yards.includes(place)).length;
  const nowhere = kept.filter((place) => !place).length;
  const nothingFound =
    Boolean(needle) && !available.length && !checkedOut.length && !reportOut.length && !returned.length && !reportReturns.length;

  function openCheckout(row: FleetAsset) {
    setPicking(false);
    setTarget(row);
    setTechnician(row.holder ?? "");
    setDue("");
    setReference("");
  }

  const dragProps = (row: FleetAsset, to: "out" | "returned") =>
    canManage
      ? {
          onDragStart: () => setDrag({ row, to }),
          onDragEnd: () => setDrag(null),
        }
      : {};

  function dropOn(to: "out" | "returned") {
    const current = drag;
    setDrag(null);
    if (!current || current.to !== to) return;
    if (to === "out") openCheckout(current.row);
    else void checkIn(current.row);
  }

  async function checkIn(row: FleetAsset) {
    setBusy(row.assetCode);
    try {
      await fleetApi.checkInAsset(row.assetCode);
      toastSuccess(`${row.assetCode} checked in`);
      await reload();
    } catch (error) {
      toastApiError(error);
    } finally {
      setBusy(null);
    }
  }

  async function markMissing(row: FleetAsset) {
    const ok = await askConfirm({
      title: `Report ${row.assetCode} missing?`,
      description: "This opens a missing equipment case for the asset and takes it off this board.",
      confirmLabel: "Report missing",
      destructive: true,
    });
    if (!ok) return;
    setBusy(row.assetCode);
    try {
      await fleetApi.reportMissing({
        assetCode: row.assetCode,
        assetLabel: row.assetLabel,
        replacementValue: row.replacementValue ?? null,
        lastTruck: row.parentTruck ?? undefined,
        lastHolder: row.holder ?? undefined,
      });
      toastSuccess(`${row.assetCode} reported missing`);
      await reload();
    } catch (error) {
      toastApiError(error);
    } finally {
      setBusy(null);
    }
  }

  async function confirmCheckout() {
    if (!target || !technician.trim()) return;
    setBusy(target.assetCode);
    try {
      await fleetApi.checkoutAsset(target.assetCode, {
        technician,
        due: due || undefined,
        reference: reference || undefined,
      });
      toastSuccess(`${target.assetCode} checked out to ${technician.trim().toUpperCase()}`);
      setTarget(null);
      setPicking(false);
      await reload();
    } catch (error) {
      toastApiError(error);
    } finally {
      setBusy(null);
    }
  }

  if (loading || !reports)
    return (
      <ListSkeleton what="the checkouts" className="space-y-4 bg-shell p-5" heading tiles={4} filters={0}>
        <div className="grid gap-3 xl:grid-cols-4">
          <PanelBones icon={false} lines={6} />
          <PanelBones icon={false} lines={6} className="max-xl:hidden" />
          <PanelBones icon={false} lines={6} className="max-xl:hidden" />
          <PanelBones icon={false} lines={6} className="max-xl:hidden" />
        </div>
      </ListSkeleton>
    );

  const columnTabs = [
    { id: "available", label: `Available · ${available.length}` },
    { id: "out", label: `Checked out · ${out.length + reportOut.length}` },
    { id: "overdue", label: `Overdue · ${overdue.length}` },
    { id: "returned", label: `Check-ins · ${returned.length + returnsTotal}` },
  ];
  // Below xl the columns stack, so show one at a time.
  const shown = (id: ColumnId) => (column === id ? "" : "hidden xl:block");

  return (
    <div className="space-y-4 bg-shell p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-sans text-[18px] font-semibold uppercase tracking-wide text-[#E4E4E7]">
          Checkout & check-in
        </h1>
        {canManage ? (
          <DashboardToolbarButton
            disabled={!available.length}
            onClick={() => {
              setPicking(true);
              setTarget(null);
              setTechnician("");
              setDue("");
              setReference("");
            }}
          >
            Check out equipment
          </DashboardToolbarButton>
        ) : null}
      </div>

      <DashboardStatGrid>
        <DashboardStatRow columns={4}>
          <DashboardStatCell
            title="Available to check out"
            value={String(available.length)}
            meta={blocked ? `${blocked} CAN'T BE ISSUED` : "READY TO ISSUE"}
          />
          <DashboardStatCell
            title="Checked out"
            value={String(out.length + reportOut.length)}
            meta={reportOut.length ? `${out.length} IN APP · ${reportOut.length} ON FORMS` : "ON A TECHNICIAN"}
          />
          <DashboardStatCell
            title="Overdue return"
            value={String(overdue.length)}
            meta={overdue[0]?.checkoutDue ? `OLDEST DUE ${formatYardDate(overdue[0].checkoutDue)}` : "NONE PAST DUE"}
          />
          <DashboardStatCell
            title="Check-ins"
            value={String(returned.length + returnsTotal)}
            meta={`${returned.length} IN APP · ${returnsTotal} ON FORMS`}
          />
        </DashboardStatRow>
      </DashboardStatGrid>

      {available.length ? (
        <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
          Of the {available.length} available: {available.length - inYard - nowhere} on trucks · {inYard} in a yard · {nowhere} with no truck or yard on file
        </p>
      ) : null}

      <DashboardSearchInput
        placeholder="Search asset, technician, customer, or WO…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />

      <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
        {canManage
          ? "Drag an available asset onto Checked out, or a checked-out one onto Check-ins. The buttons do the same."
          : "Read only · an admin or supervisor checks equipment out and in"}
      </p>

      {nothingFound ? (
        <p className="font-sans text-[13px] uppercase text-[#A1A1AA]">No assets or rental form lines match “{q.trim()}”.</p>
      ) : null}

      <DashboardFilterTabs
        className="xl:hidden"
        tabs={columnTabs}
        value={column}
        onChange={(id) => setColumn(id as ColumnId)}
      />

      <div className="grid gap-3 xl:grid-cols-4">
        <Column
          className={shown("available")}
          title="Available assets"
          count={available.length}
          empty={blocked ? `None ready to issue. ${blocked} can't be issued until fixed.` : "No assets ready to issue."}
          items={available.map((row) => (
            <Card key={row.assetCode} row={row} {...dragProps(row, "out")}>
              {canManage ? (
                <DashboardToolbarButton disabled={busy === row.assetCode} onClick={() => openCheckout(row)}>
                  Check out
                </DashboardToolbarButton>
              ) : null}
            </Card>
          ))}
        />
        <Column
          className={shown("out")}
          title="Checked out"
          count={out.length + reportOut.length}
          empty="Nothing checked out."
          onDrop={drag?.to === "out" ? () => dropOn("out") : undefined}
          items={[
            ...out.map((row) => (
              <Card key={row.assetCode} row={row} {...dragProps(row, "returned")}>
                {canManage ? (
                  <div className="flex gap-2">
                    <DashboardToolbarButton disabled={busy === row.assetCode} onClick={() => void checkIn(row)}>
                      Check in
                    </DashboardToolbarButton>
                    <button
                      type="button"
                      className="font-sans text-[12px] uppercase text-[#8EB4FF]"
                      onClick={() => {
                        setPicking(false);
                        setTarget(row);
                        setTechnician(row.holder ?? "");
                        setDue(row.checkoutDue ?? "");
                        setReference(row.checkoutRef ?? "");
                      }}
                    >
                      Extend
                    </button>
                  </div>
                ) : null}
              </Card>
            )),
            ...reportOut.map((report) => (
              <ReportCard
                key={report.assetCode}
                report={report}
                label={labels.get(report.assetCode)}
                onView={() => router.push(`/fleet/assets/${encodeURIComponent(report.assetCode)}`)}
              />
            )),
          ]}
        />
        <Column
          className={shown("overdue")}
          title="Overdue return"
          count={overdue.length}
          empty="Nothing past due. Rental forms have no return date, so only app checkouts with a due date can be overdue."
          items={overdue.map((row) => (
            <Card key={row.assetCode} row={row} late={lateDays(row.checkoutDue, today)} {...dragProps(row, "returned")}>
              <div className="flex gap-2">
                {canManage ? (
                  <>
                    <DashboardToolbarButton disabled={busy === row.assetCode} onClick={() => void checkIn(row)}>
                      Check in
                    </DashboardToolbarButton>
                    <button
                      type="button"
                      disabled={busy === row.assetCode}
                      className="font-sans text-[12px] uppercase text-[#FF8A9A]"
                      onClick={() => void markMissing(row)}
                    >
                      Mark missing
                    </button>
                  </>
                ) : null}
              </div>
            </Card>
          ))}
        />
        <Column
          className={shown("returned")}
          title="Check-ins"
          count={returned.length + returnsTotal}
          empty="No check-ins."
          onDrop={drag?.to === "returned" ? () => dropOn("returned") : undefined}
          items={[
            ...returned.map((row) => (
              <Card key={row.assetCode} row={row} {...(row.blockingDispatch ? {} : dragProps(row, "out"))}>
                <div className="flex flex-wrap items-center gap-2">
                  {row.blockingDispatch ? (
                    <span className="font-sans text-[12px] uppercase text-[#FF8A9A]">
                      {row.checkoutLabel}
                    </span>
                  ) : canManage ? (
                    <DashboardToolbarButton onClick={() => openCheckout(row)}>Check out</DashboardToolbarButton>
                  ) : null}
                  <button
                    type="button"
                    className="font-sans text-[12px] uppercase text-[#8EB4FF]"
                    onClick={() => router.push(`/fleet/assets/${encodeURIComponent(row.assetCode)}`)}
                  >
                    View
                  </button>
                </div>
              </Card>
            )),
            ...reportReturns.map((report, i) => (
              <ReportCard
                key={`${report.assetCode}-${report.submission}-${i}`}
                report={report}
                label={labels.get(report.assetCode)}
                onView={() => router.push(`/fleet/assets/${encodeURIComponent(report.assetCode)}`)}
              />
            )),
          ]}
          footer={
            returnsTotal > reportReturns.length ? (
              <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                Latest {reportReturns.length} of {returnsTotal} rental form check-ins shown. Search to find older ones.
              </p>
            ) : null
          }
        />
      </div>

      <DashboardModal
        open={Boolean(target) || picking}
        onClose={() => {
          setTarget(null);
          setPicking(false);
        }}
        title={target?.status === "CHECKED_OUT" ? "Extend checkout" : "Check out equipment"}
        footer={
          <DashboardToolbarButton disabled={busy != null || !target || !technician.trim()} onClick={() => void confirmCheckout()}>
            {target?.status === "CHECKED_OUT" ? "Save return date" : "Check out"}
          </DashboardToolbarButton>
        }
      >
        <div className="space-y-3">
          {picking ? (
            <label className="block space-y-1">
              <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">Asset</span>
              <DashboardSelect
                className={field}
                value={target?.assetCode ?? ""}
                onChange={(e) => setTarget(available.find((row) => row.assetCode === e.target.value) ?? null)}
              >
                <option value="">Pick an available asset</option>
                {available.map((row) => (
                  <option key={row.assetCode} value={row.assetCode}>
                    {`${row.assetCode} · ${row.assetLabel}${isCalibrationOverdue(row) ? " · calibration overdue" : ""}`}
                  </option>
                ))}
              </DashboardSelect>
            </label>
          ) : (
            <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
              {target?.assetCode} · {target?.assetLabel}
            </p>
          )}
          {target && target.status !== "CHECKED_OUT" && isCalibrationOverdue(target) ? <CalibrationWarning due={target.calibrationDueOn} /> : null}
          <label className="block space-y-1">
            <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">Technician</span>
            <input className={field} list="checkout-people" value={technician} onChange={(e) => setTechnician(e.target.value)} />
            <datalist id="checkout-people">
              {people.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          <label className="block space-y-1">
            <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">Return due</span>
            <DashboardDateInput className={field} value={due} onChange={(e) => setDue(e.target.value)} />
          </label>
          <label className="block space-y-1">
            <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">Work order or reference</span>
            <input className={field} value={reference} onChange={(e) => setReference(e.target.value)} />
          </label>
        </div>
      </DashboardModal>
      {dialogs}
    </div>
  );
}

const isCalibrationOverdue = (row: FleetAsset) => (row.exceptions ?? []).includes("CALIBRATION_EXPIRED");

const COLUMN_PAGE = 50;

/**
 * A board column showing its first 50 cards, with "Show more". `onDrop` is set only while the dragged card may land
 * here, which also lights the column up.
 */
function Column({
  title,
  count,
  empty,
  onDrop,
  items,
  footer,
  className = "",
}: {
  title: string;
  count: number;
  empty: string;
  onDrop?: () => void;
  items: React.ReactNode[];
  footer?: React.ReactNode;
  className?: string;
}) {
  const [over, setOver] = React.useState(false);
  const [limit, setLimit] = React.useState(COLUMN_PAGE);
  const target = Boolean(onDrop);
  return (
    <section
      className={`space-y-2 rounded-lg border border-dashed p-1 transition-colors ${
        target ? (over ? "border-[#8EB4FF] bg-[#8EB4FF]/10" : "border-[#8EB4FF]/50") : "border-transparent"
      } ${className}`}
      onDragOver={(event) => {
        if (!target) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        setOver(false);
        if (!onDrop) return;
        event.preventDefault();
        onDrop();
      }}
    >
      <h2 className="font-sans text-[12px] uppercase tracking-wide text-[#A1A1AA]">
        {title} · {count}
      </h2>
      <div className="space-y-2">
        {items.length ? items.slice(0, limit) : <p className="px-2 py-3 font-sans text-[12px] uppercase text-[#A1A1AA]">{empty}</p>}
        {items.length > limit ? (
          <DashboardToolbarButton onClick={() => setLimit((n) => n + COLUMN_PAGE)}>
            Show {Math.min(COLUMN_PAGE, items.length - limit)} more of {items.length - limit}
          </DashboardToolbarButton>
        ) : null}
        {footer}
      </div>
    </section>
  );
}

function Card({
  row,
  late,
  onDragStart,
  onDragEnd,
  children,
}: {
  row: FleetAsset;
  late?: number;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  children: React.ReactNode;
}) {
  const out = row.status === "CHECKED_OUT";
  return (
    <article
      draggable={Boolean(onDragStart)}
      onDragStart={(event) => {
        // Firefox starts a drag only when data is set.
        event.dataTransfer.setData("text/plain", row.assetCode);
        event.dataTransfer.effectAllowed = "move";
        onDragStart?.();
      }}
      onDragEnd={onDragEnd}
      className={`space-y-2 rounded-lg border-[0.5px] border-[#27272A] bg-[#141416] p-3 ${onDragStart ? "cursor-grab active:cursor-grabbing" : ""}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="line-clamp-2 font-sans text-[13px] font-normal uppercase text-[#E4E4E7]" title={row.assetLabel}>
            {row.assetLabel}
          </p>
          <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">{row.assetCode}</p>
        </div>
        <DashboardBadge className="shrink-0" variant={fleetBadgeTone(late ? "danger" : out ? "warning" : row.statusTone)}>
          {late ? "OVERDUE" : row.statusLabel}
        </DashboardBadge>
      </div>
      <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
        {[row.parentTruck, row.holder, row.equipmentType].filter(Boolean).join(" · ")}
      </p>
      {isCalibrationOverdue(row) ? (
        <p className="font-sans text-[12px] uppercase text-[#FFB900]">
          Calibration overdue{row.calibrationDueOn ? ` · was due ${formatYardDate(row.calibrationDueOn)}` : ""}
        </p>
      ) : null}
      {row.checkoutRef ? (
        <p className="font-sans text-[12px] uppercase text-[#8EB4FF]">{row.checkoutRef}</p>
      ) : null}
      {row.dailyRate != null ? (
        <p className="font-sans text-[12px] uppercase text-[#E8C547]">
          {row.rentalVendor || "RENTAL"} · ${row.dailyRate}/DAY
        </p>
      ) : null}
      {out && (row.checkedOutAt || row.checkoutDue) && !late ? (
        <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
          {[
            row.checkedOutAt ? `Out since ${formatYardDate(row.checkedOutAt)}` : "",
            row.checkoutDue ? `Due ${formatYardDate(row.checkoutDue)}` : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      ) : null}
      {!out && row.lastCheckInAt ? (
        <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">Returned {formatYardDateTime(row.lastCheckInAt)}</p>
      ) : null}
      {late ? (
        <p className="font-sans text-[12px] uppercase text-[#FF8A9A]">
          Due {formatYardDate(row.checkoutDue)} · {late} {late === 1 ? "day" : "days"} late
        </p>
      ) : null}
      {children}
    </article>
  );
}

/** A line from the client's rental check in/out reports: history, so it is not draggable. */
function ReportCard({ report, label, onView }: { report: FleetRentalReport; label?: string; onView?: () => void }) {
  return (
    <article className="space-y-2 rounded-lg border-[0.5px] border-dashed border-[#27272A] bg-[#141416] p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="line-clamp-2 font-sans text-[13px] font-normal uppercase text-[#E4E4E7]" title={label ?? report.assetCode}>
            {label ?? report.assetCode}
          </p>
          <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">{report.assetCode}</p>
        </div>
        <DashboardBadge className="shrink-0" variant="neutral">
          {report.direction === "CHECKING IN" ? "CHECKED IN" : "CHECKED OUT"}
        </DashboardBadge>
      </div>
      <p className="font-sans text-[12px] uppercase text-[#8EB4FF]">
        {["Rental report", formatYardDate(report.date), report.customer, report.workOrder ? `WO ${report.workOrder}` : ""]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {report.direction === "CHECKING IN" && report.condition ? (
        <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">Condition · {report.condition}</p>
      ) : null}
      {onView ? (
        <button type="button" className="font-sans text-[12px] uppercase text-[#8EB4FF]" onClick={onView}>
          View
        </button>
      ) : null}
    </article>
  );
}
