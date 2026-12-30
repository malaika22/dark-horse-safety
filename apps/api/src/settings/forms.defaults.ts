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

export const DATA_INTEGRATIONS = [
  { code: 'INT-01', name: 'MOBILE DEVICE SYNC', summary: 'LIVE · THE ONLY INBOUND PIPELINE: TIME ENTRIES, FORMS, PHOTOS, SIGNATURES, GPS, CLOSEOUTS FROM FIELD DEVICES', badge: 'LIVE', actionLabel: 'OPEN', href: '/settings/integrations?tab=mobile-sync', sortOrder: 1 },
  { code: 'INT-02', name: 'NETSUITE', summary: NETSUITE_SUMMARY, badge: 'NOT CONNECTED', actionLabel: 'CONFIGURE', href: '/operations/netsuite', sortOrder: 2 },
  { code: 'INT-03', name: 'ADP WORKFORCE NOW', summary: 'EXPORT ONLY · APPROVED HOURS OUT TO PAYROLL', badge: 'EXPORT ONLY', actionLabel: 'EXPORT SETTINGS', href: '/settings/payroll-rules', sortOrder: 3 },
];
