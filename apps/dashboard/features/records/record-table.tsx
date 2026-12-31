"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { cn, rowLinkProps } from "@dark-horse-safety/ui";
import { KindDot, type Kind } from "./kinds";

export type RecordColumn<T> = {
  id: string;
  header: string;
  /** The colour of what the column counts, as a dot before its header. */
  kind?: Kind;
  /** Numbers and amounts line up on the right. */
  align?: "right";
  className?: string;
  /** White and a little bolder, to find a row by: its name and its amount. The first column always is. */
  strong?: boolean;
  /** Nothing to say for this row: the cell stays empty, and on a phone its label goes too. */
  cell: (row: T) => React.ReactNode;
};

/** A small table inside a record page. On a phone each row is a block, with every value next to its label. */
export function RecordTable<T>({
  label,
  columns,
  rows,
  getKey,
  menu,
  rowHref,
  onRow,
  className,
}: {
  /** For screen readers: what the table lists. */
  label: string;
  /** The first one names the row. */
  columns: RecordColumn<T>[];
  rows: T[];
  getKey: (row: T, index: number) => string;
  /** The row's actions, last on the row. */
  menu?: (row: T) => React.ReactNode;
  /** A click anywhere on the row opens this. */
  rowHref?: (row: T) => string;
  /** Opens the row on this page (a panel); `rowHref` is then for a new browser tab. */
  onRow?: (row: T) => void;
  className?: string;
}) {
  const router = useRouter();
  return (
    <table aria-label={label} className={cn("clear-table relative w-full border-collapse text-left font-sans text-[14px] leading-5 max-sm:block", className)}>
      <thead className="max-sm:sr-only">
        <tr>
          {columns.map((column) => (
            <th key={column.id} scope="col" className={cn("px-3 py-2 text-[12px] uppercase first:rounded-l-md last:rounded-r-md", column.align === "right" && "text-right", column.className)}>
              {column.kind ? (
                <span className="mr-1.5 inline-block">
                  <KindDot kind={column.kind} />
                </span>
              ) : null}
              {column.header}
            </th>
          ))}
          {menu ? (
            <th scope="col" className="w-10 rounded-r-md">
              <span className="sr-only">Actions</span>
            </th>
          ) : null}
        </tr>
      </thead>
      <tbody className="max-sm:block">
        {rows.map((row, index) => (
          <tr
            key={getKey(row, index)}
            {...(rowHref ? rowLinkProps(() => (onRow ? onRow(row) : router.push(rowHref(row))), rowHref(row)) : null)}
            className={cn("max-sm:relative max-sm:block max-sm:py-3", rowHref && "cursor-pointer focus-visible:bg-[#202024]")}
          >
            {columns.map((column, at) => {
              const value = column.cell(row);
              const blank = value === null || value === undefined || value === "" || value === false;
              return (
                <td
                  key={column.id}
                  data-strong={column.strong || !at || undefined}
                  className={cn(
                    "break-words px-3 py-3 align-top max-sm:flex max-sm:justify-between max-sm:gap-4 max-sm:px-0 max-sm:py-0.5",
                    at === 0 && menu && "max-sm:pr-10",
                    column.align === "right" && "tabular-nums sm:text-right",
                    blank && "max-sm:hidden",
                  )}
                >
                  {at ? <span className="shrink-0 text-[#A1A1AA] sm:hidden">{column.header}</span> : null}
                  <div className={cn("min-w-0", at > 0 && "max-sm:text-right")}>{value}</div>
                </td>
              );
            })}
            {menu ? <td className="w-10 py-2 align-top max-sm:absolute max-sm:right-0 max-sm:top-1 max-sm:p-0">{menu(row)}</td> : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
