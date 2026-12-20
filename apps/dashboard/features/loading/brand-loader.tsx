"use client";

import * as React from "react";
import { BrandMark, cn } from "@dark-horse-safety/ui";

/** Pulsing brand logo used for page / listing loaders. */
export function BrandLoader({
  size = "md",
  label = "Loading",
  className,
}: {
  size?: "sm" | "md" | "lg";
  label?: string;
  className?: string;
}) {
  const px = size === "sm" ? 36 : size === "lg" ? 72 : 52;

  return (
    <div
      className={cn(
        "mx-auto flex w-full max-w-xs flex-col items-center justify-center gap-3 text-center",
        className,
      )}
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      <div
        className="relative flex shrink-0 items-center justify-center"
        style={{ width: px, height: px }}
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
          size={px}
          className="relative z-[1] animate-pulse drop-shadow-[0_0_12px_rgba(253,253,255,0.12)]"
        />
      </div>
      {size !== "sm" ? (
        <p className="font-sans text-[12px] font-normal uppercase text-[#71717B]">
          {label}
        </p>
      ) : null}
    </div>
  );
}

/** Full-viewport / section overlay with brand loader. */
export function BrandLoaderOverlay({
  open,
  label = "Loading",
  className,
}: {
  open: boolean;
  label?: string;
  className?: string;
}) {
  if (!open) return null;
  return (
    <div
      className={cn(
        "absolute inset-0 z-20 flex items-center justify-center bg-[#09090B]/70 backdrop-blur-[2px]",
        className,
      )}
    >
      <BrandLoader label={label} />
    </div>
  );
}

/** Page-level loader: centred in the content area below the top bar. */
export function PageLoader({ label = "Loading", className }: { label?: string; className?: string }) {
  return (
    <div className={cn("flex min-h-[calc(100dvh-8rem)] w-full items-center justify-center bg-[#09090B] p-6", className)}>
      <BrandLoader label={label} />
    </div>
  );
}
