import * as React from "react";
import { Bone, BoneRows, DashboardPanel, DashboardStatGrid, DashboardStatRow, cn } from "@dark-horse-safety/ui";

/**
 * Loading screens in the shape of the page they stand for.
 * A page picks a shape (list, record, form) or puts the parts together itself,
 * with the counts of its own layout, so nothing jumps when the data arrives.
 */

const LOOKS = {
  /** Lists and records in capitals. */
  page: "space-y-5 overflow-x-hidden bg-[#09090B] p-5",
  /** Pages in normal case (`data-readable`). */
  records: "space-y-4 bg-shell p-3 sm:p-5",
  dashboard: "space-y-6 overflow-x-hidden bg-shell p-4 sm:p-5",
  /** Inside a page, tab or dialog that has its own padding. */
  bare: "space-y-4",
};
type Look = keyof typeof LOOKS;
type Base = { /** What is loading, for screen readers: "employees". */ what: string; look?: Look; className?: string };

const times = <T,>(n: number, make: (index: number) => T) => Array.from({ length: n }, (_, index) => make(index));
const LINES = ["w-[62%]", "w-[48%]", "w-[70%]", "w-[40%]", "w-[55%]"];

/** The page around the bones: its padding and gaps, and the one sentence a screen reader hears. */
export function Skeleton({ what, look = "bare", className, children }: Base & { children: React.ReactNode }) {
  return (
    <div role="status" data-readable={look === "records" || look === "dashboard" || undefined} className={cn("pointer-events-none relative", LOOKS[look], className)}>
      <span className="sr-only">Loading {what}</span>
      {children}
    </div>
  );
}

/* Parts */

/** Title and the line under it; `actions` are the buttons on the right. */
export function HeadingBones({ actions = 0, badges }: { actions?: number; badges?: boolean }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <Bone className="h-6 w-56" />
        <Bone className="mt-2 h-3 w-40" />
        {badges ? <Bone className="mt-3 h-5 w-48" /> : null}
      </div>
      {actions ? <div className="flex gap-2">{times(actions, (i) => <Bone key={i} className="h-8 w-24 rounded-[8px]" />)}</div> : null}
    </div>
  );
}

export function TabBones({ count }: { count: number }) {
  return <div className="flex gap-[3.5px] overflow-hidden rounded-[8px] bg-[#18181B] p-1">{times(count, (i) => <Bone key={i} className="h-[24.5px] w-20 shrink-0 rounded-[5.25px]" />)}</div>;
}

/** The search box and the filter buttons next to it. */
export function ToolbarBones({ filters = 2, search = true }: { filters?: number; search?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {search ? <Bone className="h-8 w-full rounded-[8px] sm:w-[260px]" /> : null}
      {times(filters, (i) => <Bone key={i} className="h-8 w-28 rounded-[8px]" />)}
    </div>
  );
}

function TileBone({ icons }: { icons?: boolean }) {
  return (
    <div className="px-4 py-3.5">
      <div className={cn("flex items-center justify-between gap-3", icons ? "h-8" : "h-5")}>
        <Bone className="h-3 w-24" />
        {icons ? <Bone className="h-8 w-8 shrink-0 rounded-[8px]" /> : null}
      </div>
      <Bone className="mb-1 mt-2.5 h-5 w-16" />
      <Bone className="mb-0.5 mt-1 h-2.5 w-28 max-w-full" />
    </div>
  );
}

/** The figures on top of a page: every skeleton draws them with this. `list`: one strip of cells. `dashboard`: each figure is its own panel. */
export function TileBones({ count, kind, icons, pairs }: { /** Several numbers are several rows. */ count: number | number[]; kind: "list" | "dashboard"; /** The square icon of each figure. */ icons?: boolean; /** Two in a row on a phone. */ pairs?: boolean }) {
  if (kind === "dashboard")
    return (
      <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
        {[count].flat().map((n) => times(n, (i) => <DashboardPanel key={i}><TileBone /></DashboardPanel>))}
      </div>
    );
  return (
    <DashboardStatGrid>
      {[count].flat().map((n, row) => (
        <DashboardStatRow key={row} columns={Math.min(n, 5) as 1 | 2 | 3 | 4 | 5} className={cn(pairs && "grid-cols-2", n >= 7 ? "xl:grid-cols-7" : n === 6 && "xl:grid-cols-6")}>
          {times(n, (i) => <TileBone key={i} icons={icons} />)}
        </DashboardStatRow>
      ))}
    </DashboardStatGrid>
  );
}

