import type { KpiCell } from "@/features/crm/crm-types";
import { KPI_KEY_ORDER } from "@/features/crm/crm-constants";

/**
 * Display rule for CRM metrics: no data → "—"; a real count of zero shows "0" (a dash read as missing data).
 */
export function formatKpiValue(value: number | string | null | undefined): string {
  if (value == null) return "—";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "—";
  return String(value).trim() || "—";
}

/** A 10-digit US phone number (or 11 with the leading 1) as (432) 813-1022; anything else as entered. Display only. */
export function formatPhone(raw?: string | null): string {
  const value = raw?.trim() ?? "";
  const digits = value.replace(/\D/g, "");
  const us = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (us.length !== 10 || /[^\d\s().+-]/.test(value)) return value;
  return `(${us.slice(0, 3)}) ${us.slice(3, 6)}-${us.slice(6)}`;
}

/** Fill KPI shell cells from API count map (ordered keys, then remaining). */
export function kpiCellsFromApi(
  shell: KpiCell[],
  kpiData: Record<string, number | string>,
): KpiCell[] {
  const keys = [
    ...KPI_KEY_ORDER.filter((k) => k in kpiData),
    ...Object.keys(kpiData).filter(
      (k) => !KPI_KEY_ORDER.includes(k as (typeof KPI_KEY_ORDER)[number]),
    ),
  ];
  return shell.map((cell, i) => {
    const key = keys[i];
    if (!key) return { ...cell, value: "—" };
    return { ...cell, value: formatKpiValue(kpiData[key]) };
  });
}

/** @deprecated use kpiCellsFromApi */
export function mergeCrmKpi<T extends { value: string }>(
  fallback: T[],
  kpiData: Record<string, number>,
): T[] {
  return kpiCellsFromApi(
    fallback as unknown as KpiCell[],
    kpiData,
  ) as unknown as T[];
}

export function toApiStatus(status: string) {
  return status.trim().replace(/-/g, "_").toUpperCase();
}

export function parseMoney(value: string): number | undefined {
  const n = Number(String(value).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : undefined;
}

export function toIsoDate(value: string): string | undefined {
  const v = value.trim();
  if (!v) return undefined;
  const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  if (mdy) {
    const [, m, d, y] = mdy;
    return `${y}-${m!.padStart(2, "0")}-${d!.padStart(2, "0")}`;
  }
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toISOString().slice(0, 10);
}

/** The customer form saves addresses as JSON ({ street, suite, city, state, zip }); older rows are plain text. */
export function formatAddress(raw?: string | null, separator = ", "): string {
  if (!raw?.trim()) return "—";
  try {
    const parsed = JSON.parse(raw) as { street?: string; suite?: string; city?: string; state?: string; zip?: string };
    if (parsed && typeof parsed === "object" && "street" in parsed) {
      const line1 = [parsed.street, parsed.suite].filter(Boolean).join(", ");
      const line2 = [parsed.city, parsed.state, parsed.zip].filter(Boolean).join(", ");
      return [line1, line2].filter(Boolean).join(separator) || "—";
    }
  } catch {
    /* plain text */
  }
  return raw.trim();
}
