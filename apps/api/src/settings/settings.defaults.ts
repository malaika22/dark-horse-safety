export const COMPANY_PROFILE = {
  id: 'default',
  companyName: 'DARK HORSE DISPLAY',
  establishmentName: '',
  streetAddress: '',
  cityStateZip: '',
  phone: '',
  ein: '',
  naicsCode: '213112 - SUPPORT ACTIVITIES FOR OIL AND GAS OPERATIONS',
  sicCode: '1389 - OIL AND GAS FIELD SERVICES, NEC',
  annualAverageEmployees: 'CALCULATED FROM HR',
  totalHoursWorked: 'FROM PAYROLL REVIEW',
  companyExecutive: '',
  recordkeepingContact: '',
};

export const BUSINESS_RULES = [
  { code: 'BR-CUSTOMER-REQ', area: 'Customer Requirements', source: 'CRM / CUSTOMER', appliesTo: 'Customer + job', enforcement: 'Hard gate / warning', owner: 'CRM admin', status: 'ACTIVE', statusLabel: 'ACTIVE', domain: 'CRM / CUSTOMER', hardGate: true, customerOverride: true, pendingReview: false, sortOrder: 1 },
  { code: 'BR-MSA', area: 'MSA Rules', source: 'Contract / customer', appliesTo: 'Customer + term', enforcement: 'Dispatch / invoice', owner: 'CRM admin', status: 'ACTIVE', statusLabel: 'ACTIVE', domain: 'CONTRACT', hardGate: true, customerOverride: true, pendingReview: false, sortOrder: 2 },
  { code: 'BR-GEOFENCE', area: 'Geofence Rules', source: 'Routes / GPS', appliesTo: 'Location + job', enforcement: 'Clock-in / review', owner: 'Operations', status: 'ACTIVE', statusLabel: 'ACTIVE', domain: 'ROUTES / GPS', hardGate: true, customerOverride: false, pendingReview: false, sortOrder: 3 },
  { code: 'BR-PRICING', area: 'Pricing Rules', source: 'CRM / CUSTOMER', appliesTo: 'Customer + service', enforcement: 'Quote / sales ticket', owner: 'Billing', status: 'ACTIVE', statusLabel: 'ACTIVE', domain: 'CRM / CUSTOMER', hardGate: false, customerOverride: true, pendingReview: false, sortOrder: 4 },
  { code: 'BR-FORMS', area: 'Required Form Rules', source: 'CRM / CUSTOMER', appliesTo: 'Customer + job', enforcement: 'Clock-in / closeout', owner: 'Safety', status: 'ACTIVE', statusLabel: 'ACTIVE', domain: 'CRM / CUSTOMER', hardGate: true, customerOverride: true, pendingReview: false, sortOrder: 5 },
  { code: 'BR-BLOCKING', area: 'Blocking Workflows', source: 'Cross-module', appliesTo: 'Work order / payroll', enforcement: 'Stop action + reason', owner: 'Admin', status: 'REVIEW', statusLabel: 'REVIEW', domain: 'CROSS-MODULE', hardGate: true, customerOverride: false, pendingReview: true, sortOrder: 6 },
];

export const RETENTION_NOTE =
  'Validate periods with Legal before publishing. Exposure records have a 30-year floor (OSHA 29 CFR 1910.1020) and cannot be shortened or purged.';

export const RETENTION_CLASSES = [
  { code: 'RET-JOBS', recordClass: 'Job packets + forms', proposedPeriod: '7 years', afterExpiry: 'Archive → purge', legalHold: 'On / off', owner: 'Safety', locked: false, periodTone: 'default', sortOrder: 1 },
  { code: 'RET-TIME', recordClass: 'Time entries + payroll', proposedPeriod: '7 years', afterExpiry: 'Archive → purge', legalHold: 'On / off', owner: 'Payroll', locked: false, periodTone: 'default', sortOrder: 2 },
  { code: 'RET-SALES', recordClass: 'Sales tickets + invoices', proposedPeriod: '7 years', afterExpiry: 'Archive → purge', legalHold: 'On / off', owner: 'Billing', locked: false, periodTone: 'default', sortOrder: 3 },
  { code: 'RET-GPS', recordClass: 'GPS / geofence events', proposedPeriod: '2 years', afterExpiry: 'Purge', legalHold: 'On / off', owner: 'Operations', locked: false, periodTone: 'default', sortOrder: 4 },
  { code: 'RET-NOTES', recordClass: 'Notifications + requests', proposedPeriod: '3 years', afterExpiry: 'Purge', legalHold: 'On / off', owner: 'Admin', locked: false, periodTone: 'default', sortOrder: 5 },
  { code: 'RET-AUDIT', recordClass: 'Rule overrides + audit log', proposedPeriod: '7 years', afterExpiry: 'Archive → purge', legalHold: 'On / off', owner: 'Admin', locked: false, periodTone: 'default', sortOrder: 6 },
  { code: 'RET-EXPOSURE', recordClass: 'Exposure records - air + noise', proposedPeriod: '30 years · floor', afterExpiry: 'Archive only · never purged', legalHold: 'Always on', owner: 'Safety', locked: true, periodTone: 'floor', sortOrder: 7 },
];

