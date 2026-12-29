"use client";

import * as React from "react";
import { cn } from "@dark-horse-safety/ui";
import { BrandLoader } from "@/features/loading/brand-loader";
import {
  CrmLoadFailedState,
  CrmLoadingListState,
  CrmOfflineStaleState,
} from "@/features/crm/crm-states";

function Bone({ className }: { className?: string }) {
  return (
    <div
      className={cn("animate-pulse rounded-md bg-[#27272A]", className)}
      aria-hidden
    />
  );
}

/** KPI strip skeleton for CRM listing pages. */
export function CrmKpiSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div
      className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border-[0.5px] border-[#27272A] bg-[#27272A] sm:[grid-template-columns:var(--tiles)]"
      style={{ "--tiles": `repeat(${Math.min(count, 5)}, minmax(0, 1fr))` } as React.CSSProperties}
    >
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="bg-[#09090B] p-4 last:odd:col-span-2 sm:last:odd:col-span-1">
          <div className="flex items-center justify-between gap-3">
            <Bone className="h-3 w-24" />
            <Bone className="h-8 w-8 rounded-[8px]" />
          </div>
          <Bone className="mt-5 h-8 w-16" />
        </div>
      ))}
    </div>
  );
}

/** Table-shaped skeleton: header strip + full-width rows inside the table card. */
export function CrmTableBones({ rows = 8, cols = 7 }: { rows?: number; cols?: number }) {
  const widths = ["w-[70%]", "w-[55%]", "w-[80%]", "w-[45%]", "w-[60%]", "w-[50%]", "w-[65%]"];
  return (
    <div className="w-full overflow-hidden rounded-lg border-[0.5px] border-divider" aria-hidden>
      <div className="grid h-10 items-center gap-4 border-b-[0.5px] border-divider bg-[#18181B] px-4" style={{ gridTemplateColumns: `1.6fr repeat(${cols - 1}, minmax(0, 1fr))` }}>
        {Array.from({ length: cols }).map((_, i) => <Bone key={i} className="h-2.5 w-[60%] bg-[#27272A]" />)}
      </div>
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="grid h-14 items-center gap-4 border-b-[0.5px] border-divider px-4 last:border-b-0" style={{ gridTemplateColumns: `1.6fr repeat(${cols - 1}, minmax(0, 1fr))` }}>
          <div className="flex items-center gap-3"><Bone className="size-8 shrink-0 rounded-full" /><div className="min-w-0 flex-1 space-y-2"><Bone className="h-2.5 w-[75%]" /><Bone className="h-2 w-[45%]" /></div></div>
          {Array.from({ length: cols - 1 }).map((_, c) => <Bone key={c} className={`h-2.5 ${widths[(r + c) % widths.length]}`} />)}
        </div>
      ))}
    </div>
  );
}

/** Table body skeleton rows (avatar + bars — matches CRM state reference). */
export function CrmTableSkeleton({
  rows = 8,
}: {
  rows?: number;
  /** @deprecated ignored — list skeleton uses avatar layout */
  cols?: number;
}) {
  return <CrmLoadingListState rows={rows} />;
}

/**
 * Full listing loading state — KPI + toolbar + list skeleton with centered
 * brand logo.
 */
export function CrmListSkeleton({
  kpiCount = 4,
  className,
}: {
  kpiCount?: number;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative space-y-5 overflow-x-hidden bg-shell p-5",
        className,
      )}
      aria-busy
      aria-label="Loading list"
    >
      {kpiCount > 0 ? <CrmKpiSkeleton count={kpiCount} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Bone className="h-9 w-full max-w-sm rounded-lg" />
        <Bone className="h-9 w-28 rounded-lg" />
        <Bone className="h-9 w-28 rounded-lg" />
        <Bone className="ml-auto h-9 w-32 rounded-lg" />
      </div>
      <div className="relative min-h-[320px]">
        <CrmTableBones rows={8} />
        <div className="absolute inset-0 flex items-center justify-center bg-[#09090B]/45">
          <BrandLoader label="Loading data" />
        </div>
      </div>
    </div>
  );
}

/**
 * When `initialLoading`, show skeleton. When refreshing with existing rows,
 * keep children and overlay a small brand loader. When load fails with no data,
 * show the shared load-failed state.
 */
export function CrmListLoadGate({
  loading,
  hasData,
  error,
  onRetry,
  kpiCount = 4,
  children,
  className,
  staleSinceLabel,
}: {
  loading: boolean;
  hasData: boolean;
  error?: string | null;
  onRetry?: () => void;
  kpiCount?: number;
  children: React.ReactNode;
  className?: string;
  /** When set (or browser is offline), show the shared stale/offline banner. */
  staleSinceLabel?: string | null;
}) {
  const [offline, setOffline] = React.useState(false);

  React.useEffect(() => {
    function sync() {
      setOffline(typeof navigator !== "undefined" ? !navigator.onLine : false);
    }
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  if (error && !hasData && !loading) {
    return (
      <div
        className={cn(
          "overflow-x-hidden bg-shell p-5",
          className,
        )}
      >
        <CrmLoadFailedState
          description={error || "Something went wrong loading this."}
          onRetry={onRetry}
        />
      </div>
    );
  }

  if (loading && !hasData) {
    return <CrmListSkeleton kpiCount={kpiCount} className={className} />;
  }

  const showStale = offline || Boolean(staleSinceLabel);

  return (
    <div className={cn("relative", className)}>
      {showStale ? (
        <div className="mb-4">
          <CrmOfflineStaleState
            lastSyncLabel={staleSinceLabel || "just now"}
            onRetrySync={onRetry}
          />
        </div>
      ) : null}
      {children}
      {loading && hasData ? (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-[#09090B]/35">
          <BrandLoader size="sm" label="Updating" />
        </div>
      ) : null}
    </div>
  );
}
