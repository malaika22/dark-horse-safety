"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardDataTable,
  DashboardListToolbar,
  DashboardModal,
  DashboardPagination,
  DashboardSearchInput,
  DashboardSelectField,
  DashboardTextField,
  DashboardToolbarButton,
  cn,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import {
  operationsApi,
  type RecurringSeriesOptions,
  type RecurringWorkOrderSeries,
} from "@/lib/operations-api";
import { crmApi } from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import {
  useSetHeaderActions,
} from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import {
  OpsLoadFailedState,
  OpsLoadingListState,
} from "@/features/operations/operations-states";
import { PayrollPrimaryButton } from "@/features/hr/payroll-resolve-modals";
import {
  useDebouncedValue,
  useUrlParams,
  useUrlReady,
  useUrlSearch,
} from "@/lib/use-url-search";

type StatusFilter = "ALL" | "ACTIVE" | "ENDED";
const FILTERS: StatusFilter[] = ["ALL", "ACTIVE", "ENDED"];

/** Status filter and page as they sit in the URL, so reload and Back keep them. */
const URL_DEFAULTS = { status: "ALL", page: "1", pageSize: "25" };

function PlusIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 5v14M5 12h14"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function NewSeriesModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [options, setOptions] = React.useState<RecurringSeriesOptions | null>(
    null,
  );
  const [customerQ, setCustomerQ] = React.useState("");
  const customerQuery = useDebouncedValue(customerQ.trim());
  const [customers, setCustomers] = React.useState<
    { value: string; label: string }[]
  >([]);
  // The search the shown customers answer; while it differs from the box, they're loading.
  const [customersFor, setCustomersFor] = React.useState<string | null>(null);
  const [customer, setCustomer] = React.useState<{
    value: string;
    label: string;
  } | null>(null);
  const customerId = customer?.value ?? "";
  const [jobType, setJobType] = React.useState("");
  const [frequency, setFrequency] = React.useState("");
  const [startDate, setStartDate] = React.useState("");
  const [endsAfter, setEndsAfter] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setCustomerQ("");
    setCustomer(null);
    setJobType("");
    setFrequency("");
    setStartDate("");
    setEndsAfter("");
    void operationsApi
      .recurringSeriesOptions()
      .then((res) => setOptions(res.data))
      .catch(toastApiError);
  }, [open]);

  // Customers are found by name on the server (752 of them), not the first page.
  React.useEffect(() => {
    if (!open) return;
    let alive = true;
    void crmApi
      .listCustomers({ page: 1, pageSize: 20, q: customerQuery || undefined })
      .then((res) => {
        if (!alive) return;
        setCustomers(
          (res.data.items ?? [])
            // The "Unassigned customer" placeholder (jobs with no customer) can't own a series.
            .filter((c) => c.code !== "UNASSIGNED")
            .map((c) => ({ value: c.id, label: c.name })),
        );
        setCustomersFor(customerQuery);
      })
      .catch(toastApiError);
    return () => {
      alive = false;
    };
  }, [open, customerQuery]);

  // Keep the chosen customer listed while a new search runs.
  const customerOptions =
    customer && !customers.some((c) => c.value === customer.value)
      ? [customer, ...customers]
      : customers;

  const occurrences = Number(endsAfter);
  const missing = !customerId
    ? "Choose a customer"
    : !jobType
      ? "Choose a job type"
      : !frequency
        ? "Choose a frequency"
        : !startDate
          ? "Choose the first service day"
          : !Number.isInteger(occurrences) || occurrences < 1
            ? "Say how many occurrences the series has"
            : null;

  async function submit() {
    if (missing) {
      toastApiError(new Error(missing));
      return;
    }
    setBusy(true);
    try {
      await operationsApi.createRecurringSeries({
        customerId,
        jobType,
        frequency: frequency as
          | "WEEKLY"
          | "FORTNIGHTLY"
          | "MONTHLY"
          | "QUARTERLY"
          | "ANNUALLY",
        // The date input gives the yard day the user picked, "YYYY-MM-DD".
        nextOccurrence: startDate,
        endsAfterOccurrences: occurrences,
      });
      toastSuccess("Series created");
      onCreated();
      onClose();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="New Series"
      widthClassName="max-w-[480px]"
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="font-sans text-[13px] uppercase text-[#71717B] hover:text-[#E4E4E7] disabled:opacity-50"
          >
            Cancel
          </button>
          <PayrollPrimaryButton
            disabled={busy || !!missing}
            onClick={() => void submit()}
          >
            Create Series
          </PayrollPrimaryButton>
        </div>
      }
    >
      <div className="space-y-4 px-1">
        <DashboardTextField
          label="Find customer"
          value={customerQ}
          placeholder="Customer name"
          onChange={(e) => setCustomerQ(e.target.value)}
        />
        <DashboardSelectField
          label="Customer"
          value={customerId}
          onChange={(e) =>
            setCustomer(
              customerOptions.find((c) => c.value === e.target.value) ?? null,
            )
          }
          options={customerOptions}
          placeholder="Select customer…"
          loading={customersFor !== customerQuery}
          emptyMessage="No customer matches"
        />
        <DashboardSelectField
          label="Job Type"
          value={jobType}
          onChange={(e) => setJobType(e.target.value)}
          options={options?.jobTypes ?? []}
          placeholder="Select job type…"
          loading={!options}
        />
        <DashboardSelectField
          label="Frequency"
          value={frequency}
          onChange={(e) => setFrequency(e.target.value)}
          options={options?.frequencies ?? []}
          placeholder="Select frequency…"
          loading={!options}
        />
        <DashboardTextField
          label="First service day"
          type="date"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
        />
        <DashboardTextField
          label="Ends after (occurrences)"
          type="number"
          min={1}
          max={500}
          value={endsAfter}
          onChange={(e) => setEndsAfter(e.target.value)}
        />
        <p className="font-sans text-[12px] uppercase text-[#71717B]">
          The app doesn&apos;t make the work orders yet: make each one by hand
          from the series.
        </p>
      </div>
    </DashboardModal>
  );
}

