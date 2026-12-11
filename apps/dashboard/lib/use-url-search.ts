"use client";

import * as React from "react";

/**
 * Search text kept in the URL (?q=), so refresh, Back and shared links keep it.
 * Reads window.location directly: app pages only render in the browser (the shell
 * shows a loader on the server), so there is no hydration mismatch and no
 * Suspense boundary needed as there would be with useSearchParams.
 */
export function useUrlSearch(key = "q") {
  const [value, setValue] = React.useState(() =>
    typeof window === "undefined" ? "" : (new URLSearchParams(window.location.search).get(key) ?? ""),
  );

  React.useEffect(() => {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
  }, [key, value]);

  return [value, setValue] as const;
}
