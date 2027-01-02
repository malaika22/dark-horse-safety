"use client";

import * as React from "react";
import { withoutLoadingBar } from "@/lib/api-loading";

/** The dispatch board, list and map. */
export const DISPATCH_REFRESH_MS = 60_000;

/**
 * Calls `refresh` every `everyMs` while this browser tab is looked at, and at once when somebody comes back to it after
 * longer than that. A refresh still under way is not joined by a second one.
 */
export function useAutoRefresh(refresh: () => Promise<unknown>, everyMs: number) {
  const run = React.useEffectEvent(() => withoutLoadingBar(refresh));
  React.useEffect(() => {
    let last = Date.now();
    let busy = false;
    const tick = () => {
      if (busy || document.hidden || Date.now() - last < everyMs) return;
      busy = true;
      // One that failed is simply tried again next time.
      void run()
        .catch(() => undefined)
        .finally(() => {
          busy = false;
          last = Date.now();
        });
    };
    const timer = window.setInterval(tick, 5_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [everyMs]);
}