export const GLOBAL_DEFAULTS = {
  id: 'default',
  closeoutEscalation: '48 hours after work stops',
  closeoutOwner: 'Operations admin',
  workStoppedEscalation: '2 hours without response',
  workStoppedOwner: 'Admin',
  recurringGeneration: '14 days before occurrence',
  recurringOwner: 'Operations',
  // Read from PayCycle at read time (settings.service payCycleReadout).
  payCycle: '—',
  payCycleOwner: 'Payroll',
  poApproval: 'Approval limit configured per role',
  poOwner: 'Operations + finance',
  missingPoBlock: 'On when customer requires PO',
  missingPoOwner: 'Billing',
  requiredForms: 'From customer + job rule',
  requiredFormsOwner: 'Safety',
  geofenceFallback: 'Use location / well rule',
  geofenceOwner: 'Operations',
  msaEnforcement: 'Use signed customer terms',
  msaOwner: 'CRM admin',
};

export const RECIPIENTS = [
  { code: 'NR-CLOSEOUT', event: 'Closeout not submitted', primary: 'Assigned dispatcher', ccEscalate: 'Operations admin', channel: 'In-app + email', trigger: '48 h after stop', sortOrder: 1 },
  { code: 'NR-STOPPED', event: 'High · work stopped form', primary: 'Safety queue', ccEscalate: 'Admin after 2 h', channel: 'In-app + email', trigger: 'Immediate', sortOrder: 2 },
  { code: 'NR-OVERRIDE', event: 'Business rule override', primary: 'Rule owner', ccEscalate: 'Admin approver', channel: 'In-app + email', trigger: 'On request / decision', sortOrder: 3 },
  { code: 'NR-GEOFENCE', event: 'Geofence exception', primary: 'Dispatch', ccEscalate: 'Operations supervisor', channel: 'In-app', trigger: 'On failed clock-in', sortOrder: 4 },
  { code: 'NR-PO', event: 'PO requested from customer', primary: 'Customer contact', ccEscalate: 'Assigned rep', channel: 'Email', trigger: 'On send / chase', sortOrder: 5 },
  { code: 'NR-BILLING', event: 'Billing exception', primary: 'Billing queue', ccEscalate: 'Operations owner', channel: 'In-app + email', trigger: 'On reconciliation', sortOrder: 6 },
  { code: 'NR-NETSUITE', event: 'NetSuite export failure', primary: 'Billing queue', ccEscalate: 'Integration admin', channel: 'In-app + email', trigger: 'On failed sync', sortOrder: 7 },
];

export const TIME_CATEGORIES = [
  { code: 'TC-REG', name: 'REGULAR', entryCount: 412, paid: true, billable: true, countsToOt: true, payrollCode: 'ADP: REG', sortOrder: 1 },
  { code: 'TC-OT', name: 'OVERTIME', entryCount: 96, paid: true, billable: true, countsToOt: false, payrollCode: 'ADP: OT', sortOrder: 2 },
  { code: 'TC-OJT', name: 'ON-JOB TRAINING', entryCount: 38, paid: true, billable: false, countsToOt: true, payrollCode: 'ADP: OJT', sortOrder: 3 },
  { code: 'TC-VAC', name: 'VACATION / PTO', entryCount: 22, paid: true, billable: false, countsToOt: false, payrollCode: 'ADP: VAC', sortOrder: 4 },
  { code: 'TC-SICK', name: 'SICK', entryCount: 9, paid: true, billable: false, countsToOt: false, payrollCode: 'ADP: SICK', sortOrder: 5 },
  { code: 'TC-HOL', name: 'HOLIDAY', entryCount: 11, paid: true, billable: false, countsToOt: false, payrollCode: 'ADP: HOL', sortOrder: 6 },
  { code: 'TC-UNP', name: 'UNPAID', entryCount: 4, paid: false, billable: false, countsToOt: false, payrollCode: 'ADP: UNP', sortOrder: 7 },
  { code: 'TC-NB', name: 'NON-BILLABLE', entryCount: 57, paid: true, billable: false, countsToOt: true, payrollCode: 'ADP: NB', sortOrder: 8 },
];

export const PAYROLL_RULES = {
  id: 'default',
  payCycleLength: 'BIWEEKLY',
  currentCycleStart: '—',
  // Not read any more: the limit is the weekly one of the pay cycles (hr/pay-cycle/overtime-limit).
  overtimeThreshold: 'AFTER 40H / WEEK',
  longShiftFlag: 'OVER 12H / SHIFT',
  seventhDayRule: true,
  autoApproveClean: false,
  roundClockEntries: '15 MIN',
  requireAdminNote: false,
  gracePeriod: '2H',
  minimumShift: '4H',
  exportTo: 'ADP WORKFORCE NOW',
  // Read-outs are derived from PayCycle at read time (settings.service withPayrollReadouts).
  lastExportLabel: '—',
  lastExportDate: '—',
  nextCloseLabel: '—',
  nextCloseDate: '—',
};