/** A whole table with its header band. `records`: the roomier table of record pages, whose rows are blocks on a phone. */
export function TableBones({ cols, rows = 8, records, bare }: { cols: number; rows?: number; records?: boolean; /** Inside a panel that is already there. */ bare?: boolean }) {
  const table = (
    <table aria-hidden className={cn("clear-table w-full border-collapse", records && "max-sm:block")}>
      <thead className={cn(records && "max-sm:hidden")}>
        <tr>
          {times(cols, (i) => (
            <th key={i} className={cn("h-9 px-3", records && "first:rounded-l-md last:rounded-r-md")}>
              <Bone className="h-2.5 w-14 bg-[#3F3F46]" />
            </th>
          ))}
        </tr>
      </thead>
      <tbody className={cn(records && "max-sm:block")}>
        {records
          ? times(rows, (row) => (
              <tr key={row} className="max-sm:block max-sm:py-3">
                {times(cols, (i) => (
                  <td key={i} className="px-3 py-3 align-top max-sm:flex max-sm:h-6 max-sm:items-center max-sm:justify-between max-sm:px-0 max-sm:py-0">
                    {i ? <Bone className="h-2.5 w-20 sm:hidden" /> : null}
                    <Bone className={cn("my-1 h-3", i ? "w-20" : "w-32")} />
                    {i ? null : <Bone className="mb-1 mt-3 h-2.5 w-20 max-sm:hidden" />}
                  </td>
                ))}
              </tr>
            ))
          : <BoneRows columns={cols} rows={rows} />}
      </tbody>
    </table>
  );
  if (bare) return <div className="overflow-hidden">{table}</div>;
  return <DashboardPanel className={cn("overflow-hidden", records && "px-4 pt-3")}>{table}</DashboardPanel>;
}

/** Rows of a list: a name with something on the right, and a line between the rows. */
export function LineBones({ lines = 4 }: { lines?: number }) {
  return (
    <div className="divide-y-[0.5px] divide-[#27272A]">
      {times(lines, (i) => (
        <div key={i} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
          <Bone className={cn("my-1 h-3", LINES[i % LINES.length])} />
          <Bone className="h-3 w-12 shrink-0" />
        </div>
      ))}
    </div>
  );
}

export function PanelBones({ lines, icon = true, divided, className, children }: { lines?: number; /** The square icon before the title. */ icon?: boolean; /** A line under the title, as on the CRM forms. */ divided?: boolean; className?: string; children?: React.ReactNode }) {
  return (
    <DashboardPanel className={cn("min-w-0 p-4", className)}>
      <div className={cn("flex items-center gap-2.5", icon ? "h-8" : "h-5")}>
        {icon ? <Bone className="h-8 w-8 rounded-[8px]" /> : null}
        <Bone className="h-4 w-36" />
      </div>
      <div className={cn("mt-4", divided && "-mx-4 mt-3 border-t-[0.5px] border-[#27272A] px-4 pt-4")}>{children ?? <LineBones lines={lines} />}</div>
    </DashboardPanel>
  );
}

/** A dashboard block: its small title and what is under it. */
export function SectionBones({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <Bone className="mb-3 mt-1 h-3 w-40" />
      {children}
    </div>
  );
}

/** Label above value, side by side. */
export function FactBones({ count, className }: { count: number; className?: string }) {
  return (
    <div className={cn("grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3", className)}>
      {times(count, (i) => (
        <div key={i}>
          <Bone className="my-0.5 h-3 w-16" />
          <Bone className="mb-1 mt-2 h-3 w-24 max-w-full" />
        </div>
      ))}
    </div>
  );
}

/** Label above its box, as in a form. */
export function FieldBones({ count, columns = 2 }: { count: number; columns?: 1 | 2 | 3 }) {
  return (
    <div className={cn("grid gap-4", columns === 2 ? "md:grid-cols-2" : columns === 3 && "md:grid-cols-3")}>
      {times(count, (i) => (
        <div key={i}>
          <Bone className="h-3 w-24" />
          <Bone className="mt-2 h-10 w-full rounded-lg" />
        </div>
      ))}
    </div>
  );
}

/** Cards next to each other: trucks, places, packets. */
export function CardBones({ count = 6, lines = 3, photo, className }: { count?: number; lines?: number; /** A picture on top of each card. */ photo?: boolean; className?: string }) {
  return <div className={cn("grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3", className)}>{times(count, (i) => (photo ? <DashboardPanel key={i} className="p-4"><Bone className="mb-3 h-36 w-full rounded-lg" /><LineBones lines={lines} /></DashboardPanel> : <PanelBones key={i} icon={false} lines={lines} />))}</div>;
}

