"use client";

import * as React from "react";
import { cn } from "@dark-horse-safety/ui";
import {
  CrmLoadFailedState,
  CrmOfflineStaleState,
} from "@/features/crm/crm-states";

/**
 * First load: the page's skeleton. Refreshing with rows on screen: the rows stay,
 * a little darker. Failed with no data: the shared load-failed state.
 */
export function CrmListLoadGate({
  loading,
  hasData,
  error,
  onRetry,
  skeleton,
  children,
  className,
  staleSinceLabel,
}: {
  loading: boolean;
  hasData: boolean;
  error?: string | null;
  onRetry?: () => void;
  /** The page's own loading shape. */
  skeleton: React.ReactNode;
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

  if (loading && !hasData) return skeleton;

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
        <div role="status" className="pointer-events-none absolute inset-0 z-10 bg-[#09090B]/35">
          <span className="sr-only">Updating</span>
        </div>
      ) : null}
    </div>
  );
}
