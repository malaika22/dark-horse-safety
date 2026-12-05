import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import type { ReportDocument } from './reports-hub.data';

type HandoffReports = {
  generatedFrom?: string;
  reports?: Record<string, ReportDocument>;
};

let cached: HandoffReports | null | undefined;

function load(): HandoffReports | null {
  if (cached !== undefined) return cached;
  const found = [
    join(process.cwd(), 'src', 'safety', 'records', 'reports-handoff.seed.json'),
    join(__dirname, 'reports-handoff.seed.json'),
  ].find((file) => existsSync(file));
  cached = found ? (JSON.parse(readFileSync(found, 'utf8')) as HandoffReports) : null;
  return cached;
}

export function handoffReportDocument(id: string, scope?: string): ReportDocument | null {
  const reports = load()?.reports;
  if (!reports) return null;
  if (id === 'RPT-13' && scope === 'customer') return reports['RPT-13-customer'] ?? null;
  if (id === 'RPT-11' && scope === 'empty') return reports['RPT-11'] ?? null;
  return reports[id] ?? null;
}
