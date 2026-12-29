"use client";

/** The API writes "DEC 27 – JAN 9, 2027". */
const months = (dates: string) => dates.replace(/[A-Z]{3}/g, (m) => m[0] + m.slice(1).toLowerCase());

/** Says why a pay cycle screen opened on an older cycle, and leads to the current one. */
export function CurrentCycleNote({
  cycle,
  isEmpty,
  onShow,
}: {
  cycle: { id: string; dateRange: string };
  isEmpty?: boolean;
  onShow: (cycleId: string) => void;
}) {
  return (
    <p className="font-sans text-[13px] leading-5 text-[#A1A1AA]">
      {isEmpty ? `The current cycle (${months(cycle.dateRange)}) has no jobs or time yet, so this is the last worked one. ` : ""}
      <button type="button" className="underline underline-offset-2" onClick={() => onShow(cycle.id)}>
        Show the current cycle
      </button>
    </p>
  );
}
