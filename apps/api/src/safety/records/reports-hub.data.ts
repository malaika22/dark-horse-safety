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

const c = (text: string, tone?: ReportCell['tone']): ReportCell => ({ text, tone });
const row = (cells: ReportCell[], tone?: ReportRow['tone']): ReportRow => ({ cells, tone });

export const hubSeed = (): HubReport[] => [
  { id: 'RPT-01', name: 'PAYROLL-READY', category: 'PAYROLL', cadence: 'BI-WEEKLY', lastRun: 'JUN 1', nextRun: 'JUN 16', goesTo: 'ADP', format: 'CSV', status: 'ACTIVE', recipients: ['M. ELLIS · BILLING', 'ADP · PAYROLL IMPORT'] },
  { id: 'RPT-02', name: 'BILLING RECON', category: 'BILLING', cadence: 'WEEKLY', lastRun: 'JUN 8', nextRun: 'JUN 15', goesTo: 'FINANCE', format: 'XLSX', status: 'ACTIVE', recipients: ['M. ELLIS · BILLING'] },
  { id: 'RPT-03', name: 'COMPLIANCE', category: 'SAFETY', cadence: 'MONTHLY', lastRun: 'JUN 1', nextRun: 'JUN 15', goesTo: 'ISN · VERIFORCE', format: 'PDF', status: 'DUE THIS CYCLE', recipients: ['ISN · VERIFORCE'] },
  { id: 'RPT-04', name: 'OPS SUMMARY', category: 'OPERATIONS', cadence: 'DAILY', lastRun: 'JUN 13', nextRun: 'JUN 14', goesTo: '—', format: 'PDF', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-05', name: 'CUST ACTIVITY', category: 'CRM', cadence: 'MONTHLY', lastRun: 'JUN 1', nextRun: 'JUL 1', goesTo: '—', format: 'XLSX', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-06', name: 'EMPLOYEE HOURS', category: 'HR', cadence: 'BI-WEEKLY', lastRun: 'JUN 1', nextRun: 'JUN 15', goesTo: '—', format: 'CSV', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-07', name: 'FLEET READY', category: 'FLEET', cadence: 'WEEKLY', lastRun: 'JUN 8', nextRun: 'JUN 15', goesTo: '—', format: 'PDF', status: 'FAILED', recipients: [] },
  { id: 'RPT-08', name: 'SAFETY METRICS', category: 'SAFETY', cadence: 'MONTHLY', lastRun: 'JUN 1', nextRun: 'JUL 1', goesTo: '—', format: 'PDF', status: 'ACTIVE', recipients: [] },
  { id: 'RPT-09', name: 'SAFETY OBSERVATIONS', category: 'SAFETY', cadence: 'MONTHLY', lastRun: 'JUN 1', nextRun: 'JUL 1', goesTo: 'ISN · VERIFORCE', format: 'PDF', status: 'ACTIVE', recipients: ['ISN · VERIFORCE'] },
  { id: 'RPT-10', name: 'SAFETY STATISTICS', category: 'SAFETY', cadence: 'MONTHLY', lastRun: 'JUN 1', nextRun: 'JUL 1', goesTo: 'ISN · VERIFORCE', format: 'PDF', status: 'ACTIVE', recipients: ['ISN · VERIFORCE'] },
  { id: 'RPT-11', name: 'OSHA 300 LOG', category: 'SAFETY', cadence: 'ANNUAL', lastRun: 'JUN 13', nextRun: 'FEB 1, 2027', goesTo: 'POSTED ON SITE', format: 'PDF', status: 'STATUTORY', recipients: ['POSTED ON SITE'] },
  { id: 'RPT-12', name: 'OSHA 300A SUMMARY', category: 'SAFETY', cadence: 'ANNUAL', lastRun: 'JAN 30', nextRun: 'FEB 1, 2027', goesTo: 'POSTED ON SITE', format: 'PDF', status: 'STATUTORY', recipients: ['POSTED ON SITE'] },
  { id: 'RPT-13', name: 'AUDIT REPORT', category: 'SAFETY', cadence: 'ON DEMAND', lastRun: 'JUN 13', nextRun: '—', goesTo: 'CUSTOMER', format: 'PDF', status: 'ACTIVE', recipients: ['CUSTOMER'] },
  { id: 'RPT-14', name: 'CORRECTIVE ACTIONS', category: 'SAFETY', cadence: 'ON DEMAND', lastRun: 'JUN 13', nextRun: '—', goesTo: 'CUSTOMER', format: 'PDF', status: 'ACTIVE', recipients: ['CUSTOMER'] },
  { id: 'RPT-15', name: 'RATE ADJUSTMENTS', category: 'BILLING', cadence: 'PER PAY CYCLE', lastRun: 'JUN 13', nextRun: 'JUN 16', goesTo: 'R. CROWFORD', format: 'XLSX', status: 'ACTIVE', recipients: ['R. CROWFORD'] },
  { id: 'RPT-16', name: 'QUOTE VARIANCE', category: 'BILLING', cadence: 'MONTHLY', lastRun: 'JUN 1', nextRun: 'JUL 1', goesTo: 'R. CROWFORD', format: 'XLSX', status: 'ACTIVE', recipients: ['R. CROWFORD'] },
  { id: 'RPT-17', name: 'PTO LIABILITY', category: 'PAYROLL', cadence: 'MONTHLY', lastRun: 'JUN 1', nextRun: 'JUL 1', goesTo: 'M. ELLIS', format: 'XLSX', status: 'ACTIVE', recipients: ['M. ELLIS'] },
  { id: 'RPT-18', name: 'OVERTIME ANALYSIS', category: 'PAYROLL', cadence: 'MONTHLY', lastRun: 'JUN 1', nextRun: 'JUL 1', goesTo: 'R. CROWFORD', format: 'PDF', status: 'ACTIVE', recipients: ['R. CROWFORD'] },
  { id: 'RPT-19', name: 'QUARTERLY BONUS', category: 'HR', cadence: 'QUARTERLY', lastRun: 'APR 1', nextRun: 'JUL 1', goesTo: 'HR', format: 'PDF', status: 'DRAFT', recipients: ['HR'] },
  { id: 'RPT-20', name: 'CERTIFICATION EXPIRY', category: 'HR', cadence: 'MONTHLY', lastRun: 'JUN 1', nextRun: 'JUL 1', goesTo: 'HR', format: 'PDF', status: 'ACTIVE', recipients: ['HR · SUPERVISORS'] },
  { id: 'RPT-21', name: 'EXPENSES', category: 'FINANCE', cadence: 'MONTHLY', lastRun: '—', nextRun: 'JUN 1', goesTo: 'M. ELLIS', format: 'XLSX', status: 'NEEDS MODULE', recipients: ['M. ELLIS'] },
  { id: 'RPT-22', name: 'EQUIPMENT LOSS', category: 'FLEET', cadence: 'MONTHLY', lastRun: 'JUN 1', nextRun: 'JUN 1', goesTo: 'LEADERSHIP · HR', format: 'PDF', status: 'ACTIVE', recipients: ['LEADERSHIP · HR'] },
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
};

export const runSeed = (): HubRun[] => [
  { id: 'RUN-0613-HRS', date: 'JUN 13', time: '14:12', report: 'EMPLOYEE HOURS', reportId: 'RPT-06', period: 'JUN 1 – JUN 13', triggeredBy: 'MANUAL · R. CROWFORD', format: 'CSV', rows: '—', status: 'GENERATING', delivery: '—' },
  { id: 'RUN-0613-PR', date: 'JUN 13', time: '11:23', report: 'PAYROLL-READY', reportId: 'RPT-01', period: 'JUN 1 – JUN 14', triggeredBy: 'MANUAL · R. CROWFORD', format: 'CSV', rows: '112', status: 'READY', delivery: 'DOWNLOADED · R. CROWFORD' },
  { id: 'RUN-0613-OPS', date: 'JUN 13', time: '06:00', report: 'OPS SUMMARY', reportId: 'RPT-04', period: 'JUN 12', triggeredBy: 'AUTO-RUN', format: 'PDF', rows: '201', status: 'READY', delivery: 'NOT SENT · NO RECIPIENTS' },
  { id: 'RUN-0609-OPS', date: 'JUN 9', time: '06:00', report: 'OPS SUMMARY', reportId: 'RPT-04', period: 'JUN 8', triggeredBy: 'AUTO-RUN', format: 'PDF', rows: '—', status: 'FAILED', delivery: '—' },
  { id: 'RUN-0608-BILL', date: 'JUN 8', time: '06:00', report: 'BILLING RECON', reportId: 'RPT-02', period: 'JUN 1 – JUN 7', triggeredBy: 'AUTO-RUN', format: 'XLSX', rows: '128', status: 'READY', delivery: 'M. ELLIS' },
  { id: 'RUN-0608-FLT', date: 'JUN 8', time: '06:00', report: 'FLEET READY', reportId: 'RPT-07', period: 'JUN 1 – JUN 7', triggeredBy: 'AUTO-RUN', format: 'PDF', rows: '—', status: 'FAILED', delivery: '—' },
  { id: 'RUN-0601-OSHA', date: 'JUN 1', time: '06:00', report: 'OSHA 300 LOG', reportId: 'RPT-11', period: '2026 YTD', triggeredBy: 'AUTO-RUN', format: 'PDF', rows: '2', status: 'STATUTORY', delivery: 'POSTED ON SITE · KEPT 5 YEARS' },
  { id: 'RUN-0601-CMP', date: 'JUN 1', time: '06:00', report: 'COMPLIANCE', reportId: 'RPT-03', period: 'MAY', triggeredBy: 'AUTO-RUN', format: 'PDF', rows: '41', status: 'READY', delivery: 'ISN · VERIFORCE' },
  { id: 'RUN-0601-PR', date: 'JUN 1', time: '06:00', report: 'PAYROLL-READY', reportId: 'RPT-01', period: 'MAY 18 – MAY 31', triggeredBy: 'AUTO-RUN', format: 'CSV', rows: '342', status: 'READY', delivery: 'ADP · M. ELLIS' },
  { id: 'RUN-0601-BILL', date: 'JUN 1', time: '06:00', report: 'BILLING RECON', reportId: 'RPT-02', period: 'MAY 25 – MAY 31', triggeredBy: 'AUTO-RUN', format: 'XLSX', rows: '—', status: 'FAILED', delivery: 'RE-RAN 09:05 · DELIVERED' },
  { id: 'RUN-0501-CMP', date: 'MAY 1', time: '06:30', report: 'COMPLIANCE', reportId: 'RPT-03', period: 'APR', triggeredBy: 'AUTO-RUN', format: 'PDF', rows: '38', status: 'EXPIRED', delivery: 'ISN · OUTPUT PURGED' },
];

function documents(): Record<string, ReportDocument> {
  return {
    'RPT-01': {
      id: 'RPT-01', title: 'PAYROLL-READY REPORT', kicker: 'PAY PERIOD JUN 1 – JUN 14, 2026 · CYCLE 02',
      period: 'PREVIEW GENERATED JUN 13, 2026 · 2:13 PM CT', generated: '', code: 'PR-2026-12',
      scopes: ['ALL EMPLOYEES · 11', 'JUN 1 – JUN 14', 'APPROVED ENTRIES ONLY'],
      kpis: [
        { label: 'EMPLOYEES', value: '11' }, { label: 'TOTAL HOURS', value: '763.5' },
        { label: 'REGULAR', value: '748.0' }, { label: 'OVERTIME', value: '7.5' }, { label: 'VACATION', value: '8.0' },
      ],
      notice: 'PREVIEW · 2 EXCEPTIONS · FINAL AFTER CYCLE 02 LOCKS JUN 15. D. REED · 4 TIME ENTRIES STILL QUEUED ON HIS OFFLINE DEVICE · T. WHITLOCK · NO HOURS TODAY, BLOCKED AT THE GATE (JSA-6611)',
      columns: ['EMPLOYEE', 'CODE', 'RT', 'OT', 'HOL', 'SICK', 'VAC', 'TOTAL', 'NOTE'],
      rows: [
        row([c('J. MARTINEZ'), c('DH-131'), c('76.0'), c('4.0'), c('—'), c('—'), c('—'), c('80.0'), c('')]),
        row([c('T. WHITLOCK'), c('DH-140'), c('72.0'), c('—'), c('—'), c('—'), c('8.0'), c('80.0'), c('BLOCKED AT GATE TODAY', 'warn')], 'warn'),
        row([c('R. SALINAS'), c('DH-150'), c('64.0'), c('1.5'), c('—'), c('—'), c('—'), c('65.5'), c("2 DAYS AWAY · INC-4403 · WORKERS' COMP", 'warn')], 'warn'),
        row([c('A. COOK'), c('DH-151'), c('72.0'), c('—'), c('—'), c('—'), c('—'), c('72.0'), c('')]),
        row([c('S. NGUYEN'), c('DH-152'), c('80.0'), c('—'), c('—'), c('—'), c('—'), c('80.0'), c('')]),
        row([c('L. ORTEGA'), c('DH-153'), c('80.0'), c('2.0'), c('—'), c('—'), c('—'), c('82.0'), c('')]),
        row([c('E. WATSON'), c('DH-154'), c('40.0'), c('—'), c('—'), c('—'), c('—'), c('40.0'), c('DAYS AWAY FROM JUN 6 · INC-4407', 'warn')], 'warn'),
        row([c('D. REED'), c('DH-155'), c('40.0'), c('—'), c('—'), c('—'), c('—'), c('40.0'), c('PARTIAL · 4 ENTRIES QUEUED ON DEVICE', 'warn')], 'warn'),
        row([c('K. OSEI'), c('DH-156'), c('80.0'), c('—'), c('—'), c('—'), c('—'), c('80.0'), c('')]),
        row([c('P. GRANT'), c('DH-157'), c('64.0'), c('—'), c('—'), c('—'), c('—'), c('64.0'), c('')]),
        row([c('C. HOLLIS'), c('DH-158'), c('80.0'), c('—'), c('—'), c('—'), c('—'), c('80.0'), c('')]),
      ],
      footnote: 'TOTALS 748.0 RT · 7.5 OT · 8.0 VAC · 763.5. APPROVAL PENDING · R. CROWFORD · AFTER CYCLE 02 LOCKS JUN 15',
      source: 'DATA SOURCED FROM TIME ENTRIES · PAYROLL REVIEW · AS OF JUN 13, 2026 · 2:13 PM CT',
    },
    'RPT-13': {
      id: 'RPT-13', title: 'AUDIT REPORT', kicker: 'FINDINGS FROM INTERNAL, CUSTOMER AND REGULATORY AUDITS WITH CLOSURE STATUS',
      period: 'PERIOD: APR 1 – JUN 13, 2026 · Q2 TO DATE', generated: 'GENERATED: JUN 13, 2026 · 2:13 PM CT', code: 'RPT-13-2026-Q2',
      scopes: ['ALL AUDITS · 4', 'Q2 2026', 'INTERNAL · WITH OWNERS'],
      kpis: [{ label: 'FINDINGS', value: '10' }, { label: 'CLOSED', value: '7', tone: 'good' }, { label: 'OPEN', value: '3', tone: 'bad' }, { label: 'CLOSURE RATE', value: '70%' }],
      aside: '1 OVERDUE · OSHA-F01 · DUE JUN 3',
      columns: ['FINDING #', 'DATE FOUND', 'CATEGORY', 'DESCRIPTION', 'SEVERITY', 'ASSIGNED TO', 'DUE DATE', 'STATUS', 'VERIFIED BY'],
      rows: [
        row([c('OSHA-F01'), c('APR 3'), c('HAZARD COMM'), c('SECONDARY CONTAINERS MISSING GHS LABELS AT MIDLAND YARD'), c('HIGH', 'bad'), c('S. NGUYEN'), c('JUN 3'), c('OVERDUE', 'bad'), c('—')], 'bad'),
        row([c('Q2-F01'), c('JUN 1'), c('PROCEDURE'), c('LOTO PROCEDURE OUT OF DATE FOR THE FRAC PUMP SKID'), c('HIGH', 'bad'), c('S. NGUYEN'), c('JUN 17'), c('OPEN', 'warn'), c('—')]),
        row([c('Q2-F02'), c('JUN 1'), c('EMERGENCY'), c('EYEWASH INSPECTION TAGS NOT INITIALLED AT MIDLAND YARD'), c('LOW'), c('C. HOLLIS'), c('JUN 30'), c('OPEN', 'warn'), c('—')]),
        row([c('Q2-F03'), c('JUN 1'), c('FIRE SAFETY'), c('MONTHLY EXTINGUISHER CHECK MISSED ON TRUCK 05'), c('MEDIUM'), c('C. HOLLIS'), c('JUN 6'), c('CLOSED', 'good'), c('S. NGUYEN')]),
        row([c('Q2-F04'), c('JUN 1'), c('H2S'), c('H2S MONITOR BUMP-TEST LOG INCOMPLETE'), c('MEDIUM'), c('S. NGUYEN'), c('JUN 10'), c('CLOSED', 'good'), c('D. REED')]),
        row([c('PB-F01'), c('MAY 15'), c('PPE'), c('FR CLOTHING NOT WORN BY A VISITOR AT WOLFCAMP 12-4H'), c('MEDIUM'), c('J. MARTINEZ'), c('MAY 22'), c('CLOSED', 'good'), c('D. REED')]),
        row([c('DOT-F01'), c('APR 22'), c('FLEET'), c('DRIVER VEHICLE INSPECTION REPORTS MISSING TWO SIGNATURES'), c('LOW'), c('C. HOLLIS'), c('MAY 6'), c('CLOSED', 'good'), c('S. NGUYEN')]),
      ],
      footnote: 'SHOWING 7 OF 10 FINDINGS · OVERDUE PINNED AT THE TOP · THE CUSTOMER COPY HIDES WHO EACH FINDING IS ASSIGNED TO',
      source: 'DATA SOURCED FROM AUDIT FINDINGS · CORRECTIVE ACTIONS · AS OF JUN 13, 2026 · 2:13 PM CT · APPROVED BY D. REED · SAFETY',
    },
    'RPT-14': {
      id: 'RPT-14', title: 'CORRECTIVE ACTION STATUS', kicker: 'EVERY CORRECTIVE ACTION WITH SOURCE, OWNER, DATES AND VERIFICATION',
      period: 'PERIOD: Q2 2026 TO DATE · APR 1 – JUN 13', generated: 'GENERATED: JUN 13, 2026 · 2:13 PM CT', code: 'RPT-14-2026-Q2',
      scopes: ['ALL SOURCES', 'Q2 TO DATE', 'INCLUDES CLOSED'],
      kpis: [{ label: 'ACTIONS', value: '15' }, { label: 'CLOSED', value: '9', tone: 'good' }, { label: 'OPEN', value: '5', tone: 'warn' }, { label: 'OVERDUE', value: '1', tone: 'bad' }],
      columns: ['CA #', 'SOURCE', 'ISSUED', 'DESCRIPTION', 'ASSIGNED TO', 'DUE', 'COMPLETED', 'VERIFIED BY', 'STATUS'],
      rows: [
        row([c('CA-2035'), c('INSPECTION · INS-1176'), c('JUN 4'), c('REPLACE CALIBRATION CYLINDER CC-1120'), c('C. HOLLIS'), c('JUN 11'), c('—'), c('—'), c('OVERDUE', 'bad')], 'bad'),
        row([c('CA-2041'), c('INCIDENT · INC-4402'), c('JUN 11'), c('REPLACE SENSOR MODULE ON GM-8841'), c('C. HOLLIS'), c('JUN 14'), c('JUN 13'), c('AWAITING'), c('PENDING CLOSURE', 'warn')]),
        row([c('CA-2046'), c('BBS · BBS-5504'), c('JUN 9'), c('LIFTING COACHING · J. MARTINEZ'), c('D. REED'), c('JUN 16'), c('—'), c('—'), c('OPEN', 'warn')]),
        row([c('CA-2044'), c('AUDIT · Q2-F01'), c('JUN 2'), c('UPDATE LOCKOUT / TAGOUT PROCEDURE'), c('S. NGUYEN'), c('JUN 17'), c('—'), c('—'), c('OPEN', 'warn')]),
        row([c('CA-2036'), c('INCIDENT · INC-4403'), c('JUN 10'), c('ADD TAG LINES TO EVERY RIG-UP KIT'), c('D. REED'), c('JUN 13'), c('JUN 12'), c('S. NGUYEN'), c('CLOSED', 'good')]),
      ],
      footnote: 'SHOWING 5 OF 15 · OVERDUE PINNED AT THE TOP IN RED · A CA CLOSED BY ITS OWNER ISN’T COUNTED AS VERIFIED',
      source: 'DATA SOURCED FROM CORRECTIVE ACTIONS REGISTER · INCIDENTS · AUDITS · BBS · AS OF JUN 13, 2026 · 2:13 PM CT',
    },
    'RPT-04': {
      id: 'RPT-04', title: 'OPERATIONAL SUMMARY', kicker: 'JOBS, HOURS, EXCEPTIONS AND RESOLUTION TIME FOR THE DAY',
      period: 'PERIOD: JUN 12, 2026 · DAILY', generated: 'GENERATED: JUN 13, 2026 · 06:00 CT', code: 'RPT-04-2026-163',
      scopes: ['ALL CREWS', 'JUN 12', 'ALL CUSTOMERS'],
      kpis: [{ label: 'JOBS', value: '9' }, { label: 'TECHNICIANS WORKING', value: '9' }, { label: 'EXCEPTIONS', value: '2', tone: 'warn' }, { label: 'ON-TIME COMPLETION', value: '86%' }],
      aside: '2 TECHNICIANS OFF · R. SALINAS · E. WATSON · DAYS AWAY',
      columns: ['WO #', 'CUSTOMER', 'SITE', 'TECHNICIAN', 'CREW', 'STATUS', 'HOURS', 'EXCEPTIONS', 'RESOLUTION'],
      rows: [
        row([c('46005964'), c('DELAWARE'), c('DELAWARE 6-5H'), c('K. OSEI'), c('CREW B'), c('EXCEPTION', 'warn'), c('8.0'), c('1'), c('—')], 'warn'),
        row([c('46005958'), c('RIO GRANDE'), c('AVALON 5-1H'), c('T. WHITLOCK'), c('CREW B'), c('CANCELLED', 'bad'), c('—'), c('1'), c('—')], 'warn'),
        row([c('46006011'), c('PERMIAN BASIN'), c('WOLFCAMP 12-4H'), c('J. MARTINEZ'), c('CREW A'), c('COMPLETED', 'good'), c('8.0'), c('0'), c('7.5H')]),
        row([c('46005953'), c('RIO GRANDE'), c('AVALON 3-3H'), c('S. NGUYEN'), c('CREW C'), c('COMPLETED', 'good'), c('10.0'), c('0'), c('9.8H')]),
        row([c('46006013'), c('CACTUS WELL'), c('BONE SPRING 2-1H'), c('A. COOK'), c('CREW B'), c('OPEN', 'warn'), c('5.5'), c('0'), c('—')]),
      ],
      footnote: 'TOTALS · 9 JOBS · 64.5 HOURS · 2 EXCEPTIONS. 46005964 HAS NO SALES TICKET.',
      source: 'DATA SOURCED FROM WORK ORDERS · TIME ENTRIES · AS OF JUN 13, 2026 · 06:00 CT',
    },
    'RPT-11': {
      id: 'RPT-11', title: 'OSHA 300 LOG', kicker: "LOG OF WORK-RELATED INJURIES AND ILLNESSES · FEDERALLY MANDATED LAYOUT",
      period: 'PERIOD: JAN 1 – DEC 31, 2026 · MAINTAINED YEAR-ROUND · POSTED FEB 1 – APR 30, 2027',
      generated: 'GENERATED: JUN 13, 2026 · 2:13 PM CT', code: 'RPT-11-2026-06',
      scopes: ['RECORDABLE CASES ONLY', 'ESTABLISHMENT · DARK HORSE DISPLAY, MIDLAND TX', 'YEAR 2026'],
      kpis: [{ label: 'RECORDABLE CASES', value: '4' }, { label: 'DAYS-AWAY CASES', value: '2' }, { label: 'DAYS AWAY', value: '7' }, { label: 'RESTRICTED DAYS', value: '3' }],
      aside: 'STATUTORY · OSHA FORM 300 · KEPT 5 YEARS',
      columns: [], rows: [], layout: 'osha300',
      source: 'DATA SOURCED FROM INCIDENT INVESTIGATION · OSHA LOG · AS OF JUN 13, 2026 · 2:13 PM CT · CERTIFIED BY R. CROWFORD',
    },
    'RPT-12': {
      id: 'RPT-12', title: 'OSHA 300A SUMMARY', kicker: 'SUMMARY OF WORK-RELATED INJURIES AND ILLNESSES · FEDERALLY MANDATED LAYOUT',
      period: 'PERIOD: CALENDAR YEAR 2025 · POSTED FEB 1 – APR 30, 2026',
      generated: 'GENERATED: JAN 30, 2026 · 2:13 PM CT', code: 'RPT-12-2025',
      scopes: ['ESTABLISHMENT · DARK HORSE DISPLAY', 'YEAR 2025', 'FROM OSHA 300 LOG 2025 · PAYROLL HOURS'],
      kpis: [{ label: 'RECORDABLE CASES', value: '3' }, { label: 'DAYS-AWAY CASES', value: '1' }, { label: 'HOURS WORKED', value: '19,240' }, { label: 'AVG EMPLOYEES', value: '14' }],
      aside: 'STATUTORY · KEPT 5 YEARS · EXEMPT FROM PURGE',
      columns: [], rows: [], layout: 'osha300a',
      source: 'DATA SOURCED FROM OSHA 300 LOG · PAYROLL REVIEW · COMPANY PROFILE · AS OF JAN 30, 2026 · CERTIFIED BY R. CROWFORD',
    },
    'RPT-02': docTable('RPT-02', 'BILLING RECONCILIATION', 'HOURS WORKED VS HOURS BILLED PER WORK ORDER, WITH VARIANCE AND NETSUITE STATUS', 'PERIOD: JUN 1 – JUN 7, 2026 · WEEK 1 OF CYCLE 02', 'RPT-02-2026-23', ['ALL CUSTOMERS', 'JUN 1 – JUN 7', 'RATE CARD · STANDARD'], [{ label: 'WORK ORDERS', value: '21' }, { label: 'BILLED', value: '$69,375' }, { label: 'NET VARIANCE', value: '−$1,203', tone: 'bad' }, { label: 'EXCEPTIONS', value: '2', tone: 'warn' }], ['WO #', 'CUSTOMER', 'SITE', 'HRS WORKED', 'HRS BILLED', 'RATE', 'BILLED AMT', 'VARIANCE', 'STATUS'], [
      ['46005951', 'LONESTAR', 'CLINE 4-6H', '6.5', '8.0', '$185', '$1,480', '+$277.50', 'EXCEPTION'],
      ['46005954', 'DELAWARE', 'DELAWARE 6-5H', '8.0', '—', '$185', '—', '−$1,480.00', 'UNBILLED'],
      ['46006011', 'PERMIAN BASIN', 'WOLFCAMP 12-4H', '8.0', '8.0', '$185', '$1,480', '—', 'MATCHED'],
    ], 'EXCEPTIONS · 2 · PINNED ABOVE THE TABLE. SHOWING 3 OF 21 WORK ORDERS.'),
    'RPT-05': docTable('RPT-05', 'CUSTOMER ACTIVITY', 'JOBS, HOURS AND BILLING BY CUSTOMER, WITH LAST ACTIVITY', 'PERIOD: MAY 1 – MAY 31, 2026', 'RPT-05-2026-05', ['ALL CUSTOMERS · 21', 'MAY 2026', 'RATE CARD · STANDARD $185/H'], [{ label: 'CUSTOMERS', value: '21' }, { label: 'JOBS', value: '142' }, { label: 'BILLED', value: '$283,975' }, { label: 'INACTIVE THIS MONTH', value: '4' }], ['CUSTOMER', 'CONTACT', 'JOBS', 'HOURS', 'BILLED AMT', 'LAST ACTIVITY', 'STATUS'], [
      ['PERMIAN BASIN', 'J. WHITFIELD', '26', '228', '$42,180', 'MAY 30', 'ACTIVE'],
      ['LONESTAR', 'B. HALE', '21', '172', '$31,820', 'MAY 29', 'ACTIVE'],
      ['PECOS VALLEY', 'R. DIAZ', '2', '16', '$2,960', 'MAY 26', 'NEW'],
      ['BIG SPRING MIDSTREAM', '—', '0', '—', '—', 'APR 22', 'INACTIVE'],
    ], 'SHOWING 4 OF 21 CUSTOMERS · BILLED = BILLABLE HOURS × $185 STANDARD RATE'),
    'RPT-06': docTable('RPT-06', 'EMPLOYEE HOURS', 'REGULAR, OVERTIME, PTO AND SICK HOURS BY EMPLOYEE AND CREW', 'PERIOD: JUN 1 – JUN 14, 2026 · CYCLE 02', 'RPT-06-2026-12', ['ALL EMPLOYEES · 11', 'CYCLE 02', 'GROUPED BY CREW'], [{ label: 'EMPLOYEES', value: '11' }, { label: 'TOTAL HOURS', value: '763.5' }, { label: 'OT HOURS', value: '7.5' }, { label: 'PTO HOURS', value: '8.0' }], ['EMPLOYEE', 'CREW', 'LOCATION', 'REGULAR', 'OVERTIME', 'PTO', 'SICK', 'TOTAL', 'APPROVED BY'], [
      ['J. MARTINEZ', 'CREW A', 'MIDLAND', '76.0', '4.0', '—', '—', '80.0', 'S. NGUYEN'],
      ['R. SALINAS', 'CREW A', 'MIDLAND', '64.0', '1.5', '—', '—', '65.5', 'S. NGUYEN'],
      ['CREW A SUBTOTAL', '', '', '220.0', '7.5', '—', '—', '227.5', ''],
      ['T. WHITLOCK', 'CREW B', 'ODESSA', '72.0', '—', '8.0', '—', '80.0', 'S. NGUYEN'],
      ['GRAND TOTAL', '', '', '748.0', '7.5', '8.0', '—', '763.5', ''],
    ], 'D. REED IS PARTIAL · 4 TIME ENTRIES ARE STILL QUEUED ON HIS OFFLINE DEVICE'),
    'RPT-07': docTable('RPT-07', 'FLEET READINESS', 'STATUS, INSPECTIONS AND SERVICE FOR EVERY TRUCK', 'PERIOD: WEEK OF JUN 8, 2026', 'RPT-07-2026-24', ['ALL TRUCKS · 11', 'WEEK OF JUN 8', 'INCLUDES DOT ANNUAL INSPECTIONS'], [{ label: 'TRUCKS', value: '11' }, { label: 'OPERATIONAL', value: '9', tone: 'good' }, { label: 'IN MAINTENANCE', value: '1', tone: 'warn' }, { label: 'INSPECTION MISSING', value: '1', tone: 'bad' }], ['TRUCK', 'ASSIGNED TO', 'LOCATION', 'LAST INSPECTION', 'STATUS', 'MILEAGE', 'NEXT SERVICE', 'FLAGS'], [
      ['TRUCK 05', 'K. OSEI', 'ODESSA YARD', 'JUN 2025', 'OPERATIONAL', '67,800', 'SEP 3', 'DOT ANNUAL INSPECTION MISSING'],
      ['TRUCK 09', 'P. GRANT', 'MIDLAND SHOP', 'JUN 12', 'MAINTENANCE', '103,200', 'OVERDUE', 'SERVICE OVERDUE'],
      ['TRUCK 07', 'D. REED', 'WOLFCAMP 12-4H', 'JUN 10', 'OPERATIONAL', '91,450', 'JUL 15', 'TABLET OFFLINE > 6H'],
      ['TRUCK 02', 'J. MARTINEZ', 'MIDLAND', 'JUN 13', 'OPERATIONAL', '84,220', 'AUG 1', '—'],
    ], 'SHOWING 4 OF 11 TRUCKS · FLAGGED ROWS PINNED AT THE TOP'),
    'RPT-08': docTable('RPT-08', 'SAFETY METRICS', 'BBS PARTICIPATION, INCIDENTS AND TRAINING STATUS BY TECHNICIAN', 'PERIOD: MAY 1 – MAY 31, 2026', 'RPT-08-2026-05', ['ALL TECHNICIANS · 11', 'MAY 2026', 'INCIDENTS + BBS + TRAINING'], [{ label: 'BBS OBSERVATIONS', value: '41' }, { label: 'INCIDENTS', value: '2' }, { label: 'RECORDABLES', value: '0', tone: 'good' }, { label: 'BBS PARTICIPATION', value: '93%' }], ['TECHNICIAN', 'BBS COMPLETED', 'INCIDENTS', 'NEAR MISSES', 'TRAINING CURRENT', 'COMPLIANCE %'], [
      ['J. MARTINEZ', '4', '0', '0', 'YES', '100%'],
      ['E. WATSON', '3', '0', '0', 'NO', '75%'],
      ['D. REED', '4', '1', '0', 'YES', '100%'],
      ['P. GRANT', '4', '1', '0', 'YES', '100%'],
    ], 'COMPLIANCE % = BBS CARDS SUBMITTED ÷ 4 EXPECTED. TOTALS 41 · 2 · 1 · 10/11 · 93%'),
    'RPT-09': docTable('RPT-09', 'SAFETY OBSERVATION SUMMARY', 'MONTHLY BBS OBSERVATIONS FOR UPLOAD TO ISN AND VERIFORCE', 'PERIOD: MAY 1 – MAY 31, 2026', 'RPT-09-2026-05', ['ALL EMPLOYEES · 11', 'MAY 2026', 'FORMAT · ISN / VERIFORCE UPLOAD'], [{ label: 'OBSERVATIONS', value: '41' }, { label: 'EMPLOYEES COVERED', value: '11/11' }, { label: 'AT-RISK BEHAVIORS', value: '5', tone: 'warn' }, { label: 'PARTICIPATION', value: '93%' }], ['DATE', 'OBSERVER', 'EMPLOYEE OBSERVED', 'CATEGORY', 'BEHAVIOR', 'RESULT', 'ACTION TAKEN'], [
      ['MAY 29', 'L. ORTEGA', 'T. WHITLOCK', 'PPE', 'SAFETY GLASSES NOT WORN ON THE PUMP SKID', 'AT-RISK', 'COACHED ON SITE'],
      ['MAY 28', 'D. REED', 'J. MARTINEZ', 'LINE OF FIRE', 'CLEAR OF SUSPENDED LOAD DURING THE LIFT', 'SAFE', '—'],
      ['MAY 26', 'C. HOLLIS', 'K. OSEI', 'HOUSEKEEPING', 'TOOLS LEFT UNSECURED ON THE CATWALK', 'AT-RISK', 'CORRECTED ON SITE'],
      ['MAY 20', 'S. NGUYEN', 'R. SALINAS', 'PPE', 'HARD HAT AND FR CLOTHING WORN CORRECTLY', 'SAFE', '—'],
    ], 'SHOWING 4 OF 41 OBSERVATIONS · SAFE 36 · AT-RISK 5 · SUBMITTED JUN 1 TO ISN'),
    'RPT-10': docTable('RPT-10', 'SAFETY STATISTICS', 'TRIR, DART, HOURS WORKED AND TRAINING FOR ISN AND VERIFORCE PREQUALIFICATION', 'PERIOD: JAN 1 – MAY 31, 2026 · YEAR TO DATE', 'RPT-10-2026-05', ['ALL EMPLOYEES', 'YTD THROUGH MAY', 'OSHA 300 LOG · PAYROLL HOURS'], [{ label: 'HOURS WORKED YTD', value: '8,122' }, { label: 'TRIR YTD', value: '49.2' }, { label: 'DART YTD', value: '0.0', tone: 'good' }, { label: 'TRAINING CURRENT', value: '10/11' }], ['METRIC', 'MAY', 'APR', 'MAR', 'FEB', 'JAN', 'YTD'], [
      ['HOURS WORKED', '1,688', '1,662', '1,648', '1,520', '1,604', '8,122'],
      ['RECORDABLE CASES', '0', '0', '1', '0', '1', '2'],
      ['TRIR', '0.0', '0.0', '121.4', '0.0', '124.7', '49.2'],
      ['DART RATE', '0.0', '0.0', '0.0', '0.0', '0.0', '0.0'],
    ], 'TRIR = (RECORDABLES × 200,000) ÷ HOURS WORKED = (2 × 200,000) ÷ 8,122 = 49.2'),
    'RPT-15': docTable('RPT-15', 'RATE ADJUSTMENTS', 'EVERY CHANGE FROM THE STANDARD RATE ON A SALES TICKET', 'PERIOD: JUN 1 – JUN 14, 2026 · CYCLE 02 TO DATE', 'RPT-15-2026-12', ['ALL CUSTOMERS', 'CYCLE 02', 'STANDARD RATE $185/H'], [{ label: 'ADJUSTMENTS', value: '6' }, { label: 'NET CHANGE', value: '+$1,840', tone: 'good' }, { label: 'APPROVED', value: '3' }, { label: 'PENDING REVIEW', value: '3', tone: 'warn' }], ['SALES TICKET #', 'CUSTOMER', 'ORIGINAL', 'ADJUSTED', 'DELTA', 'HOURS', 'NET', 'ADJUSTED BY', 'REASON', 'STATUS'], [
      ['ST-46006014', 'RIO GRANDE', '$185/H', '$205/H', '+$20', '8', '+$160', 'M. ELLIS', 'NO REASON GIVEN', 'PENDING REVIEW'],
      ['ST-46006011', 'PERMIAN BASIN', '$185/H', '$210/H', '+$25', '32', '+$800', 'M. ELLIS', 'H2S STANDBY SURCHARGE', 'APPROVED'],
      ['ST-46005951', 'LONESTAR', '$185/H', '$165/H', '−$20', '16', '−$320', 'R. CROWFORD', 'CUSTOMER DISPUTE', 'PENDING REVIEW'],
    ], 'AN ADJUSTMENT WITH NO DOCUMENTED REASON IS SET TO PENDING REVIEW'),
    'RPT-16': docTable('RPT-16', 'QUOTE VARIANCE', 'QUOTED VS INVOICED AMOUNT PER QUOTE, WITH THE REASON FOR ANY DIFFERENCE', 'PERIOD: MAY 1 – MAY 31, 2026', 'RPT-16-2026-05', ['ALL CUSTOMERS', 'MAY 2026', 'FLAG AT ±10%'], [{ label: 'QUOTES', value: '22' }, { label: 'QUOTED', value: '$211,400' }, { label: 'INVOICED', value: '$205,880' }, { label: 'VARIANCE', value: '−$5,520' }], ['QUOTE #', 'CUSTOMER', 'QUOTED', 'INVOICED', 'VARIANCE', 'VARIANCE %', 'REASON', 'STATUS'], [
      ['Q-2026-041', 'LONESTAR', '$14,800', '$13,200', '−$1,600', '−10.8%', 'SCOPE REDUCED · ONE WELL DROPPED', 'UNDER QUOTE'],
      ['Q-2026-038', 'DELAWARE', '$9,600', '$10,880', '+$1,280', '+13.3%', 'EXTRA DAY · H2S STANDBY', 'OVER QUOTE'],
      ['Q-2026-036', 'RIO GRANDE', '$12,400', '$12,400', '—', '—', '—', 'MATCHED'],
    ], 'SHOWING 3 OF 22 QUOTES · ROWS OVER ±10% ARE HIGHLIGHTED'),
    'RPT-17': docTable('RPT-17', 'PTO LIABILITY', 'ACCRUED, USED AND REMAINING PTO WITH THE DOLLAR VALUE OWED', 'PERIOD: AS OF MAY 31, 2026', 'RPT-17-2026-05', ['ALL EMPLOYEES · 11', 'BALANCES AT MAY 31', 'BASE HOURLY RATES'], [{ label: 'EMPLOYEES', value: '11' }, { label: 'BALANCE', value: '360 H' }, { label: 'LIABILITY', value: '$11,184' }, { label: 'OVER 40 H', value: '3', tone: 'warn' }], ['EMPLOYEE', 'ROLE', 'ACCRUED', 'USED', 'BALANCE', 'HOURLY RATE', 'LIABILITY'], [
      ['S. NGUYEN', 'SUPERVISOR', '64 H', '16 H', '48 H', '$36', '$1,728'],
      ['J. MARTINEZ', 'TECHNICIAN · LEAD', '56 H', '8 H', '48 H', '$32', '$1,536'],
      ['T. WHITLOCK', 'TECHNICIAN', '48 H', '8 H', '40 H', '$30', '$1,200'],
      ['D. REED', 'TECHNICIAN', '32 H', '32 H', '0 H', '$30', '$0'],
    ], 'BALANCES OVER 40 H ARE HIGHLIGHTED · TOTAL LIABILITY $11,184'),
    'RPT-18': docTable('RPT-18', 'OVERTIME ANALYSIS', 'OVERTIME HOURS AND COST BY EMPLOYEE, WITH THE CUSTOMER BILLED', 'PERIOD: JUN 1 – JUN 14, 2026 · CYCLE 02', 'RPT-18-2026-12', ['ALL EMPLOYEES · 11', 'CYCLE 02 + LAST 6 CYCLES', 'OT RATE = 1.5 × BASE'], [{ label: 'OT HOURS', value: '7.5' }, { label: 'OT COST', value: '$349.50' }, { label: 'EMPLOYEES WITH OT', value: '3' }, { label: 'HIGHEST', value: 'CREW A' }], ['EMPLOYEE', 'CREW', 'REGULAR', 'OVERTIME', 'OT RATE', 'OT COST', 'CUSTOMER BILLED'], [
      ['J. MARTINEZ', 'CREW A', '76.0', '4.0', '$48', '$192.00', 'PERMIAN BASIN · 46006011'],
      ['L. ORTEGA', 'CREW A', '80.0', '2.0', '$45', '$90.00', 'CACTUS WELL · 46005950'],
      ['R. SALINAS', 'CREW A', '64.0', '1.5', '$45', '$67.50', 'CACTUS WELL · 46005950'],
    ], 'J. MARTINEZ HAS HAD OT FOR 3 CONSECUTIVE CYCLES · TOTALS 7.5 H · $349.50'),
    'RPT-19': docTable('RPT-19', 'QUARTERLY BONUS', 'SAFETY, PRODUCTIVITY AND ATTENDANCE SCORES WITH THE BONUS EARNED', 'PERIOD: Q2 2026 · APR 1 – JUN 30 · PROJECTED TO JUN 13', 'RPT-19-2026-Q2', ['ALL EMPLOYEES · 11', 'Q2 2026', 'TIERS · 95+ $2,800 · 90+ $2,400 · 80+ $1,600'], [{ label: 'EMPLOYEES', value: '11' }, { label: 'TOTAL BONUSES', value: '$18,400' }, { label: 'QUALIFYING', value: '8', tone: 'good' }, { label: 'NO BONUS', value: '3', tone: 'warn' }], ['EMPLOYEE', 'SAFETY', 'PRODUCTIVITY', 'ATTENDANCE', 'TOTAL', 'BONUS', 'STATUS'], [
      ['S. NGUYEN', '96', '90', '100', '95', '$2,800', 'QUALIFYING'],
      ['A. COOK', '98', '92', '100', '97', '$2,800', 'QUALIFYING'],
      ['K. OSEI', '76', '82', '80', '79', '$0', 'NO BONUS · BELOW 80'],
      ['T. WHITLOCK', '74', '80', '80', '78', '$0', 'NO BONUS · BELOW 80'],
      ['D. REED', '70', '65', '80', '72', '$0', 'NO BONUS · BELOW 80'],
    ], 'SAFETY SCORE USES LEADING INDICATORS ONLY · INJURIES NEVER LOWER A BONUS'),
    'RPT-20': docTable('RPT-20', 'CERTIFICATION EXPIRY', 'EVERY TECHNICIAN CERTIFICATION WITH DAYS REMAINING', 'PERIOD: AS OF JUN 1, 2026 · NEXT 90 DAYS', 'RPT-20-2026-06', ['ALL TECHNICIANS · 11', 'EXPIRING WITHIN 90 DAYS', 'INCLUDES EXPIRED'], [{ label: 'EXPIRED', value: '1', tone: 'bad' }, { label: 'WITHIN 30 DAYS', value: '3', tone: 'warn' }, { label: 'WITHIN 60 DAYS', value: '5' }, { label: 'WITHIN 90 DAYS', value: '2' }], ['TECHNICIAN', 'CREW', 'CERTIFICATION', 'ISSUED', 'EXPIRY', 'DAYS LEFT', 'STATUS'], [
      ['E. WATSON', 'CREW C', 'H2S ALIVE', 'MAY 28, 2025', 'MAY 28, 2026', '−4', 'EXPIRED'],
      ['T. WHITLOCK', 'CREW B', 'FIRST AID / CPR', 'JUN 20, 2024', 'JUN 20, 2026', '19', 'EXPIRING SOON'],
      ['K. OSEI', 'CREW B', 'H2S ALIVE', 'JUN 24, 2025', 'JUN 24, 2026', '23', 'EXPIRING SOON'],
      ['A. COOK', 'CREW B', 'FIRST AID / CPR', 'JUL 8, 2024', 'JUL 8, 2026', '37', 'CURRENT'],
    ], 'EXPIRED PINNED AT THE TOP · E. WATSON’S CARD ALSO SHOWS ON RPT-08'),
    'RPT-21': docTable('RPT-21', 'EXPENSES', 'FIELD EXPENSES BY EMPLOYEE, CATEGORY AND WORK ORDER, WITH RECEIPTS', 'PERIOD: MAY 1 – MAY 31, 2026', 'RPT-21-2026-05', ['ALL EMPLOYEES · 11', 'MAY 2026', 'ALL CATEGORIES · 6'], [{ label: 'EMPLOYEES', value: '11' }, { label: 'TOTAL EXPENSES', value: '$8,420' }, { label: 'PENDING APPROVAL', value: '$3,100', tone: 'warn' }, { label: 'CATEGORIES', value: '6' }], ['EMPLOYEE', 'DATE', 'CATEGORY', 'CUSTOMER · WO', 'DESCRIPTION', 'AMOUNT', 'RECEIPT', 'STATUS'], [
      ['T. WHITLOCK', 'MAY 27', 'ACCOMMODATION', 'RIO GRANDE · 46005941', 'PECOS OVERNIGHT · 2 NIGHTS', '$378.00', 'MISSING', 'PENDING'],
      ['K. OSEI', 'MAY 22', 'MEALS', 'LONESTAR · 46005936', 'CREW LUNCH · 4 TECHNICIANS', '$96.40', 'MISSING', 'PENDING'],
      ['J. MARTINEZ', 'MAY 20', 'FUEL', 'PERMIAN BASIN · 46005944', 'DIESEL FILL · TRUCK 02', '$84.20', '1', 'APPROVED'],
    ], 'SHOWING 3 OF 101 EXPENSES · AN EXPENSE WITH NO RECEIPT IS SET TO PENDING AUTOMATICALLY'),
    'RPT-22': docTable('RPT-22', 'EQUIPMENT LOSS', "EQUIPMENT THAT CAN'T BE ACCOUNTED FOR, BY TRUCK AND TECHNICIAN", 'PERIOD: MAY 1 – MAY 31, 2026', 'RPT-22-2026-05', ['ALL TRUCKS · 11', 'MAY 2026', 'REVIEW AT 3+ ITEMS PER TECHNICIAN'], [{ label: 'UNACCOUNTED ITEMS', value: '3', tone: 'bad' }, { label: 'ESTIMATED VALUE', value: '$1,240' }, { label: 'TRUCKS FLAGGED', value: '2' }, { label: 'MOST ITEMS', value: 'D. REED' }], ['ITEM', 'ITEM ID', 'LAST SEEN', 'TRUCK', 'TECHNICIAN', 'VALUE', 'REPORTED', 'STATUS'], [
      ['TORQUE WRENCH SET', 'EQ-0442', 'MAY 26', 'TRUCK 07', 'D. REED', '$380', 'MAY 27', 'UNACCOUNTED'],
      ['PRESSURE GAUGE', 'EQ-0317', 'MAY 14', 'TRUCK 07', 'D. REED', '$220', 'MAY 15', 'UNACCOUNTED'],
      ['CABLE TESTER', 'EQ-0511', 'MAY 5', 'TRUCK 02', 'J. MARTINEZ', '$640', 'MAY 6', 'RECOVERED'],
      ['HANDHELD RADIO', 'EQ-0390', 'MAY 11', 'TRUCK 09', 'P. GRANT', '$185', 'MAY 12', 'WRITTEN OFF'],
    ], 'UNACCOUNTED TOTAL · 3 ITEMS · $1,240'),
    'RPT-03': docTable('RPT-03', 'COMPLIANCE DOCUMENTS', 'REQUIRED VS SUBMITTED DOCUMENTS BY TECHNICIAN AND WORK ORDER', 'PERIOD: MAY 1 – MAY 31, 2026', 'RPT-03-2026-05', ['ALL TECHNICIANS', 'MAY 2026', 'ISN · VERIFORCE'], [{ label: 'DOCUMENTS', value: '41' }, { label: 'SUBMITTED', value: '38', tone: 'good' }, { label: 'MISSING', value: '3', tone: 'bad' }], ['TECHNICIAN', 'DOCUMENT TYPE', 'WO #', 'REQUIRED', 'SUBMITTED', 'STATUS', 'DAYS VARIANCE'], [
      ['P. GRANT', 'HOT WORK PERMIT', '46005940', 'MAY 28', '—', 'MISSING', '—'],
      ['K. OSEI', 'CUSTOMER SIGN-OFF', '46005936', 'MAY 22', '—', 'MISSING', '—'],
      ['J. MARTINEZ', 'JSA', '46005944', 'MAY 29', 'MAY 29', 'SUBMITTED', '0'],
      ['T. WHITLOCK', 'CUSTOMER SIGN-OFF', '46005941', 'MAY 27', 'MAY 28', 'LATE', '+1'],
    ], 'MISSING ROWS ARE PINNED AT THE TOP · SHOWING 4 OF 41'),
  };
}

function docTable(
  id: string,
  title: string,
  kicker: string,
  period: string,
  code: string,
  scopes: string[],
  kpis: ReportDocument['kpis'],
  columns: string[],
  rows: string[][],
  footnote: string,
): ReportDocument {
  return {
    id, title, kicker, period, generated: 'GENERATED: JUN 13, 2026 · 06:00 CT', code, scopes, kpis, columns,
    rows: rows.map((cells) => row(cells.map((text, index) => c(text, toneFor(text, index === cells.length - 1))))),
    footnote, source: `DATA SOURCED FOR ${code} · AS OF JUN 13, 2026`,
  };
}

function toneFor(text: string, last: boolean): ReportCell['tone'] {
  const value = text.toUpperCase();
  if (['MISSING', 'UNBILLED', 'EXPIRED', 'UNACCOUNTED', 'OVERDUE', 'FAILED', 'NO BONUS · BELOW 80'].some((item) => value.includes(item))) return 'bad';
  if (['PENDING', 'EXCEPTION', 'LATE', 'EXPIRING', 'MAINTENANCE', 'INACTIVE'].some((item) => value.includes(item))) return 'warn';
  if (last && ['ACTIVE', 'APPROVED', 'SUBMITTED', 'CLOSED', 'MATCHED', 'CURRENT', 'OPERATIONAL', 'SAFE', 'QUALIFYING', 'RECOVERED'].includes(value)) return 'good';
  return undefined;
}

export function reportDocument(id: string, scope?: string): ReportDocument | null {
  const docs = documents();
  const doc = docs[id];
  if (!doc) {
    const hub = hubSeed().find((item) => item.id === id);
    if (!hub) return null;
    return {
      id, title: hub.name, kicker: `${hub.category} · ${hub.cadence}`,
      period: `LAST RUN ${hub.lastRun} · NEXT ${hub.nextRun}`, generated: 'GENERATED FROM THE REPORTS HUB',
      code: id, scopes: [hub.category, hub.cadence, hub.goesTo],
      kpis: [{ label: 'STATUS', value: hub.status }, { label: 'FORMAT', value: hub.format }, { label: 'GOES TO', value: hub.goesTo }],
      columns: ['FIELD', 'VALUE'],
      rows: [
        row([c('CADENCE'), c(hub.cadence)]),
        row([c('LAST RUN'), c(hub.lastRun)]),
        row([c('NEXT RUN'), c(hub.nextRun)]),
        row([c('RECIPIENTS'), c(hub.recipients.join(' · ') || 'NONE CONFIGURED')]),
      ],
      source: `REPORT ${id} · ${hub.name}`,
    };
  }
  if (id === 'RPT-13' && scope === 'customer') {
    return {
      ...doc,
      title: 'AUDIT REPORT · CUSTOMER COPY',
      scopes: ['ALL AUDITS · 4', 'Q2 2026', 'CUSTOMER-FACING · OWNERS HIDDEN'],
      code: 'RPT-13-2026-Q2-C',
      columns: ['FINDING #', 'DATE FOUND', 'CATEGORY', 'DESCRIPTION', 'SEVERITY', 'DUE DATE', 'STATUS'],
      rows: doc.rows.map((item) => row(item.cells.filter((_, index) => index !== 5 && index !== 8), item.tone)),
      footnote: 'CUSTOMER COPY · FINDINGS AND CLOSURE STATUS ONLY · NAMES AND VERIFIERS REMOVED',
    };
  }
  if (id === 'RPT-11' && scope === 'empty') {
    return { ...doc, kpis: doc.kpis.map((item) => ({ ...item, value: '0' })), kicker: 'EXAMPLE YEAR WITH NO RECORDABLE CASES · STILL POSTED', code: 'RPT-11-YYYY-NN' };
  }
  return doc;
}

export const failureDetail = {
  id: 'RUN-0608-FLT',
  title: 'REPORT FAILURE · RPT-07 · FLEET READY · JUN 8 RUN',
  meta: 'FAILED · OCCURRED JUN 8 · 06:00 · 2 ATTEMPTS · SCHEDULE STILL ACTIVE · 5 DAYS AGO',
  code: 'RF-001 · SOURCE DATA INCOMPLETE',
  message: "TRUCK 05 HAS NO APPROVED DOT ANNUAL INSPECTION RECORD, SO FLEET READINESS CAN'T BE CALCULATED. THE REPORT WAS NOT GENERATED OR SENT.",
  report: 'FLEET READY · RPT-07',
  period: 'JUN 1 – JUN 7, 2026',
  triggeredBy: 'AUTO-RUN · SCHEDULED 06:00 CT',
  affected: ['FLEET ASSET', 'TRUCK 05 · DOT ANNUAL INSPECTION', 'LAST RECORD JUN 2025', '0 APPROVED RECORDS'],
  attempts: [
    '06:00 · REPORT TRIGGERED · AUTO-RUN',
    '06:00 · QUEUED · FETCHING FLEET RECORDS',
    '06:00 · ATTEMPT 1 · RF-001 · TRUCK 05 DOT RECORD MISSING',
    '06:15 · ATTEMPT 2 · AUTO-RETRY · RF-001 · PAUSED UNTIL NEXT RUN',
  ],
  steps: [
    'OPEN FLEET & ASSETS › TRUCK 05 AND CHECK ITS DOT ANNUAL INSPECTION.',
    'IF THE INSPECTION WAS DONE, UPLOAD THE RECORD AND HAVE THE SUPERVISOR APPROVE IT.',
    'ONCE APPROVED, RETRY THE REPORT WITH THE SAME PERIOD.',
    'IF TRUCK 05 IS OUT OF SERVICE, MARK IT INACTIVE AND RETRY · THE SCHEDULE CONTINUES NEXT WEEK.',
  ],
  cases: [
    { code: 'RF-001', title: 'SOURCE DATA INCOMPLETE', note: 'PERIOD HAS RECORDS BUT SOME ARE MISSING OR UNAPPROVED' },
    { code: 'RF-002', title: 'PERIOD CONTAINS NO DATA', note: 'NO RECORDS MATCH · REPORT NOT SENT' },
    { code: 'RF-003', title: 'EXPORT TOO LARGE', note: 'ROW COUNT EXCEEDS THE LIMIT · ADD FILTERS' },
    { code: 'RF-004', title: 'RECIPIENT INVALID', note: 'EMAIL BOUNCED OR ADDRESS REMOVED' },
    { code: 'RF-005', title: 'PERMISSION CHANGED', note: 'RECIPIENT LOST ACCESS SINCE SCHEDULING' },
  ],
};
