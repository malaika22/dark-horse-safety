export type FormTemplateProfile = {
  id: string;
  name: string;
  title: string;
  category: string;
  ownerModule: string;
  jobTypes: string;
  mobileEnabled: 'YES' | 'NO';
  payrollBlocking: 'YES' | 'NO';
  autoUpdates: string;
  flow: string;
  /** Tokens matched against required-form rules and mobile form titles. */
  tokens: string[];
  /** JSA's rules tab shows the full required-form catalog. */
  showAllRules?: boolean;
};

export const FORM_TEMPLATE_PROFILES: FormTemplateProfile[] = [
  {
    id: 'fire-extinguisher',
    name: 'FIRE EXTINGUISHER INSPECTION',
    title: 'FIRE EXTINGUISHER INSPECTION',
    category: 'FLEET & ASSETS',
    ownerModule: 'FLEET & ASSETS',
    jobTypes: 'ASSETS, FLEET',
    mobileEnabled: 'YES',
    payrollBlocking: 'NO',
    autoUpdates: 'ASSETS · FLEET',
    flow: 'ASSETS · FLEET',
    tokens: ['FIRE EXTINGUISHER'],
  },
  {
    id: 'customer-equipment',
    name: 'CUSTOMER OWNED EQUIPMENT INSPECTION',
    title: 'CUSTOMER OWNED EQUIPMENT INSPECTION',
    category: 'FLEET & ASSETS',
    ownerModule: 'FLEET & ASSETS',
    jobTypes: 'WORK ORDERS, CUSTOMERS',
    mobileEnabled: 'YES',
    payrollBlocking: 'NO',
    autoUpdates: 'WORK ORDERS · CUSTOMERS',
    flow: 'WORK ORDERS · CUSTOMERS',
    tokens: ['CUSTOMER OWNED', 'CUSTOMER-OWNED'],
  },
  {
    id: 'sales-ticket',
    name: 'SALES TICKET',
    title: 'SALES TICKET',
    category: 'OPERATIONS',
    ownerModule: 'OPERATIONS',
    jobTypes: 'WORK ORDERS, BILLING, NETSUITE',
    mobileEnabled: 'YES',
    payrollBlocking: 'NO',
    autoUpdates: 'WORK ORDERS · BILLING · NETSUITE',
    flow: 'WORK ORDERS · BILLING · NETSUITE',
    tokens: ['SALES TICKET'],
  },
  {
    id: 'vendor-po',
    name: 'VENDOR PURCHASE ORDER',
    title: 'VENDOR PURCHASE ORDER',
    category: 'PURCHASING',
    ownerModule: 'PURCHASING',
    jobTypes: 'PURCHASE ORDERS, ASSETS',
    mobileEnabled: 'YES',
    payrollBlocking: 'NO',
    autoUpdates: 'PURCHASE ORDERS · ASSETS',
    flow: 'PURCHASE ORDERS · ASSETS',
    tokens: ['VENDOR PO', 'VENDOR PURCHASE'],
  },
  {
    id: 'bbs-stop-card',
    name: 'BBS STOP CARD',
    title: 'BBS STOP CARD',
    category: 'FIELD SAFETY',
    ownerModule: 'SAFETY & COMPLIANCE',
    jobTypes: 'EMPLOYEES, COMPLIANCE',
    mobileEnabled: 'YES',
    payrollBlocking: 'YES',
    autoUpdates: 'WORK ORDERS · COMPLIANCE',
    flow: 'WORK ORDERS · COMPLIANCE',
    tokens: ['BBS'],
  },
  {
    id: 'gas-sampling',
    name: 'AIR QUALITY TESTING',
    title: 'AIR QUALITY TESTING REPORT',
    category: 'FIELD SAFETY',
    ownerModule: 'SAFETY & COMPLIANCE',
    jobTypes: 'WORK ORDERS, PTW',
    mobileEnabled: 'YES',
    payrollBlocking: 'YES',
    autoUpdates: 'WORK ORDERS · PTW',
    flow: 'WORK ORDERS · PTW',
    tokens: ['AIR QUALITY', 'AQR', 'GAS SAMPLING'],
  },
  {
    id: 'incident-investigation',
    name: 'INCIDENT INVESTIGATION',
    title: 'INCIDENT INVESTIGATION REPORT',
    category: 'FIELD SAFETY',
    ownerModule: 'SAFETY & COMPLIANCE',
    jobTypes: 'INCIDENTS, COMPLIANCE',
    mobileEnabled: 'YES',
    payrollBlocking: 'YES',
    autoUpdates: 'INCIDENTS · COMPLIANCE',
    flow: 'INCIDENTS · COMPLIANCE',
    tokens: ['INCIDENT'],
  },
  {
    id: 'noise-exposure',
    name: 'NOISE EXPOSURE MONITORING',
    title: 'NOISE EXPOSURE MONITORING',
    category: 'FIELD SAFETY',
    ownerModule: 'SAFETY & COMPLIANCE',
    jobTypes: 'WORK ORDERS, COMPLIANCE',
    mobileEnabled: 'YES',
    payrollBlocking: 'YES',
    autoUpdates: 'INCIDENTS · COMPLIANCE',
    flow: 'WORK ORDERS · COMPLIANCE',
    tokens: ['NOISE'],
  },
  {
    id: 'calibration-report',
    name: 'CALIBRATION REPORT',
    title: 'CALIBRATION REPORT',
    category: 'FLEET & ASSETS',
    ownerModule: 'FLEET & ASSETS',
    jobTypes: 'ASSETS, AIR QUALITY',
    mobileEnabled: 'YES',
    payrollBlocking: 'NO',
    autoUpdates: 'ASSETS · AIR QUALITY',
    flow: 'ASSETS · AIR QUALITY',
    tokens: ['CALIBRATION'],
  },
  {
    id: 'rental-equipment',
    name: 'RENTAL EQUIPMENT REPORT',
    title: 'RENTAL EQUIPMENT REPORT',
    category: 'FLEET & ASSETS',
    ownerModule: 'FLEET & ASSETS',
    jobTypes: 'ASSETS, WORK ORDERS',
    mobileEnabled: 'YES',
    payrollBlocking: 'NO',
    autoUpdates: 'ASSETS · AIR QUALITY',
    flow: 'ASSETS · AIR QUALITY',
    tokens: ['RENTAL'],
  },
  {
    id: 'rig-inspection',
    name: 'RIG INSPECTION',
    title: 'RIG INSPECTION',
    category: 'FLEET & ASSETS',
    ownerModule: 'FLEET & ASSETS',
    jobTypes: 'WORK ORDERS, ASSETS',
    mobileEnabled: 'YES',
    payrollBlocking: 'NO',
    autoUpdates: 'WORK ORDERS · ASSETS',
    flow: 'WORK ORDERS · ASSETS',
    tokens: ['RIG INSPECTION'],
  },
  {
    id: 'permit-to-work',
    name: 'PERMIT TO WORK',
    title: 'PERMIT TO WORK',
    category: 'FIELD SAFETY',
    ownerModule: 'SAFETY & COMPLIANCE',
    jobTypes: 'WORK ORDERS, COMPLIANCE',
    mobileEnabled: 'YES',
    payrollBlocking: 'YES',
    autoUpdates: 'WORK ORDERS · COMPLIANCE',
    flow: 'WORK ORDERS · COMPLIANCE',
    tokens: ['PERMIT TO WORK'],
  },
  {
    id: 'job-safety-analysis',
    name: 'JOB SAFETY ANALYSIS',
    title: 'JOB SAFETY ANALYSIS',
    category: 'FIELD SAFETY',
    ownerModule: 'SAFETY & COMPLIANCE',
    jobTypes: 'WORK ORDERS, COMPLIANCE',
    mobileEnabled: 'YES',
    payrollBlocking: 'YES',
    autoUpdates: 'WORK ORDERS · COMPLIANCE',
    flow: 'WORK ORDERS · COMPLIANCE',
    tokens: ['JSA'],
    showAllRules: true,
  },
];

