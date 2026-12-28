export const FORM_LIBRARY_STAT = {
  id: 'default',
  submissions: 0,
  missingRequired: 0,
  failedImports: 0,
  pendingReview: 0,
};

export const ON_CALL_RULES = {
  id: 'default',
  maxConsecutiveDays: 5,
  minRestDays: 2,
  leadHours: 24,
  balanceEvenly: false,
  autoPublish: false,
  requireBackup: false,
  sameZoneSwaps: false,
  notifyBeforeShift: false,
};

export const FORM_TEMPLATES = [
  { name: 'JOB SAFETY ANALYSIS', category: 'FIELD SAFETY', sortOrder: 1 },
  { name: 'PERMIT TO WORK', category: 'FIELD SAFETY', sortOrder: 2 },
  { name: 'AIR QUALITY TESTING', category: 'FIELD SAFETY', sortOrder: 3 },
  { name: 'BBS STOP CARD', category: 'FIELD SAFETY', sortOrder: 4 },
  { name: 'INCIDENT INVESTIGATION', category: 'FIELD SAFETY', sortOrder: 5 },
  { name: 'NOISE EXPOSURE MONITORING', category: 'FIELD SAFETY', sortOrder: 6 },
  { name: 'CALIBRATION REPORT', category: 'FLEET & ASSETS', sortOrder: 7 },
  { name: 'RENTAL EQUIPMENT REPORT', category: 'FLEET & ASSETS', sortOrder: 8 },
  { name: 'RIG INSPECTION', category: 'OPERATIONS', sortOrder: 9 },
  { name: 'FIRE EXTINGUISHER INSPECTION', category: 'FLEET & ASSETS', sortOrder: 10 },
  { name: 'CUSTOMER OWNED EQUIPMENT INSPECTION', category: 'FLEET & ASSETS', sortOrder: 11 },
  { name: 'SALES TICKET', category: 'OPERATIONS', sortOrder: 12 },
];

/**
 * The made-up archived GoCanvas forms earlier builds seeded (fixed versions, counts and dates).
 * Settings deletes rows that still match one of these exactly; real imports (version GOCANVAS) never match.
 */
export const SAMPLE_ARCHIVED_CANVASES = [
  { name: 'WORK ORDER (LEGACY)', version: 'GC V7', subs: 186 },
  { name: 'WEEKLY TIMESHEET & REPORT', version: 'GC V4', subs: 312 },
  { name: 'TIME OFF REQUEST', version: 'GC V2', subs: 88 },
  { name: 'REPAIR / REPLACE REQUEST', version: 'GC V3', subs: 41 },
  { name: 'TRUCK INSPECTION', version: 'GC V5', subs: 220 },
  { name: 'TRUCK INVENTORY', version: 'GC V2', subs: 96 },
  { name: 'TRAINING ROSTER', version: 'GC V3', subs: 64 },
  { name: 'FIT TESTING FORM', version: 'GC V2', subs: 120 },
  { name: 'SSE / TRAINING PACKET', version: 'GC V1', subs: 47 },
];

export const NOTIFICATION_PREFERENCES = [
  { code: 'NP-01', event: 'BILLING DISCREPANCY DETECTED', detail: '', inApp: false, email: false, sms: false, sortOrder: 1 },
  { code: 'NP-02', event: 'TIME EDIT REQUEST SUBMITTED', detail: '', inApp: false, email: false, sms: false, sortOrder: 2 },
  { code: 'NP-03', event: 'TIMESHEET PENDING APPROVAL', detail: 'AWAITING SUPERVISOR SIGN-OFF', inApp: true, email: true, sms: false, sortOrder: 3 },
  { code: 'NP-04', event: 'MOBILE SYNC FAILED', detail: '', inApp: false, email: false, sms: false, sortOrder: 4 },
  { code: 'NP-05', event: 'CALIBRATION / CERT EXPIRING', detail: '', inApp: false, email: false, sms: false, sortOrder: 5 },
  { code: 'NP-06', event: 'PAY CYCLE READY TO CLOSE', detail: '', inApp: false, email: false, sms: false, sortOrder: 6 },
  { code: 'NP-07', event: 'PERMIT EXPIRING WITHIN 2 HOURS', detail: 'TECHNICIAN + SUPERVISOR · IMMEDIATE', inApp: true, email: true, sms: false, sortOrder: 7 },
];

/** NetSuite has no connection: every send/export is refused with 409 (ops-finance, CRM mappings). */
export const NETSUITE_SUMMARY = 'NOT CONNECTED · NOTHING IS SENT TO NETSUITE YET';
/** What earlier builds stored for INT-02 before the connection state was shown. */
export const STALE_NETSUITE_SUMMARY = 'EXPORT ONLY · INVOICES AND SALES TICKETS OUT TO ACCOUNTING';

export const DATA_INTEGRATIONS = [
  { code: 'INT-01', name: 'MOBILE DEVICE SYNC', summary: 'LIVE · THE ONLY INBOUND PIPELINE: TIME ENTRIES, FORMS, PHOTOS, SIGNATURES, GPS, CLOSEOUTS FROM FIELD DEVICES', badge: 'LIVE', actionLabel: 'OPEN', href: '/settings/mobile-sync', sortOrder: 1 },
  { code: 'INT-02', name: 'NETSUITE', summary: NETSUITE_SUMMARY, badge: 'NOT CONNECTED', actionLabel: 'CONFIGURE', href: '/operations/netsuite', sortOrder: 2 },
  { code: 'INT-03', name: 'ADP WORKFORCE NOW', summary: 'EXPORT ONLY · APPROVED HOURS OUT TO PAYROLL', badge: 'EXPORT ONLY', actionLabel: 'EXPORT SETTINGS', href: '/settings/payroll-rules', sortOrder: 3 },
];

export const FORM_DRAFT = {
  id: 'current',
  title: 'FORM',
  sectionsJson: JSON.stringify([
    {
      id: 'sec-1',
      title: 'WORK ORDER',
      required: true,
      fields: [
        { id: 'fld-1', label: 'WORK ORDER NUMBER', kind: 'TEXT', placeholder: '' },
        { id: 'fld-2', label: 'EMPLOYEE NAME', kind: 'DROPDOWN', placeholder: 'ENTER EMPLOYEE NAME' },
      ],
    },
    {
      id: 'sec-2',
      title: 'NAME',
      required: true,
      fields: [
        { id: 'fld-3', label: 'RATE YOUR EXPERIENCE', kind: 'CHOICE', placeholder: '' },
        { id: 'fld-4', label: 'SELECT FIELD', kind: 'DROPDOWN', placeholder: 'SELECT FIELD' },
      ],
    },
  ]),
};
