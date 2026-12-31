"use client";

import * as React from "react";
import { useAutoAnimate } from "@formkit/auto-animate/react";
import { cn } from "../lib/cn";
import { BoneRows } from "./bone";

export interface DashboardDataTableColumn<T> {
  id: string;
  header: React.ReactNode;
  /** Tailwind width / min-width hint, e.g. "min-w-[140px]" */
  className?: string;
  /** Locked column width, e.g. "160px". Used with packed so the header and the cell share one column. */
  width?: string;
  align?: "left" | "center" | "right";
  /** Let long values wrap onto more lines instead of being cut off (default: one line). */
  wrap?: boolean;
  /** White and a little bolder, to find a row by: its name and its amount. The first column always is. */
  strong?: boolean;
  cell: (row: T) => React.ReactNode;
}

export interface DashboardDataTableProps<T> {
  columns: DashboardDataTableColumn<T>[];
  rows: T[];
  getRowId: (row: T) => string;
  /** Plain text or rich empty-state content (e.g. CRM state panels). */
  emptyMessage?: React.ReactNode;
  /** What is loading ("incidents"), while there is nothing to show yet: grey rows instead of `emptyMessage`. */
  loading?: string | false;
  className?: string;
  /** Optional click handler for entire row */
  onRowClick?: (row: T) => void;
  /** Where the row leads. Lets Cmd/Ctrl-click and middle-click open it in a new tab. */
  rowHref?: (row: T) => string | undefined;
  /** Flush inside a parent panel (no outer border-[0.5px] / radius) */
  embedded?: boolean;
  /** Controlled row selection */
  selectedIds?: string[];
  onSelectedIdsChange?: (ids: string[]) => void;
  /** Show leading checkbox column */
  selectable?: boolean;
  /** Names the row for its checkbox ("Select 21000312"); the default names it by row id. */
  getRowLabel?: (row: T) => string;
  /** One shared column grid so headers and cells stay aligned. */
  fixedLayout?: boolean;
  /**
   * Size each column to its content and keep the header on that same column.
   * Extra panel space stays to the right of the table instead of opening a gap
   * between columns.
   */
  packed?: boolean;
}

function alignClass(align?: "left" | "center" | "right") {
  if (align === "center") return "text-center";
  if (align === "right") return "text-right";
  return "text-left";
}

function columnPixels(width?: string) {
  const parsed = Number.parseFloat(width ?? "");
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 160;
}

function Checkbox({
  checked,
  indeterminate,
  onChange,
  ariaLabel,
}: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel: string;
}) {
  const ref = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (ref.current) ref.current.indeterminate = Boolean(indeterminate);
  }, [indeterminate]);

  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      aria-label={ariaLabel}
      onChange={(event) => onChange(event.target.checked)}
      onClick={(event) => event.stopPropagation()}
      className="h-4 w-4 cursor-pointer appearance-none rounded-[4px] border-[0.5px] border-[#27272A] bg-[#18181B] checked:border-[#E4E4E7] checked:bg-[#E4E4E7] checked:bg-[length:12px_12px] checked:bg-center checked:bg-no-repeat"
      style={
        checked
          ? {
              backgroundImage:
                "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath fill='%23121212' d='M6.5 11.2 3.3 8l1.1-1.1 2.1 2.1 5-5L12.6 5z'/%3E%3C/svg%3E\")",
            }
          : undefined
      }
    />
  );
}

/** Shared dark data table used across CRM / HR / Ops list pages. */
/** Clicks on a button, link or input inside the row belong to that control, not the row. */
function fromInnerControl(event: React.MouseEvent<HTMLElement>) {
  const hit = (event.target as Element).closest("a, button, input, select, textarea, label, [role='menuitem']");
  return hit !== null && event.currentTarget.contains(hit);
}

/**
 * Makes a table row behave like a link: Tab + Enter opens it, and with an href
 * Cmd/Ctrl-click or middle-click opens it in a new tab.
 */
