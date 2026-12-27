"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardModal,
  DashboardSearchInput,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
} from "@dark-horse-safety/ui";
import { fleetApi, type FleetAsset, type FleetRentalReport } from "@/lib/fleet-api";
import { fleetBadgeTone } from "./fleet-ui";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { PageLoader } from "@/features/loading/brand-loader";
import { useUrlSearch } from "@/lib/use-url-search";

const field =
  "h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase text-[#E4E4E7] outline-none";

function lateDays(due?: string | null) {
  if (!due) return 0;
  const date = new Date(due);
  if (Number.isNaN(date.getTime())) return 0;
  return Math.floor((Date.now() - date.getTime()) / 86_400_000);
}

export function CheckoutPage() {
  const router = useRouter();
  const [loading, setLoading] = React.useState(true);
  const [rows, setRows] = React.useState<FleetAsset[]>([]);
  const [people, setPeople] = React.useState<string[]>([]);
  const [q, setQ] = useUrlSearch();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [target, setTarget] = React.useState<FleetAsset | null>(null);
  const [technician, setTechnician] = React.useState("");
  const [due, setDue] = React.useState("");
  const [reference, setReference] = React.useState("");
  const [reports, setReports] = React.useState<{ out: FleetRentalReport[]; returns: FleetRentalReport[]; returnsTotal: number }>({
    out: [],
    returns: [],
    returnsTotal: 0,
  });
  // The card being dragged and the one column that takes it.
  const [drag, setDrag] = React.useState<{ row: FleetAsset; to: "out" | "returned" } | null>(null);

  const load = React.useCallback(async () => {
    const [assets, trucks, rental] = await Promise.all([
      fleetApi.listAssets(),
      fleetApi.trucksOverview(),
      fleetApi.rentalReports(),
    ]);
    setRows(assets.data.items);
    setReports(rental.data);
    setPeople(trucks.data.employees.map((person) => person.name).filter(Boolean));
  }, []);

  React.useEffect(() => {
    void load()
      .catch(toastApiError)
      .finally(() => setLoading(false));
  }, [load]);

  const filtered = rows.filter((row) => {
    const blob = `${row.assetCode} ${row.assetLabel} ${row.holder ?? ""} ${row.parentTruck ?? ""} ${row.checkoutRef ?? ""}`.toLowerCase();
    return blob.includes(q.trim().toLowerCase());
  });
  const checkedOut = filtered.filter((row) => row.status === "CHECKED_OUT");
  const overdue = checkedOut.filter((row) => lateDays(row.checkoutDue) > 0);
  const out = checkedOut.filter((row) => lateDays(row.checkoutDue) <= 0);
  const returned = filtered
    .filter((row) => row.status !== "CHECKED_OUT" && row.lastCheckInAt)
    .sort((a, b) => String(b.lastCheckInAt).localeCompare(String(a.lastCheckInAt)));
  const returnedCodes = new Set(returned.map((row) => row.assetCode));
  // The client's last rental report: read-only history. An app checkout wins over it.
  const labels = new Map(rows.map((row) => [row.assetCode, row.assetLabel]));
  const appOut = new Set(rows.filter((row) => row.status === "CHECKED_OUT").map((row) => row.assetCode));
  const reportOutAll = reports.out.filter((report) => !appOut.has(report.assetCode));
  const reportOutCodes = new Set(reportOutAll.map((report) => report.assetCode));
  const matches = (report: FleetRentalReport) =>
    `${report.assetCode} ${labels.get(report.assetCode) ?? ""} ${report.customer} ${report.workOrder ?? ""}`
      .toLowerCase()
      .includes(q.trim().toLowerCase());
  const reportOut = reportOutAll.filter(matches);
  const reportReturns = reports.returns.filter(matches);
  const available = filtered.filter(
    (row) =>
      (row.status === "READY" || row.status === "NEEDS_REVIEW") &&
      !returnedCodes.has(row.assetCode) &&
      !reportOutCodes.has(row.assetCode),
  );

  function openCheckout(row: FleetAsset) {
    setTarget(row);
    setTechnician(row.holder ?? "");
    setDue("");
    setReference("");
  }

  const dragProps = (row: FleetAsset, to: "out" | "returned") => ({
    onDragStart: () => setDrag({ row, to }),
    onDragEnd: () => setDrag(null),
  });

  function dropOn(column: "out" | "returned") {
    const current = drag;
    setDrag(null);
    if (!current || current.to !== column) return;
    if (column === "out") openCheckout(current.row);
    else void checkIn(current.row);
  }

  async function checkIn(row: FleetAsset) {
    setBusy(row.assetCode);
    try {
      await fleetApi.checkInAsset(row.assetCode);
      toastSuccess(`${row.assetCode} checked in`);
      await load();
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
      await load();
    } catch (error) {
      toastApiError(error);
    } finally {
      setBusy(null);
    }
  }

  if (loading) return <PageLoader />;

  return (
    <div className="space-y-4 bg-shell p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-sans text-[18px] font-semibold uppercase tracking-wide text-[#E4E4E7]">
          Checkout & check-in
        </h1>
        <DashboardToolbarButton
          onClick={() => {
            const first = available[0];
            if (!first) return;
            setTarget(first);
            setTechnician("");
            setDue("");
            setReference("");
          }}
        >
          Check out equipment
        </DashboardToolbarButton>
      </div>

      <DashboardStatGrid>
        <DashboardStatRow columns={4}>
          <DashboardStatCell title="Available in yard" value={String(available.length)} meta="READY TO ISSUE" />
          <DashboardStatCell
            title="Checked out"
            value={String(out.length + reportOut.length)}
            meta={reportOut.length ? `${out.length} IN APP · ${reportOut.length} PER LAST RENTAL REPORT` : "ON A TECHNICIAN"}
          />
          <DashboardStatCell
            title="Overdue return"
            value={String(overdue.length)}
            meta={overdue[0]?.checkoutDue ? `OLDEST ${overdue[0].checkoutDue}` : "NONE PAST DUE · REPORTS HAVE NO DUE DATE"}
          />
          <DashboardStatCell
            title="Returned / checked in"
            value={String(returned.length + reports.returnsTotal)}
            meta={`${returned.length} IN APP · ${reports.returnsTotal} PER RENTAL REPORTS`}
          />
        </DashboardStatRow>
      </DashboardStatGrid>

      <DashboardSearchInput
        placeholder="Search asset, serial, or technician…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />

      <p className="font-sans text-[12px] uppercase text-[#71717B]">
        Drag an available asset onto Checked out, or a checked-out one onto Returned. The buttons do the same.
      </p>

      <div className="grid gap-3 xl:grid-cols-4">
        <Column title="Available assets" count={available.length}>
          {available.map((row) => (
            <Card key={row.assetCode} row={row} {...dragProps(row, "out")}>
              <DashboardToolbarButton disabled={busy === row.assetCode} onClick={() => openCheckout(row)}>
                Check out
              </DashboardToolbarButton>
            </Card>
          ))}
        </Column>
        <Column
          title="Checked out"
          count={out.length + reportOut.length}
          onDrop={drag?.to === "out" ? () => dropOn("out") : undefined}
        >
          {out.map((row) => (
            <Card key={row.assetCode} row={row} {...dragProps(row, "returned")}>
              <div className="flex gap-2">
                <DashboardToolbarButton disabled={busy === row.assetCode} onClick={() => void checkIn(row)}>
                  Check in
                </DashboardToolbarButton>
                <button
                  type="button"
                  className="font-sans text-[12px] uppercase text-[#8EB4FF]"
                  onClick={() => {
                    setTarget(row);
                    setTechnician(row.holder ?? "");
                    setDue(row.checkoutDue ?? "");
                    setReference(row.checkoutRef ?? "");
                  }}
                >
                  Extend
                </button>
              </div>
            </Card>
          ))}
          {reportOut.map((report) => (
            <ReportCard
              key={report.assetCode}
              report={report}
              label={labels.get(report.assetCode)}
              onView={() => router.push(`/fleet/assets/${report.assetCode}`)}
            />
          ))}
        </Column>
        <Column title="Overdue return" count={overdue.length}>
          {overdue.map((row) => (
            <Card key={row.assetCode} row={row} late={lateDays(row.checkoutDue)} {...dragProps(row, "returned")}>
              <div className="flex gap-2">
                <DashboardToolbarButton disabled={busy === row.assetCode} onClick={() => void checkIn(row)}>
                  Check in
                </DashboardToolbarButton>
                <button
                  type="button"
                  className="font-sans text-[12px] uppercase text-[#FF8A9A]"
                  onClick={() =>
                    void fleetApi
                      .reportMissing({
                        assetCode: row.assetCode,
                        assetLabel: row.assetLabel,
                        replacementValue: row.replacementValue ?? 0,
                        lastTruck: row.parentTruck ?? undefined,
                        lastHolder: row.holder ?? undefined,
                      })
                      .then(() => toastSuccess(`${row.assetCode} reported missing`))
                      .catch(toastApiError)
                  }
                >
                  Mark missing
                </button>
              </div>
            </Card>
          ))}
        </Column>
        <Column
          title="Returned / checked in"
          count={returned.length + reports.returnsTotal}
          onDrop={drag?.to === "returned" ? () => dropOn("returned") : undefined}
        >
          {returned.map((row) => (
            <Card key={row.assetCode} row={row} {...dragProps(row, "out")}>
              <div className="flex gap-2">
                <DashboardToolbarButton onClick={() => openCheckout(row)}>
                  Check out
                </DashboardToolbarButton>
                <button
                  type="button"
                  className="font-sans text-[12px] uppercase text-[#8EB4FF]"
                  onClick={() => router.push(`/fleet/assets/${row.assetCode}`)}
                >
                  View
                </button>
              </div>
            </Card>
          ))}
          {reportReturns.map((report) => (
            <ReportCard
              key={`${report.assetCode}-${report.submission}`}
              report={report}
              label={labels.get(report.assetCode)}
              onView={() => router.push(`/fleet/assets/${report.assetCode}`)}
            />
          ))}
          {reports.returnsTotal > reports.returns.length ? (
            <p className="font-sans text-[12px] uppercase text-[#71717B]">
              Latest {reports.returns.length} of {reports.returnsTotal} rental report check-ins shown
            </p>
          ) : null}
        </Column>
      </div>

      <DashboardModal
        open={Boolean(target)}
        onClose={() => setTarget(null)}
        title={target?.status === "CHECKED_OUT" ? "Extend checkout" : "Check out equipment"}
        footer={
          <DashboardToolbarButton disabled={busy != null || !technician.trim()} onClick={() => void confirmCheckout()}>
            {target?.status === "CHECKED_OUT" ? "Save return date" : "Check out"}
          </DashboardToolbarButton>
        }
      >
        <div className="space-y-3">
          <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
            {target?.assetCode} · {target?.assetLabel}
          </p>
          <label className="block space-y-1">
            <span className="font-sans text-[12px] uppercase text-[#71717B]">Technician</span>
            <input className={field} list="checkout-people" value={technician} onChange={(e) => setTechnician(e.target.value)} />
            <datalist id="checkout-people">
              {people.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          <label className="block space-y-1">
            <span className="font-sans text-[12px] uppercase text-[#71717B]">Return due</span>
            <input className={field} type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </label>
          <label className="block space-y-1">
            <span className="font-sans text-[12px] uppercase text-[#71717B]">Work order or reference</span>
            <input className={field} value={reference} onChange={(e) => setReference(e.target.value)} />
          </label>
        </div>
      </DashboardModal>
    </div>
  );
}

/** A board column; `onDrop` is set only while the dragged card may land here, which also lights the column up. */
function Column({
  title,
  count,
  onDrop,
  children,
}: {
  title: string;
  count: number;
  onDrop?: () => void;
  children: React.ReactNode;
}) {
  const [over, setOver] = React.useState(false);
  const target = Boolean(onDrop);
  return (
    <section
      className={`space-y-2 rounded-lg border border-dashed p-1 transition-colors ${
        target ? (over ? "border-[#8EB4FF] bg-[#8EB4FF]/10" : "border-[#8EB4FF]/50") : "border-transparent"
      }`}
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
      <h2 className="font-sans text-[12px] uppercase tracking-wide text-[#71717B]">
        {title} · {count}
      </h2>
      <div className="space-y-2">{children}</div>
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
          <p className="font-sans text-[12px] uppercase text-[#71717B]">{row.assetCode}</p>
        </div>
        <DashboardBadge pill className="shrink-0" variant={fleetBadgeTone(late ? "danger" : row.status === "CHECKED_OUT" ? "warning" : row.statusTone)}>
          {late ? "OVERDUE" : row.statusLabel}
        </DashboardBadge>
      </div>
      <p className="font-sans text-[12px] uppercase text-[#71717B]">
        {[row.parentTruck, row.holder, row.equipmentType].filter(Boolean).join(" · ")}
      </p>
      {row.checkoutRef ? (
        <p className="font-sans text-[12px] uppercase text-[#8EB4FF]">{row.checkoutRef}</p>
      ) : null}
      {row.dailyRate != null ? (
        <p className="font-sans text-[12px] uppercase text-[#E8C547]">
          {row.rentalVendor || "RENTAL"} · ${row.dailyRate}/DAY
        </p>
      ) : null}
      {late ? (
        <p className="font-sans text-[12px] uppercase text-[#FF8A9A]">
          DUE {row.checkoutDue} · {late} DAYS LATE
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
          <p className="font-sans text-[12px] uppercase text-[#71717B]">{report.assetCode}</p>
        </div>
        <DashboardBadge pill className="shrink-0" variant="neutral">
          {report.direction === "CHECKING IN" ? "CHECKED IN" : "CHECKED OUT"}
        </DashboardBadge>
      </div>
      <p className="font-sans text-[12px] uppercase text-[#8EB4FF]">
        {["Rental report", report.date, report.customer, report.workOrder ? `WO ${report.workOrder}` : ""].filter(Boolean).join(" · ")}
      </p>
      {report.direction === "CHECKING IN" && report.condition ? (
        <p className="font-sans text-[12px] uppercase text-[#71717B]">Condition · {report.condition}</p>
      ) : null}
      {onView ? (
        <button type="button" className="font-sans text-[12px] uppercase text-[#8EB4FF]" onClick={onView}>
          View
        </button>
      ) : null}
    </article>
  );
}
