"use client";

import * as React from "react";
import { BrandMark } from "@dark-horse-safety/ui";

/** Pulsing brand logo, for "Redirecting" to the login. Loading pages use skeletons.tsx. */
export function BrandLoader({
  label,
}: {
  label: string;
}) {
  return (
    <div
      className="mx-auto flex w-full max-w-xs flex-col items-center justify-center gap-3 text-center"
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      <div
        className="relative flex h-[52px] w-[52px] shrink-0 items-center justify-center"
      >
        <span
          className="pointer-events-none absolute inset-[-10px] animate-ping rounded-full bg-[#E4E4E7]/[0.06]"
          aria-hidden
        />
        <span
          className="pointer-events-none absolute inset-[-4px] animate-pulse rounded-full border-[0.5px] border-[#27272A]"
          aria-hidden
        />
        <BrandMark
          size={52}
          className="relative z-[1] animate-pulse drop-shadow-[0_0_12px_rgba(253,253,255,0.12)]"
        />
      </div>
      <p className="font-sans text-[12px] font-normal uppercase text-[#A1A1AA]">
        {label}
      </p>
    </div>
  );
}
