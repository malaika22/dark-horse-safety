"use client";

import * as React from "react";
import { DashboardPagination, DashboardSearchInput, DashboardStatCell, DashboardStatGrid, DashboardStatRow, DashboardToolbarButton, cn, type PanelIconName, DashboardSelect } from "@dark-horse-safety/ui";
import { LinesSkeleton } from "@/features/loading/skeletons";
import type { ApiData, ApiList, CrmChoice } from "@/lib/crm-api";
import { useDebouncedValue } from "@/lib/use-url-search";
import { EmptyLine, RecordEmpty, RecordPanel, RecordRows } from "./record-parts";

export const RECORD_PAGE_SIZE = 25;

/** Loads one tab's data when the tab opens, and again when `key` changes; the last answer stays while the next loads. */
export function useRecordData<T>(key: string, load: () => Promise<ApiData<T>>) {
  const [result, setResult] = React.useState<{ key: string; data: T | null; error: string | null }>({ key: "", data: null, error: null });
  const [version, setVersion] = React.useState(0);
  const wanted = `${key}#${version}`;
  React.useEffect(() => {
    let live = true;
    load()
      .then((res) => live && setResult({ key: wanted, data: res.data, error: null }))
      .catch((err: unknown) => live && setResult({ key: wanted, data: null, error: err instanceof Error ? err.message : "Something went wrong" }));
    return () => {
      live = false;
    };
    // `wanted` names everything `load` reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);
  const busy = result.key !== wanted;
  return { data: result.data, error: busy ? null : result.error, busy, reload: () => setVersion((v) => v + 1) };
}

/** Loading and "could not load" for one part of a page; the rest of the page still works. */
export function RecordLoad({ what, error, onRetry, skeleton }: { what: string; error: string | null; onRetry: () => void; /** The shape of what is loading; without it, a few rows of a list. */ skeleton?: React.ReactNode }) {
  if (!error) return skeleton ?? <LinesSkeleton what={what} />;
  return (
    <RecordEmpty bare kind="failed" title={`Could not load ${what}`} why={error} action={{ label: "Try again", onClick: onRetry }} />
  );
}

export function RecordPager({ page, total, onPage, pageSize = RECORD_PAGE_SIZE }: { page: number; total: number; onPage: (page: number) => void; pageSize?: number }) {
  if (total <= pageSize) return null;
  return <DashboardPagination className="mt-4" page={page} pageSize={pageSize} total={total} onPageChange={onPage} />;
}

/** Search box that reports once typing has stopped. */
export function RecordSearch({ label, value, onSearch }: { label: string; value: string; onSearch: (next: string) => void }) {
  const [typed, setTyped] = React.useState(value);
  const [shown, setShown] = React.useState(value);
  // Cleared (or changed) from outside the box.
  if (value !== shown) {
    setShown(value);
    if (value !== typed.trim()) setTyped(value);
  }
  const settled = useDebouncedValue(typed.trim());
  const report = React.useEffectEvent((next: string) => {
    if (next !== value) onSearch(next);
  });
  React.useEffect(() => report(settled), [settled]);
  return (
    <DashboardSearchInput
      containerClassName="w-full flex-none sm:w-[260px]"
      aria-label={label}
      placeholder={label}
      value={typed}
      onChange={(event) => setTyped(event.target.value)}
    />
  );
}

export function RecordSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (next: string) => void; options: Array<{ value: string; label: string }> }) {
  return (
    <DashboardSelect
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="h-8 max-w-full rounded-[8px] border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase readable:normal-case text-[#E4E4E7]"
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </DashboardSelect>
  );
}

