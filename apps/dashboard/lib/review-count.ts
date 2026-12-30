"use client";

import * as React from "react";
import { reviewApi } from "@/lib/review-api";

// The number next to Review in the menu. One for the whole app: the list and every page that decides something set it.
let count = 0;
let asked = 0;
const listeners = new Set<() => void>();

export function setReviewCount(next: number) {
  asked += 1;
  count = next;
  listeners.forEach((listener) => listener());
}

/** Asks the server again. An answer that comes after a newer one is dropped; on an error the last number stays. */
export async function refreshReviewCount() {
  const turn = (asked += 1);
  const answer = await reviewApi.waiting().catch(() => null);
  if (answer && turn === asked) setReviewCount(answer.data.count);
}

export function useReviewCount() {
  return React.useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => count,
    () => 0,
  );
}