export function rowLinkProps(open: () => void, href?: string) {
  return {
    tabIndex: 0,
    onClick: (event: React.MouseEvent<HTMLElement>) => {
      if (fromInnerControl(event) || window.getSelection()?.toString()) return;
      if (href && (event.metaKey || event.ctrlKey)) window.open(href, "_blank", "noopener");
      else open();
    },
    onAuxClick: (event: React.MouseEvent<HTMLElement>) => {
      if (href && event.button === 1 && !fromInnerControl(event)) window.open(href, "_blank", "noopener");
    },
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      open();
    },
  };
}

export function DashboardDataTable<T>({
  columns,
  rows,
  getRowId,
  emptyMessage = "No results",
  loading = false,
  className,
  onRowClick,
  rowHref,
  embedded = false,
  selectedIds,
  onSelectedIdsChange,
  selectable = false,
  getRowLabel,
  fixedLayout = false,
  packed = false,
}: DashboardDataTableProps<T>) {
  // Some lists bring their own checkbox as the first column.
  const nameColumn = columns.find((col) => col.id !== "select")?.id;
  const ids = rows.map(getRowId);
  const selected = selectedIds ?? [];
  const allSelected = ids.length > 0 && ids.every((id) => selected.includes(id));
  const someSelected = ids.some((id) => selected.includes(id)) && !allSelected;
  const colSpan = columns.length + (selectable ? 1 : 0);
  const waiting = Boolean(loading) && !rows.length;

  // Rows slide/fade when filtered, sorted, added or removed.
  const [bodyRef] = useAutoAnimate<HTMLTableSectionElement>({ duration: 180 });

  // Show scroll arrows when columns run past either edge.
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const [edges, setEdges] = React.useState({ left: false, right: false });
  React.useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => {
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => {
      el.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, []);
  const scrollSideways = (direction: 1 | -1) => {
    const el = scrollRef.current;
    el?.scrollBy({ left: direction * el.clientWidth * 0.8, behavior: "smooth" });
  };

  function toggleAll(checked: boolean) {
    if (!onSelectedIdsChange) return;
    if (checked) {
      onSelectedIdsChange(Array.from(new Set([...selected, ...ids])));
    } else {
      onSelectedIdsChange(selected.filter((id) => !ids.includes(id)));
    }
  }

  function toggleOne(id: string, checked: boolean) {
    if (!onSelectedIdsChange) return;
    if (checked) onSelectedIdsChange([...selected, id]);
    else onSelectedIdsChange(selected.filter((item) => item !== id));
  }

  return (
    <div
      className={cn(
        "overflow-hidden bg-panel",
        embedded
          ? "rounded-none border-0"
          : "rounded-lg border-[0.5px] border-divider",
        className,
      )}
    >
      <div className="relative">
      {waiting ? <span role="status" className="sr-only">Loading {loading}</span> : null}
      {edges.left ? (
        <>
          <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 z-10 w-10 bg-gradient-to-r from-panel to-transparent" />
          <ScrollArrow direction={-1} onClick={() => scrollSideways(-1)} />
        </>
      ) : null}
      {edges.right ? (
        <>
          <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 z-10 w-10 bg-gradient-to-l from-panel to-transparent" />
          <ScrollArrow direction={1} onClick={() => scrollSideways(1)} />
        </>
      ) : null}
      <div ref={scrollRef} className="overflow-x-auto [-ms-overflow-style:auto] [scrollbar-width:thin]">
        <table
          className={cn(
            "dashboard-data-table clear-table border-collapse text-left",
            // Auto layout everywhere: a column is never narrower than its header.
            packed
              ? "w-max"
              : fixedLayout
                ? "w-full"
                : "w-full min-w-0 md:min-w-[640px] xl:min-w-[900px]",
          )}
        >
          {fixedLayout || packed ? (
            <colgroup>
              {selectable ? <col style={{ width: packed ? 44 : "4%" }} /> : null}
              {columns.map((col) => (
                <col key={col.id} style={{ width: col.width }} className={col.width ? undefined : col.className} />
              ))}
            </colgroup>
          ) : null}
          <thead>
            <tr>
              {selectable ? (
                <th
                  scope="col"
                  className="h-9 w-12 px-4 align-middle"
                >
                  <Checkbox
                    checked={allSelected}
                    indeterminate={someSelected}
                    onChange={toggleAll}
                    ariaLabel="Select all rows"
                  />
                </th>
              ) : null}
              {columns.map((col) => (
                <th
                  key={col.id}
                  scope="col"
                  style={packed ? { width: columnPixels(col.width) } : undefined}
                  className={cn(
                    "h-9 overflow-hidden whitespace-nowrap px-3 align-middle font-sans text-[13px] uppercase leading-none",
                    alignClass(col.align),
                    col.className,
                    // Headers show in full: the column's cap (max-w-*) applies to its cells, not its header.
                    "max-w-none",
                  )}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          {waiting ? (
            <tbody key="loading">
              <BoneRows columns={colSpan} />
            </tbody>
          ) : (
          <tbody ref={bodyRef}>
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={colSpan}
                  className={cn(
                    "px-4 text-center font-sans text-[13px] font-normal uppercase readable:normal-case text-[#A1A1AA]",
                    typeof emptyMessage === "string" ? "py-10" : "py-4",
                  )}
                >
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              rows.map((row) => {
                const id = getRowId(row);
                const isSelected = selected.includes(id);
                const href = rowHref?.(row);
                return (
                  <tr
                    key={id}
                    {...(onRowClick ? rowLinkProps(() => onRowClick(row), href) : {})}
                    className={cn(
                      onRowClick && "cursor-pointer focus-visible:bg-[#202024]",
                      isSelected && "bg-white/[0.02]",
                    )}
                  >
                    {selectable ? (
                      <td className="box-border h-9 w-12 px-4 align-middle">
                        <Checkbox
                          checked={isSelected}
                          onChange={(checked) => toggleOne(id, checked)}
                          ariaLabel={getRowLabel ? `Select ${getRowLabel(row)}` : `Select row ${id}`}
                        />
                      </td>
                    ) : null}
                    {columns.map((col) => (
                      <td
                        key={col.id}
                        data-strong={col.strong || col.id === nameColumn || undefined}
                        style={packed ? { width: columnPixels(col.width), maxWidth: columnPixels(col.width) } : undefined}
                        className={cn(
                          "box-border h-9 min-w-0 overflow-hidden px-3 py-2 align-middle font-sans text-[13px] uppercase readable:normal-case leading-5",
                          packed && "h-auto min-h-9 px-3",
                          // One line per value; the table scrolls sideways instead of squeezing columns.
                          !packed && !fixedLayout && !col.wrap && "whitespace-nowrap [&_*]:!whitespace-nowrap",
                          col.wrap && "h-auto whitespace-normal leading-snug [overflow-wrap:anywhere]",
                          alignClass(col.align),
                          col.align === "right" && "tabular-nums",
                          col.className,
                        )}
                      >
                        <div
                          className={cn(
                            "min-w-0 max-w-full overflow-hidden",
                            !packed && !fixedLayout && !col.wrap && "max-w-[440px] text-ellipsis [&_*]:text-ellipsis",
                            // Set widths: cells fill the column but never widen it; only the header can.
                            (packed || (fixedLayout && col.width)) && "w-0 min-w-full",
                          )}
                        >
                          {renderTableCellContent(col.cell(row))}
                        </div>
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
          )}
        </table>
      </div>
      </div>
    </div>
  );
}

function ScrollArrow({ direction, onClick }: { direction: 1 | -1; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={direction === 1 ? "Scroll table right" : "Scroll table left"}
      className={cn(
        "absolute top-1 z-20 flex h-7 w-7 items-center justify-center rounded-full border-[0.5px] border-[#3F3F46] bg-[#18181B] text-[#E4E4E7] shadow-md hover:bg-[#27272A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4E4E7]",
        direction === 1 ? "right-1.5" : "left-1.5",
      )}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden className={direction === -1 ? "rotate-180" : undefined}>
        <path d="M9 6l6 6-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

export interface DashboardTableTruncatedTextProps {
  children: string;
  className?: string;
  /** Extra classes for the tooltip panel */
  tipClassName?: string;
}

function isClamped(el: HTMLElement) {
  return el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
}

/** Ellipsis text — shows full value in a fixed tooltip when truncated. */
export function DashboardTableTruncatedText({
  children,
  className,
  tipClassName,
}: DashboardTableTruncatedTextProps) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const [truncated, setTruncated] = React.useState(false);
  const [tip, setTip] = React.useState<{ top: number; left: number } | null>(
    null,
  );

  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    const measure = () => {
      setTruncated(isClamped(el));
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [children]);

  function openTip() {
    const el = ref.current;
    if (!el) return;
    const isTruncated = isClamped(el);
    setTruncated(isTruncated);
    if (!isTruncated) return;
    const rect = el.getBoundingClientRect();
    setTip({ top: rect.bottom + 6, left: rect.left });
  }

  function closeTip() {
    setTip(null);
  }

  return (
    <>
      <span
        ref={ref}
        className={cn(
          // Wrappable but clamped to one line, so table columns can shrink and ellipsize instead of overflowing.
          "line-clamp-1 max-w-full whitespace-normal [overflow-wrap:anywhere]",
          className,
        )}
        title={truncated && !tip ? children : undefined}
        onMouseEnter={openTip}
        onMouseLeave={closeTip}
        onFocus={openTip}
        onBlur={closeTip}
        tabIndex={truncated ? 0 : undefined}
      >
        {children}
      </span>
      {tip ? (
        <span
          role="tooltip"
          className={cn(
            "pointer-events-none fixed z-[80] max-w-[min(280px,70vw)] rounded-md border-[0.5px] border-[#2E2E2E] bg-[#18181B] px-2.5 py-1.5 font-sans text-[12px] font-normal uppercase readable:normal-case leading-snug text-[#E4E4E7] shadow-lg",
            tipClassName,
          )}
          style={{ top: tip.top, left: tip.left }}
        >
          {children}
        </span>
      ) : null}
    </>
  );
}

function renderTableCellContent(content: React.ReactNode) {
  if (typeof content === "string" || typeof content === "number") {
    return (
      <DashboardTableTruncatedText className="min-w-0 w-full max-w-full">
        {String(content)}
      </DashboardTableTruncatedText>
    );
  }
  return content;
}

export interface DashboardTablePrimaryCellProps {
  title: string;
  subtitle?: string;
  className?: string;
  /** Underline title — used on contacts / rules list links */
  underline?: boolean;
}

/** Name + muted ID stack used in customer / employee primary columns. */
export function DashboardTablePrimaryCell({
  title,
  subtitle,
  className,
  underline = false,
}: DashboardTablePrimaryCellProps) {
  return (
    <div
      className={cn(
        "flex w-full min-w-0 max-w-[220px] flex-col gap-1",
        className,
      )}
    >
      <DashboardTableTruncatedText
        className={cn(
          "font-sans text-[13px] uppercase readable:normal-case leading-5 text-[#E4E4E7]",
          // one line cut at the character, so names use the column's width; the underline follows the text, not the box
          "block whitespace-nowrap text-ellipsis",
          underline && "underline decoration-[#E4E4E7]/75 decoration-[0.5px] underline-offset-[3px]",
        )}
      >
        {title}
      </DashboardTableTruncatedText>
      {subtitle ? (
        <DashboardTableTruncatedText className="font-sans text-[12px] font-normal uppercase readable:normal-case leading-4 text-[#A1A1AA]">
          {subtitle}
        </DashboardTableTruncatedText>
      ) : null}
    </div>
  );
}

export interface DashboardTableBadgeStackProps {
  children: React.ReactNode;
  className?: string;
}

/** Vertical stack of status pills inside a table cell. */
export function DashboardTableBadgeStack({
  children,
  className,
}: DashboardTableBadgeStackProps) {
  return (
    <div className={cn("flex max-w-[160px] flex-col items-start gap-2", className)}>
      {children}
    </div>
  );
}
