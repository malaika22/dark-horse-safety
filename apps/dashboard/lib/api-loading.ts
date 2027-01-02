"use client";

type Listener = (count: number) => void;

let pending = 0;
const listeners = new Set<Listener>();

function emit() {
  for (const listener of listeners) listener(pending);
}

/** Subscribe to in-flight API request count (client-only). */
export function subscribeApiLoading(listener: Listener) {
  listeners.add(listener);
  listener(pending);
  return () => {
    listeners.delete(listener);
  };
}

export function getApiPendingCount() {
  return pending;
}

function beginApi() {
  pending += 1;
  emit();
}

function endApi() {
  pending = Math.max(0, pending - 1);
  emit();
}

let quiet = false;

/** For reads nobody asked for (auto-refresh): requests that start inside `run` do not show the loading bar. */
export function withoutLoadingBar<T>(run: () => T): T {
  const before = quiet;
  quiet = true;
  try {
    return run();
  } finally {
    quiet = before;
  }
}

/** Wrap any promise so the global logo loader tracks it. */
export function trackApiPromise<T>(promise: Promise<T>): Promise<T> {
  if (quiet) return promise;
  beginApi();
  return promise.finally(() => {
    endApi();
  });
}
