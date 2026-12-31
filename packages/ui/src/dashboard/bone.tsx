import * as React from "react";
import { cn } from "../lib/cn";

/** One grey bar of a loading skeleton. Give it a height and a width. */
export function Bone({ className }: { className?: string }) {
  return <div aria-hidden className={cn("animate-pulse rounded-md bg-[#27272A] motion-reduce:animate-none", className)} />;
}

const WIDTHS = ["w-24", "w-16", "w-20", "w-12", "w-28", "w-14"];

/** Table rows while the real ones load: goes inside a `tbody`, under the table's own header. */
export function BoneRows({ columns, rows = 8 }: { columns: number; rows?: number }) {
  return Array.from({ length: rows }, (_, row) => (
    <tr key={row} aria-hidden>
      {Array.from({ length: columns }, (_, column) => (
        <td key={column} className="h-[54px] px-3 py-2">
          <Bone className={cn("h-3 max-w-full", column ? WIDTHS[(row + column) % WIDTHS.length] : "w-28")} />
          {column ? null : <Bone className="mt-2 h-2.5 w-16" />}
        </td>
      ))}
    </tr>
  ));
}