/** A list to pick from on the left, the picked one on the right. */
export function ListAndPanelBones() {
  return (
    <div className="grid gap-4 xl:grid-cols-[320px_minmax(0,1fr)] xl:items-start">
      <PanelBones icon={false} lines={6} />
      <PanelBones lines={7} />
    </div>
  );
}

/** A map with the list of its places on the right. */
export function MapBones({ places = 5, full }: { places?: number; /** The map alone, taller. */ full?: boolean }) {
  return (
    <div className={cn("grid grid-cols-1 items-start gap-4", places > 0 && "lg:grid-cols-[minmax(0,1.45fr)_minmax(300px,0.9fr)]")}>
      <DashboardPanel>
        <Bone className={cn("rounded-b-none rounded-t-lg", full ? "h-[280px] sm:h-[420px] md:h-[680px]" : "h-[240px] sm:h-[360px] md:h-[520px]")} />
        <Bone className="mx-4 my-4 h-3 w-56 max-w-[80%]" />
      </DashboardPanel>
      {places ? <div className="space-y-3">{times(places, (i) => <PanelBones key={i} icon={false} lines={1} />)}</div> : null}
    </div>
  );
}

/** Columns standing for the days or the bars of a chart. */
export function ChartBones() {
  return (
    <DashboardPanel className="p-4">
      <Bone className="h-3 w-64 max-w-full" />
      <div className="mt-4 flex h-[160px] items-end gap-2">
        {times(14, (i) => (
          <Bone key={i} className={cn("flex-1 rounded-b-none", ["h-[45%]", "h-[70%]", "h-[55%]", "h-[85%]", "h-[35%]"][i % 5])} />
        ))}
      </div>
      <Bone className="mt-2 h-3 w-full" />
    </DashboardPanel>
  );
}

/** A month or a week. `lead`: a first column with the names (technicians, sales reps). */
export function CalendarBones({ rows = 5, days = 7, lead, cell = "min-h-[96px]" }: { rows?: number; days?: number; lead?: boolean; cell?: string }) {
  const line = "border-[#27272A] border-t-[0.5px] border-l-[0.5px] p-2";
  return (
    <DashboardPanel className="overflow-hidden">
      <div className="-ml-px grid" style={{ gridTemplateColumns: `${lead ? "132px " : ""}repeat(${days}, minmax(0, 1fr))` }}>
        {times(days + (lead ? 1 : 0), (i) => (
          <div key={i} className="bg-[#232327] px-3 py-3">
            <Bone className="h-3 w-10 max-w-full bg-[#3F3F46]" />
          </div>
        ))}
        {times(rows * (days + (lead ? 1 : 0)), (i) => (
          <div key={i} className={cn(line, cell)}>
            <Bone className="h-3 w-5" />
            {i % 3 ? null : <Bone className="mt-3 h-6 w-full" />}
          </div>
        ))}
      </div>
    </DashboardPanel>
  );
}

/* Whole pages */

/** A list page. Every number left out is a part the page does not have; `children` stand in place of the table (cards, a calendar). */
export function ListSkeleton({ what, look = "page", className, heading, tabs, tiles, icons, filters, filterTabs, cols, rows, records = look === "records", children }: Base & {
  heading?: boolean;
  /** Tabs above everything. */
  tabs?: number;
  tiles?: number | number[];
  /** The figures have the square icon. */
  icons?: boolean;
  /** Buttons next to the search box. */
  filters?: number;
  /** Tabs between the figures and the search box. */
  filterTabs?: number;
  cols?: number;
  rows?: number;
  /** The table is a RecordTable, not a DashboardDataTable. */
  records?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <Skeleton what={what} look={look} className={className}>
      {tabs ? <TabBones count={tabs} /> : null}
      {heading ? <HeadingBones /> : null}
      {tiles ? <TileBones kind="list" count={tiles} icons={icons} pairs={records || look === "records"} /> : null}
      {filterTabs ? <TabBones count={filterTabs} /> : null}
      {filters === undefined ? null : <ToolbarBones filters={filters} />}
      {cols ? <TableBones cols={cols} rows={rows} records={records} /> : null}
      {children}
    </Skeleton>
  );
}

