"use client";

import * as React from "react";

function subscribe(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  return () => window.removeEventListener("popstate", onChange);
}

/**
 * Search text kept in the URL (?q=), so refresh, Back and shared links keep it.
 * Reads window.location directly: app pages only render in the browser (the shell
 * shows a loader on the server), so there is no hydration mismatch and no
 * Suspense boundary needed as there would be with useSearchParams.
 *
 * On an in-app link (router.push("/page?q=x")) the new page first renders while
 * the old URL is still showing; useSyncExternalStore re-reads it once Next has
 * switched the URL, so the link's search is kept. The URL is only rewritten
 * after the user types.
 */
export function useUrlSearch(key = "q") {
  const fromUrl = React.useSyncExternalStore(
    subscribe,
    () => new URLSearchParams(window.location.search).get(key) ?? "",
    () => "",
  );
  const [typed, setTyped] = React.useState<string | null>(null);
  const value = typed ?? fromUrl;

  React.useEffect(() => {
    if (typed === null) return;
    const url = new URL(window.location.href);
    if (typed) url.searchParams.set(key, typed);
    else url.searchParams.delete(key);
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
  }, [key, typed]);

  return [value, setTyped as (next: string) => void] as const;
}
