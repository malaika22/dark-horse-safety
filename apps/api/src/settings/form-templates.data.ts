export type FormTemplateProfile = {
  id: string;
  name: string;
  title: string;
  category: string;
  version: string;
  source: string;
  status: 'PUBLISHED' | 'DRAFT';
  ownerModule: string;
  jobTypes: string;
  mobileEnabled: 'YES' | 'NO';
  payrollBlocking: 'YES' | 'NO';
  approvalRequired: 'YES' | 'NO';
  billingImpact: 'YES' | 'NO';
  submissionsThisCycle: number;
  autoUpdates: string;
  flow: string;
  image: string | null;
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
    version: 'V1.1',
    source: 'INTERNAL',
    status: 'PUBLISHED',
    ownerModule: 'FLEET & ASSETS',
    jobTypes: 'ASSETS, FLEET',
    mobileEnabled: 'YES',
    payrollBlocking: 'NO',
    approvalRequired: 'YES',
    billingImpact: 'NO',
    submissionsThisCycle: 27,
    autoUpdates: 'ASSETS · FLEET',
    flow: 'ASSETS · FLEET',
    image: '/form-templates/fire-extinguisher.png',
    tokens: ['FIRE EXTINGUISHER'],
  },
  {
    id: 'customer-equipment',
    name: 'CUSTOMER OWNED EQUIPMENT INSPECTION',
    title: 'CUSTOMER OWNED EQUIPMENT INSPECTION',
    category: 'FLEET & ASSETS',
    version: 'V1.0',
    source: 'INTERNAL',
    status: 'DRAFT',
    ownerModule: 'FLEET & ASSETS',
    jobTypes: 'WORK ORDERS, CUSTOMERS',
    mobileEnabled: 'YES',
    payrollBlocking: 'NO',
    approvalRequired: 'NO',
    billingImpact: 'NO',
    submissionsThisCycle: 9,
    autoUpdates: 'WORK ORDERS · CUSTOMERS',
    flow: 'WORK ORDERS · CUSTOMERS',
    image: '/form-templates/customer-equipment.png',
    tokens: ['CUSTOMER OWNED', 'CUSTOMER-OWNED'],
  },
  {
    id: 'sales-ticket',
    name: 'SALES TICKET',
    title: 'SALES TICKET',
    category: 'OPERATIONS',
    version: 'V3.0',
    source: 'GOCANVAS IMPORTED',
    status: 'PUBLISHED',
    ownerModule: 'OPERATIONS',
    jobTypes: 'WORK ORDERS, BILLING, NETSUITE',
    mobileEnabled: 'YES',
    payrollBlocking: 'NO',
    approvalRequired: 'YES',
    billingImpact: 'YES',
    submissionsThisCycle: 184,
    autoUpdates: 'WORK ORDERS · BILLING · NETSUITE',
    flow: 'WORK ORDERS · BILLING · NETSUITE',
    image: '/form-templates/sales-ticket.png',
    tokens: ['SALES TICKET'],
  },
  {
    id: 'vendor-po',
    name: 'VENDOR PURCHASE ORDER',
    title: 'VENDOR PURCHASE ORDER',
    category: 'PURCHASING',
    version: 'V1.4',
    source: 'INTERNAL',
    status: 'PUBLISHED',
    ownerModule: 'PURCHASING',
    jobTypes: 'PURCHASE ORDERS, ASSETS',
    mobileEnabled: 'YES',
    payrollBlocking: 'NO',
    approvalRequired: 'YES',
    billingImpact: 'YES',
    submissionsThisCycle: 22,
    autoUpdates: 'PURCHASE ORDERS · ASSETS',
    flow: 'PURCHASE ORDERS · ASSETS',
    image: '/form-templates/vendor-po.png',
    tokens: ['VENDOR PO', 'VENDOR PURCHASE'],
  },
  {
    id: 'bbs-stop-card',
    name: 'BBS STOP CARD',
    title: 'BBS STOP CARD',
    category: 'FIELD SAFETY',
    version: 'V1.6',
    source: 'INTERNAL',
    status: 'PUBLISHED',
    ownerModule: 'SAFETY & COMPLIANCE',
    jobTypes: 'EMPLOYEES, COMPLIANCE',
    mobileEnabled: 'YES',
    payrollBlocking: 'YES',
    approvalRequired: 'NO',
    billingImpact: 'NO',
    submissionsThisCycle: 39,
    autoUpdates: 'WORK ORDERS · COMPLIANCE',
    flow: 'WORK ORDERS · COMPLIANCE',
    image: '/form-templates/bbs-stop-card.png',
    tokens: ['BBS'],
  },
  {
    id: 'gas-sampling',
    name: 'AIR QUALITY TESTING',
    title: 'AIR QUALITY TESTING REPORT',
    category: 'FIELD SAFETY',
    version: 'V2.0',
    source: 'GOCANVAS IMPORTED',
    status: 'PUBLISHED',
    ownerModule: 'SAFETY & COMPLIANCE',
    jobTypes: 'WORK ORDERS, PTW',
    mobileEnabled: 'YES',
    payrollBlocking: 'YES',
    approvalRequired: 'YES',
    billingImpact: 'NO',
    submissionsThisCycle: 44,
    autoUpdates: 'WORK ORDERS · PTW',
    flow: 'WORK ORDERS · PTW',
    image: '/form-templates/gas-sampling.png',
    tokens: ['AIR QUALITY', 'AQR', 'GAS SAMPLING'],
  },
  {
    id: 'incident-investigation',
    name: 'INCIDENT INVESTIGATION',
    title: 'INCIDENT INVESTIGATION REPORT',
    category: 'FIELD SAFETY',
    version: 'V1.2',
    source: 'INTERNAL',
    status: 'PUBLISHED',
    ownerModule: 'SAFETY & COMPLIANCE',
    jobTypes: 'INCIDENTS, COMPLIANCE',
    mobileEnabled: 'YES',
    payrollBlocking: 'YES',
    approvalRequired: 'YES',
    billingImpact: 'NO',
    submissionsThisCycle: 3,
    autoUpdates: 'INCIDENTS · COMPLIANCE',
    flow: 'INCIDENTS · COMPLIANCE',
    image: '/form-templates/incident-investigation.png',
    tokens: ['INCIDENT'],
  },
  {
    id: 'noise-exposure',
    name: 'NOISE EXPOSURE MONITORING',
    title: 'NOISE EXPOSURE MONITORING',
    category: 'FIELD SAFETY',
    version: 'V1.0',
    source: 'GOCANVAS IMPORTED',
    status: 'PUBLISHED',
    ownerModule: 'SAFETY & COMPLIANCE',
    jobTypes: 'WORK ORDERS, COMPLIANCE',
    mobileEnabled: 'YES',
    payrollBlocking: 'YES',
    approvalRequired: 'NO',
    billingImpact: 'NO',
    submissionsThisCycle: 11,
    autoUpdates: 'INCIDENTS · COMPLIANCE',
    flow: 'WORK ORDERS · COMPLIANCE',
    image: '/form-templates/noise-exposure.png',
    tokens: ['NOISE'],
  },
  {
    id: 'calibration-report',
    name: 'CALIBRATION REPORT',
    title: 'CALIBRATION REPORT',
    category: 'FLEET & ASSETS',
    version: 'V2.2',
    source: 'GOCANVAS IMPORTED',
    status: 'PUBLISHED',
    ownerModule: 'FLEET & ASSETS',
    jobTypes: 'ASSETS, AIR QUALITY',
    mobileEnabled: 'YES',
    payrollBlocking: 'NO',
    approvalRequired: 'YES',
    billingImpact: 'NO',
    submissionsThisCycle: 52,
    autoUpdates: 'ASSETS · AIR QUALITY',
    flow: 'ASSETS · AIR QUALITY',
    image: '/form-templates/calibration-report.png',
    tokens: ['CALIBRATION'],
  },
  {
    id: 'rental-equipment',
    name: 'RENTAL EQUIPMENT REPORT',
    title: 'RENTAL EQUIPMENT REPORT',
    category: 'FLEET & ASSETS',
    version: 'V1.3',
    source: 'INTERNAL',
    status: 'PUBLISHED',
    ownerModule: 'FLEET & ASSETS',
    jobTypes: 'ASSETS, WORK ORDERS',
    mobileEnabled: 'YES',
    payrollBlocking: 'NO',
    approvalRequired: 'NO',
    billingImpact: 'YES',
    submissionsThisCycle: 18,
    autoUpdates: 'ASSETS · AIR QUALITY',
    flow: 'ASSETS · AIR QUALITY',
    image: '/form-templates/rental-equipment.png',
    tokens: ['RENTAL'],
  },
  {
    id: 'rig-inspection',
    name: 'RIG INSPECTION',
    title: 'RIG INSPECTION',
    category: 'FLEET & ASSETS',
    version: 'V2.1',
    source: 'GOCANVAS IMPORTED',
    status: 'PUBLISHED',
    ownerModule: 'FLEET & ASSETS',
    jobTypes: 'WORK ORDERS, ASSETS',
    mobileEnabled: 'YES',
    payrollBlocking: 'NO',
    approvalRequired: 'NO',
    billingImpact: 'NO',
    submissionsThisCycle: 64,
    autoUpdates: 'WORK ORDERS · ASSETS',
    flow: 'WORK ORDERS · ASSETS',
    image: '/form-templates/rig-inspection.png',
    tokens: ['RIG INSPECTION'],
  },
  {
    id: 'permit-to-work',
    name: 'PERMIT TO WORK',
    title: 'PERMIT TO WORK',
    category: 'FIELD SAFETY',
    version: 'V2.4',
    source: 'GOCANVAS IMPORTED',
    status: 'PUBLISHED',
    ownerModule: 'SAFETY & COMPLIANCE',
    jobTypes: 'WORK ORDERS, COMPLIANCE',
    mobileEnabled: 'YES',
    payrollBlocking: 'YES',
    approvalRequired: 'YES',
    billingImpact: 'NO',
    submissionsThisCycle: 58,
    autoUpdates: 'WORK ORDERS · COMPLIANCE',
    flow: 'WORK ORDERS · COMPLIANCE',
    image: '/form-templates/permit-to-work.png',
    tokens: ['PERMIT TO WORK'],
  },
  {
    id: 'job-safety-analysis',
    name: 'JOB SAFETY ANALYSIS',
    title: 'JOB SAFETY ANALYSIS',
    category: 'FIELD SAFETY',
    version: 'V3.1',
    source: 'GOCANVAS IMPORTED',
    status: 'PUBLISHED',
    ownerModule: 'SAFETY & COMPLIANCE',
    jobTypes: 'WORK ORDERS, COMPLIANCE',
    mobileEnabled: 'YES',
    payrollBlocking: 'YES',
    approvalRequired: 'NO',
    billingImpact: 'NO',
    submissionsThisCycle: 61,
    autoUpdates: 'WORK ORDERS · COMPLIANCE',
    flow: 'WORK ORDERS · COMPLIANCE',
    image: null,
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
  { action: 'APPROVE', who: 'ADMINS (CANDIS)' },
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
