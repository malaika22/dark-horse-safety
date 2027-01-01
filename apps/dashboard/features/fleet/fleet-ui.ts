import type { DashboardBadgeVariant } from "@dark-horse-safety/ui";

export function fleetBadgeTone(tone: string): DashboardBadgeVariant {
  if (tone === "danger") return "error";
  if (tone === "muted") return "neutral";
  if (tone === "info") return "billing";
  if (
    tone === "success" ||
    tone === "warning" ||
    tone === "error" ||
    tone === "neutral" ||
    tone === "review" ||
    tone === "billing"
  ) {
    return tone as DashboardBadgeVariant;
  }
  return "neutral";
}

/** Every row of a paged list, for an export: the API gives at most 100 at a time. */
export async function everyPage<T>(load: (page: string) => Promise<{ data: { items: T[]; total: number } }>) {
  const rows: T[] = [];
  for (let page = 1; ; page += 1) {
    const { items, total } = (await load(String(page))).data;
    rows.push(...items);
    if (!items.length || rows.length >= total) return rows;
  }
}

export function downloadCsv(filename: string, header: string[], rows: Array<Array<string | number | null | undefined>>) {
  const lines = [header, ...rows].map((row) =>
    row.map((value) => `"${String(value ?? "").replace(/"/g, '""')}"`).join(","),
  );
  const blob = new Blob([lines.join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

const MONTH_YEAR = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
/** "2026-09" as "September 2026". */
export const monthName = (month: string) => MONTH_YEAR.format(new Date(`${month}-01T00:00:00Z`));
