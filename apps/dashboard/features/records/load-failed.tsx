"use client";

import * as React from "react";
import { toastApiError } from "@/lib/toast";
import { RecordLoad } from "./record-list";

/**
 * A page's first load that failed: `fail` keeps the reason for LoadPage, `tries` goes in the loading effect's
 * dependencies, and `retry` runs that effect again.
 */
export function useLoadFailure() {
  const [error, setError] = React.useState<string | null>(null);
  const [tries, setTries] = React.useState(0);
  const fail = React.useCallback((err: unknown) => {
    setError(err instanceof Error ? err.message : "Something went wrong");
    toastApiError(err);
  }, []);
  const retry = React.useCallback(() => {
    setError(null);
    setTries((n) => n + 1);
  }, []);
  return { error, tries, fail, retry };
}

/** The whole page while its record loads (`skeleton`: its shape), or why it could not load, with a button to try again. */
export function LoadPage({ what, failure, skeleton }: { what: string; failure: ReturnType<typeof useLoadFailure>; skeleton: React.ReactNode }) {
  if (!failure.error) return skeleton;
  return (
    <div className="overflow-x-hidden bg-[#09090B] p-5">
      <RecordLoad what={what} error={failure.error} onRetry={failure.retry} />
    </div>
  );
}