/** The figures on top of a list. Each one is a filter; the first one is the whole list, unless they are all `parts` of it. */
export function FilterFigures({ figures, parts }: { parts?: boolean; figures: Array<{ title: string; value: string; meta: string; on: boolean; onPick: () => void }> }) {
  return (
    <DashboardStatGrid>
      <DashboardStatRow className={cn("grid-cols-2", figures.length >= 7 ? "xl:grid-cols-7" : figures.length === 6 && "xl:grid-cols-6")}>
        {figures.map(({ title, value, meta, on, onPick }, index) => (
          <button key={title} type="button" aria-pressed={on} className={cn("text-left hover:bg-white/[0.03]", on && (parts || index > 0) && "bg-white/[0.06]")} onClick={onPick}>
            <DashboardStatCell title={title} value={value} meta={meta} />
          </button>
        ))}
      </DashboardStatRow>
    </DashboardStatGrid>
  );
}

/** A filter whose choices each say how many rows they give. Left out when there is nothing to choose. */
export function FilterChoice({ label, all, value, choices, words, onChange }: { label: string; all: string; value: string; choices: CrmChoice[]; words: (label: string) => string; onChange: (next: string) => void }) {
  if (!choices.length && !value) return null;
  return (
    <RecordSelect
      label={label}
      value={value}
      onChange={onChange}
      options={[
        { value: "", label: all },
        ...choices.map((choice) => ({ value: choice.value, label: `${words(choice.label)} (${choice.n.toLocaleString("en-US")})` })),
        // Picked, but no row is left with the other filters.
        ...(value && !choices.some((choice) => choice.value === value) ? [{ value, label: `This ${label.toLowerCase()} (0)` }] : []),
      ]}
    />
  );
}

export function FilterChip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn("rounded-full border-[0.5px] px-3 py-1 font-sans text-[13px] leading-5", on ? "border-[#E4E4E7] bg-[#27272A] text-[#E4E4E7]" : "border-[#3F3F46] text-[#A1A1AA] hover:text-[#E4E4E7]")}
    >
      {children}
    </button>
  );
}

/** A tab's list, paged on the server: its filters, its rows and the page buttons. */
export function RecordList<T>({
  title,
  icon,
  what,
  listKey,
  load,
  page,
  onPage,
  getKey,
  render,
  empty,
  filtered,
  onClear,
  children,
  trailing,
}: {
  title: string;
  icon?: PanelIconName;
  /** "jobs": used in "Loading jobs" (for screen readers) and "Could not load jobs". */
  what: string;
  /** Everything `load` reads besides the page: filters, and a number that changes to load again. */
  listKey: string;
  load: (page: { page: number; pageSize: number }) => Promise<ApiList<T>>;
  page: number;
  onPage: (page: number) => void;
  getKey: (item: T) => string;
  render: (item: T) => React.ReactNode;
  empty: string;
  /** A search or filter is on, so an empty list means "no match". */
  filtered?: boolean;
  onClear?: () => void;
  /** The search box and filters. */
  children?: React.ReactNode;
  trailing?: React.ReactNode;
}) {
  const { data, error, busy, reload } = useRecordData(`${listKey}|${page}`, () => load({ page, pageSize: RECORD_PAGE_SIZE }));
  return (
    <RecordPanel title={data ? `${title} · ${data.total.toLocaleString("en-US")}` : title} icon={icon} trailing={trailing}>
      {children ? <div className="mb-4 flex flex-wrap items-center gap-2">{children}</div> : null}
      {!data ? (
        <RecordLoad what={what} error={error} onRetry={reload} />
      ) : (
        <div aria-busy={busy} className={cn(busy && "opacity-60")}>
          {data.items.length ? (
            <RecordRows items={data.items} getKey={getKey} render={render} />
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <EmptyLine>{data.total ? "Nothing on this page" : filtered ? "No results for these filters" : empty}</EmptyLine>
              {data.total ? (
                <DashboardToolbarButton onClick={() => onPage(1)}>First page</DashboardToolbarButton>
              ) : filtered && onClear ? (
                <DashboardToolbarButton onClick={onClear}>Clear filters</DashboardToolbarButton>
              ) : null}
            </div>
          )}
          {data.items.length ? <RecordPager page={page} total={data.total} onPage={onPage} /> : null}
        </div>
      )}
    </RecordPanel>
  );
}