/** A dashboard while only its address is known; the dashboards put their own blocks together. */
export function DashboardSkeleton({ what, tiles }: { what: string; tiles?: number }) {
  return (
    <Skeleton what={what} look="dashboard">
      <HeadingBones actions={1} />
      {tiles ? <TileBones kind="dashboard" count={tiles} /> : null}
      <SectionBones>
        <ChartBones />
      </SectionBones>
      <SectionBones>
        <CardBones count={3} className="gap-2 md:grid-cols-1 lg:grid-cols-3" />
      </SectionBones>
    </Skeleton>
  );
}

/** A record page: the header card with its facts, the tabs, and panels in two columns. */
export function RecordSkeleton({ what, look = "records", className, media, facts = 5, tabs = 0, tiles, left = [4], right = [5], columns = "lg:grid-cols-2", children }: Base & {
  /** The square with a photo, icon or initials before the name. */
  media?: boolean;
  /** 0: no header card, only a title and a line under it. */
  facts?: number;
  tabs?: number;
  tiles?: number;
  /** Lines per panel, from top to bottom. */
  left?: number[];
  right?: number[];
  columns?: string;
  /** In place of the two columns. */
  children?: React.ReactNode;
}) {
  return (
    <Skeleton what={what} look={look} className={className}>
      {facts ? (
        <DashboardPanel className="p-4">
          <div className="flex items-start gap-3 sm:gap-4">
            {media ? <Bone className="h-16 w-16 shrink-0 rounded-[12px] sm:h-24 sm:w-24" /> : null}
            <div className="min-w-0">
              <Bone className="my-1 h-3 w-24" />
              <Bone className="mt-2 h-6 w-56 max-w-full" />
              <Bone className="mt-2 h-5 w-32" />
            </div>
          </div>
          <FactBones count={facts} className="mt-3 border-t-[0.5px] border-[#27272A] pt-3 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none" />
        </DashboardPanel>
      ) : (
        <HeadingBones badges />
      )}
      {tiles ? <TileBones kind="list" count={tiles} icons /> : null}
      {tabs ? <TabBones count={tabs} /> : null}
      {children ?? (
        <div className={cn("grid grid-cols-1 items-start gap-4", right.length > 0 && columns)}>
          {[left, right].map((side, i) => (side.length ? <div key={i} className="min-w-0 space-y-4">{side.map((lines, at) => <PanelBones key={at} lines={lines} />)}</div> : null))}
        </div>
      )}
    </Skeleton>
  );
}

/** A form page: a button on top, a panel per section with its fields, the buttons at the end. */
export function FormSkeleton({ what, look = "page", className, back = true, sections, columns = 2, icon, divided, side }: Base & {
  back?: boolean;
  /** Fields per section. */
  sections: number[];
  columns?: 1 | 2 | 3;
  icon?: boolean;
  divided?: boolean;
  /** Lines per panel in the column on the right. */
  side?: number[];
}) {
  const panels = sections.map((fields, i) => (
    <PanelBones key={i} icon={icon} divided={divided}>
      <FieldBones count={fields} columns={columns} />
    </PanelBones>
  ));
  return (
    <Skeleton what={what} look={look} className={className}>
      {back ? <Bone className="h-8 w-24 rounded-[8px]" /> : null}
      {side ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 space-y-4">{panels}</div>
          <div className="space-y-4">{side.map((lines, i) => <PanelBones key={i} lines={lines} />)}</div>
        </div>
      ) : (
        panels
      )}
      <div className="flex justify-end gap-2">
        <Bone className="h-8 w-20 rounded-[8px]" />
        <Bone className="h-8 w-28 rounded-[8px]" />
      </div>
    </Skeleton>
  );
}

/** A table's rows and header where only the table is missing: under filters that are already there, in a tab. */
export function TableSkeleton({ what, ...table }: { what: string } & React.ComponentProps<typeof TableBones>) {
  return (
    <Skeleton what={what}>
      <TableBones records {...table} />
    </Skeleton>
  );
}

/** The fields of a form in a drawer or a dialog. */
export function FieldsSkeleton({ what, fields, columns }: { what: string; fields: number; columns?: 1 | 2 | 3 }) {
  return (
    <Skeleton what={what}>
      <FieldBones count={fields} columns={columns} />
    </Skeleton>
  );
}

/** A panel's, tab's or dialog's content: a few rows. */
export function LinesSkeleton({ what, lines, className }: { what: string; lines?: number; className?: string }) {
  return (
    <Skeleton what={what} className={className}>
      <LineBones lines={lines} />
    </Skeleton>
  );
}
