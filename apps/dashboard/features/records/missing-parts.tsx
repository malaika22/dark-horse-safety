"use client";

import { missingPartsOf } from "@/lib/whole-answer";

/** Above the tabs of a record page: says that a part did not come with the answer, so an empty tab is not read as "none". */
export function MissingParts({ of, onRetry }: { of: object | null | undefined; onRetry: () => void }) {
  if (!missingPartsOf(of).length) return null;
  return (
    <p role="status" className="rounded-lg border-l-[3px] border-[#FFB900] bg-[#FFB900]/10 px-3 py-2 font-sans text-[14px] leading-5 text-[#E4E4E7]">
      Some of this page could not be loaded, so a part that looks empty may have something in it. The app may be updating.{" "}
      <button type="button" onClick={onRetry} className="underline underline-offset-2">
        Try again
      </button>
    </p>
  );
}
