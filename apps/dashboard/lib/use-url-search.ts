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
  // Back and Forward win over what was typed or picked since.
  React.useEffect(() => subscribe(() => setTyped(null)), []);

  React.useEffect(() => {
    if (typed === null) return;
    const url = new URL(window.location.href);
    if (typed) url.searchParams.set(key, typed);
    else url.searchParams.delete(key);
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
  }, [key, typed]);

  return [value, setTyped as (next: string) => void] as const;
}

/**
 * Several list settings kept in the URL the same way (filters, sort, page), so refresh,
 * Back and shared links keep them. `defaults` must be a module constant; values equal to
 * their default are left out of the URL.
 */
export function useUrlParams<T extends Record<string, string>>(defaults: T) {
  const search = React.useSyncExternalStore(subscribe, () => window.location.search, () => "");
  const [local, setLocal] = React.useState<T | null>(null);
  const fromUrl = React.useMemo(() => {
    const params = new URLSearchParams(search);
    return Object.fromEntries(Object.entries(defaults).map(([k, d]) => [k, params.get(k) ?? d])) as T;
  }, [defaults, search]);
  const value = local ?? fromUrl;

  React.useEffect(() => {
    if (local === null) return;
    const url = new URL(window.location.href);
    for (const [k, d] of Object.entries(defaults)) {
      if (local[k] && local[k] !== d) url.searchParams.set(k, local[k]!);
      else url.searchParams.delete(k);
    }
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
  }, [defaults, local]);

  const update = (patch: Partial<T>) => setLocal((prev) => ({ ...(prev ?? fromUrl), ...patch }));
  return [value, update] as const;
}

/** One setting of the address, read only; `pushUrl` changes it. */
export function useUrlValue(key: string) {
  return React.useSyncExternalStore(
    subscribe,
    () => new URLSearchParams(window.location.search).get(key) ?? "",
    () => "",
  );
}

/** Changes the address as a step of its own, so Back undoes it (the hooks above replace the address instead). "" removes a setting. */
export function pushUrl(patch: Record<string, string>) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(patch)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  if (url.href === window.location.href) return;
  window.history.pushState(null, "", url);
  // The browser is silent about pushState; Next ignores a popstate without a state.
  window.dispatchEvent(new PopStateEvent("popstate"));
}

/** Opens a tab of a merged page. The filters of one list mean nothing on another, so everything else but `keep` leaves the address. */
export function openListTab(tab: string, keep: string[] = []) {
  pushUrl({ ...Object.fromEntries([...new URLSearchParams(window.location.search).keys()].filter((key) => !keep.includes(key)).map((key) => [key, ""])), tab });
}

/**
 * False on the first render, true from the next one. On an in-app link the first render still reads the old URL;
 * lists pass this as `enabled` so their first request already carries the link's ?rep= / filters.
 */
export function useUrlReady() {
  const [ready, setReady] = React.useState(false);
  // Set after the commit (Next has switched the URL by then); the microtask keeps it out of the effect pass itself.
  React.useEffect(() => queueMicrotask(() => setReady(true)), []);
  return ready;
}

const LIST_URL_KEY = (path: string) => `list-url:${path}`;

/** A list page keeps its current URL (search, filters, page) so its detail page's Back returns to the same view. */
export function useRememberListUrl() {
  React.useEffect(() => {
    try {
      window.sessionStorage.setItem(LIST_URL_KEY(window.location.pathname), window.location.pathname + window.location.search);
    } catch {
      /* storage off: Back goes to the plain list */
    }
  });
}

/** Where a detail page's Back goes: the list as the user left it, else the plain list. */
export function listBackHref(path: string) {
  try {
    return window.sessionStorage.getItem(LIST_URL_KEY(path)) ?? path;
  } catch {
    return path;
  }
}

/** `value` once it has stopped changing for `ms` (search boxes: one request per pause, not per key). */
export function useDebouncedValue<T>(value: T, ms = 300) {
  const [settled, setSettled] = React.useState(value);
  React.useEffect(() => {
    const t = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return settled;
}