export type TemplateVersion = { version: string; note: string; when: string; current: boolean };
export type TemplateFiling = {
  id: string;
  submittedLabel: string;
  formNumber: string;
  workOrder: string;
  customer: string;
  submittedBy: string;
  review: string;
  source: string;
};
export type TemplatePermission = { action: string; who: string };

export const TEMPLATE_PERMISSIONS: TemplatePermission[] = [
  { action: 'SUBMIT', who: 'TECHNICIANS, ADMINS' },
  { action: 'APPROVE', who: 'ADMINS' },
  { action: 'EDIT TEMPLATE', who: 'ADMINS' },
  { action: 'EXPORT PDF', who: 'ADMINS, OFFICE' },
  { action: 'ARCHIVE', who: 'OWNER ONLY' },
];

const NAMES = new Map(FORM_TEMPLATE_PROFILES.flatMap((row) => [[row.id, row], [row.name, row], [row.title, row]] as const));

export function formTemplateById(id: string) {
  const key = decodeURIComponent(id).trim().toUpperCase().replace(/-/g, ' ');
  return FORM_TEMPLATE_PROFILES.find((row) => row.id === id.trim().toLowerCase()) ?? NAMES.get(key) ?? NAMES.get(id.trim().toUpperCase()) ?? null;
}

export function ruleMatchesTemplate(forms: string, tokens: string[]) {
  const hay = forms.toUpperCase();
  return tokens.some((token) => hay.includes(token));
}