export function RecurringSeriesPage() {
  const router = useRouter();
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(
    user?.role?.toUpperCase() ?? "",
  );
  const [q, setQ] = useUrlSearch();
  const query = useDebouncedValue(q.trim());
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const urlReady = useUrlReady();
  const status: StatusFilter = FILTERS.includes(url.status as StatusFilter)
    ? (url.status as StatusFilter)
    : "ALL";
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const [rows, setRows] = React.useState<RecurringWorkOrderSeries[]>([]);
  const [total, setTotal] = React.useState(0);
  const [summaryLabel, setSummaryLabel] = React.useState("");
  const [loaded, setLoaded] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [createOpen, setCreateOpen] = React.useState(false);

  useSetHeaderActions(null, []);

  const refresh = React.useCallback(() => setReloadKey((k) => k + 1), []);

  React.useEffect(() => {
    if (!urlReady) return;
    let cancelled = false;
    setLoadError(null);
    void (async () => {
      try {
        const res = await operationsApi.listRecurringSeries({
          q: query || undefined,
          status: status === "ALL" ? undefined : status,
          page,
          pageSize,
        });
        if (cancelled) return;
        setRows(res.data.items);
        setTotal(res.data.total);
        setSummaryLabel(res.summary.label);
      } catch (err) {
        if (!cancelled) {
          setLoadError("Couldn't load recurring series.");
          setRows([]);
          setTotal(0);
          toastApiError(err);
        }
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [urlReady, query, status, page, pageSize, reloadKey]);

  const columns = React.useMemo<
    DashboardDataTableColumn<RecurringWorkOrderSeries>[]
  >(
    () => [
      {
        id: "code",
        header: "Series",
        className: "min-w-[90px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
            {row.code}
          </span>
        ),
      },
      {
        id: "customer",
        header: "Customer",
        className: "min-w-[150px] max-w-[220px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
            {row.customerName}
          </span>
        ),
      },
      {
        id: "jobType",
        header: "Job Type",
        className: "min-w-[130px] max-w-[180px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.jobType}
          </span>
        ),
      },
      {
        id: "frequency",
        header: "Frequency",
        className: "min-w-[100px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.frequency === "FORTNIGHTLY" ? "EVERY 2 WEEKS" : row.frequency}
          </span>
        ),
      },
      {
        id: "next",
        header: "Next Occurrence",
        className: "min-w-[140px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.nextOccurrenceLabel ?? "—"}
          </span>
        ),
      },
      {
        id: "generated",
        header: "Made",
        className: "min-w-[60px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.generatedCount}
          </span>
        ),
      },
      {
        id: "remaining",
        header: "Remaining",
        className: "min-w-[90px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.remainingCount}
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        className: "min-w-[80px]",
        cell: (row) => {
          const active = row.status === "ACTIVE";
          return (
            <span
              className={cn(
                "font-sans text-[13px] uppercase",
                active ? "text-[#22C55E]" : "text-[#71717B]",
              )}
            >
              {row.status}
            </span>
          );
        },
      },
    ],
    [],
  );

  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  const filtered = !!query || status !== "ALL";

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      {canManage ? (
        <div className="flex flex-wrap items-center justify-end gap-3">
          <DashboardToolbarButton
            variant="primary"
            leftIcon={<PlusIcon />}
            onClick={() => setCreateOpen(true)}
          >
            New Series
          </DashboardToolbarButton>
        </div>
      ) : null}

      <DashboardListToolbar
        search={
          <DashboardSearchInput
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setUrl({ page: "1" });
            }}
            placeholder="Search series or customer…"
          />
        }
        filters={
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              {FILTERS.map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={status === f}
                  onClick={() => setUrl({ status: f, page: "1" })}
                  className={cn(
                    "rounded-md px-3 py-1.5 font-sans text-[12px] uppercase transition-colors",
                    status === f
                      ? "bg-[#18181B] text-[#E4E4E7]"
                      : "border-[0.5px] border-[#27272A] bg-transparent text-[#71717B] hover:text-[#E4E4E7]",
                  )}
                >
                  {f}
                </button>
              ))}
            </div>
            <p className="font-sans text-[12px] uppercase text-[#71717B]">
              {summaryLabel}
            </p>
          </div>
        }
      />

      {!loaded ? (
        <OpsLoadingListState />
      ) : loadError ? (
        <OpsLoadFailedState description={loadError} onRetry={refresh} />
      ) : (
        <>
          <DashboardDataTable
            columns={columns}
            rows={rows}
            getRowId={(r) => r.id}
            rowHref={(row) => `/operations/recurring-series/${row.id}`}
            onRowClick={(row) =>
              router.push(`/operations/recurring-series/${row.id}`)
            }
            emptyMessage={
              // The empty cell spans the whole scroll width; cap the text to the screen so it shows on a phone.
              <div className="w-[min(100%,calc(100vw-80px))] py-6 text-center">
                {filtered
                  ? "No recurring series match this search or filter."
                  : "No recurring series yet."}
              </div>
            }
          />
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="font-sans text-[12px] uppercase text-[#71717B]">
              Showing {from}–{to} of {total} series
            </p>
            {total > 0 ? (
              <p className="font-sans text-[12px] uppercase text-[#71717B]">
                Select a series to view settings and occurrences ›
              </p>
            ) : null}
          </div>
          {total > pageSize ? (
            <DashboardPagination
              page={page}
              pageSize={pageSize}
              total={total}
              onPageChange={(p) => setUrl({ page: String(p) })}
              onPageSizeChange={(n) =>
                setUrl({ pageSize: String(n), page: "1" })
              }
            />
          ) : null}
        </>
      )}

      <NewSeriesModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={refresh}
      />
    </div>
  );
}
