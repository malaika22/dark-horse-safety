export type HubReport = {
  id: string;
  name: string;
  category: string;
  cadence: string;
  lastRun: string;
  nextRun: string;
  goesTo: string;
  format: string;
  status: string;
  recipients: string[];
  paused?: boolean;
  /** YYYY-MM-DD the schedule goes out next; `nextRun` is its label. */
  nextRunOn?: string | null;
  /** Custom reports: what the builder saved. */
  base?: string;
  columns?: string[];
  filters?: string[];
};

export type ReportCell = { text: string; tone?: 'bad' | 'warn' | 'good' | 'muted' };
export type ReportRow = { cells: ReportCell[]; tone?: 'bad' | 'warn' | 'sub' };

export type ReportDocument = {
  id: string;
  title: string;
  kicker: string;
  period: string;
  generated: string;
  code: string;
  scopes: string[];
  kpis: Array<{ label: string; value: string; tone?: 'bad' | 'good' | 'warn' }>;
  aside?: string;
  notice?: string;
  columns: string[];
  rows: ReportRow[];
  footnote?: string;
  source: string;
  layout?: 'table' | 'osha300' | 'osha300a';
  chart?: { title: string; bars: Array<{ label: string; value: number; color?: string }> };
  side?: Array<{ label: string; value: string }>;
};

export const hubSeed = (): HubReport[] => [
  { id: 'RPT-01', name: 'PAYROLL-READY', category: 'PAYROLL', cadence: 'BI-WEEKLY', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'CSV', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-02', name: 'BILLING RECON', category: 'BILLING', cadence: 'WEEKLY', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'XLSX', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-03', name: 'COMPLIANCE', category: 'SAFETY', cadence: 'MONTHLY', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'PDF', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-04', name: 'OPS SUMMARY', category: 'OPERATIONS', cadence: 'DAILY', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'PDF', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-05', name: 'CUST ACTIVITY', category: 'CRM', cadence: 'MONTHLY', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'XLSX', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-06', name: 'EMPLOYEE HOURS', category: 'HR', cadence: 'BI-WEEKLY', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'CSV', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-07', name: 'FLEET READY', category: 'FLEET', cadence: 'WEEKLY', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'PDF', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-08', name: 'SAFETY METRICS', category: 'SAFETY', cadence: 'MONTHLY', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'PDF', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-09', name: 'SAFETY OBSERVATIONS', category: 'SAFETY', cadence: 'MONTHLY', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'PDF', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-10', name: 'SAFETY STATISTICS', category: 'SAFETY', cadence: 'MONTHLY', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'PDF', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-11', name: 'OSHA 300 LOG', category: 'SAFETY', cadence: 'ANNUAL', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'PDF', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-12', name: 'OSHA 300A SUMMARY', category: 'SAFETY', cadence: 'ANNUAL', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'PDF', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-13', name: 'AUDIT REPORT', category: 'SAFETY', cadence: 'ON DEMAND', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'PDF', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-14', name: 'CORRECTIVE ACTIONS', category: 'SAFETY', cadence: 'ON DEMAND', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'PDF', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-15', name: 'TICKET ADJUSTMENTS', category: 'BILLING', cadence: 'PER PAY CYCLE', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'XLSX', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-16', name: 'QUOTE VARIANCE', category: 'BILLING', cadence: 'MONTHLY', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'XLSX', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-17', name: 'PTO LIABILITY', category: 'PAYROLL', cadence: 'MONTHLY', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'XLSX', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-18', name: 'OVERTIME ANALYSIS', category: 'PAYROLL', cadence: 'MONTHLY', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'PDF', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-19', name: 'QUARTERLY BONUS', category: 'HR', cadence: 'QUARTERLY', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'PDF', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-20', name: 'CERTIFICATION EXPIRY', category: 'HR', cadence: 'MONTHLY', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'PDF', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-21', name: 'EXPENSES', category: 'FINANCE', cadence: 'MONTHLY', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'XLSX', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-22', name: 'EQUIPMENT LOSS', category: 'FLEET', cadence: 'MONTHLY', lastRun: 'NEVER', nextRun: '—', goesTo: '—', format: 'PDF', status: 'ACTIVE', recipients: [] },
];

export type HubRun = {
  id: string;
  date: string;
  time: string;
  report: string;
  reportId: string;
  period: string;
  triggeredBy: string;
  format: string;
  rows: string;
  status: string;
  delivery: string;
  /** Why a run failed. */
  message?: string;
};

/** What each report failure code means. */
export const FAILURE_CASES = [
  { code: 'RF-001', title: 'SOURCE DATA INCOMPLETE', note: 'PERIOD HAS RECORDS BUT SOME ARE MISSING OR UNAPPROVED' },
  { code: 'RF-002', title: 'PERIOD CONTAINS NO DATA', note: 'NO RECORDS MATCH · REPORT NOT SENT' },
  { code: 'RF-003', title: 'EXPORT TOO LARGE', note: 'ROW COUNT EXCEEDS THE LIMIT · ADD FILTERS' },
  { code: 'RF-004', title: 'RECIPIENT INVALID', note: 'EMAIL BOUNCED OR ADDRESS REMOVED' },
  { code: 'RF-005', title: 'PERMISSION CHANGED', note: 'RECIPIENT LOST ACCESS SINCE SCHEDULING' },
];
