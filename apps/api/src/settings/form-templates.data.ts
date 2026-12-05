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

const gps = (version: string): TemplateVersion => ({ version, note: 'ADDED GPS + PHOTO REQUIREMENT', when: 'MAY 2, 2026 · C. HOLLIS', current: false });
const imported: TemplateVersion = { version: 'V1.0', note: 'IMPORTED FROM GOCANVAS', when: 'MAR 14, 2026 · SYSTEM', current: false };

export const TEMPLATE_VERSIONS: Record<string, TemplateVersion[]> = {
  'vendor-po': [
    { version: 'V1.4', note: 'CURRENT — PUBLISHED', when: 'JUN 3, 2026 · C. HOLLIS', current: true },
    { version: 'V1.3', note: 'ADDED GPS + PHOTO REQUIREMENT', when: 'MAY 2, 2026 · C. HOLLIS', current: false },
    imported,
  ],
  'sales-ticket': [
    { version: 'V3.0', note: 'CURRENT — PUBLISHED', when: 'JUN 4, 2026 · C. HOLLIS', current: true },
    { version: 'V2.9', note: 'ADDED GPS + PHOTO REQUIREMENT', when: 'MAY 2, 2026 · C. HOLLIS', current: false },
    imported,
  ],
  'fire-extinguisher': [
    { version: 'V1.1', note: 'CURRENT — PUBLISHED', when: 'MAY 22, 2026 · C. HOLLIS', current: true },
    { version: 'V1.0', note: 'ADDED GPS + PHOTO REQUIREMENT', when: 'MAY 2, 2026 · C. HOLLIS', current: false },
    imported,
  ],
  'rig-inspection': [
    { version: 'V2.1', note: 'CURRENT — PUBLISHED', when: 'JUN 2, 2026 · C. HOLLIS', current: true },
    gps('V2.0'),
    imported,
  ],
  'rental-equipment': [
    { version: 'V1.3', note: 'CURRENT — PUBLISHED', when: 'MAY 30, 2026 · C. HOLLIS', current: true },
    gps('V1.2'),
    imported,
  ],
  'calibration-report': [
    { version: 'V2.2', note: 'CURRENT — PUBLISHED', when: 'JUN 1, 2026 · C. HOLLIS', current: true },
    gps('V2.1'),
    imported,
  ],
  'noise-exposure': [
    { version: 'V1.0', note: 'CURRENT — PUBLISHED', when: 'APR 15, 2026 · C. HOLLIS', current: true },
    gps('V0.9'),
    imported,
  ],
  'gas-sampling': [
    { version: 'V2.0', note: 'CURRENT — PUBLISHED', when: 'MAY 28, 2026 · C. HOLLIS', current: true },
    gps('V1.9'),
    imported,
  ],
  'bbs-stop-card': [
    { version: 'V1.6', note: 'CURRENT — PUBLISHED', when: 'MAY 20, 2026 · C. HOLLIS', current: true },
    gps('V1.5'),
    imported,
  ],
  'permit-to-work': [
    { version: 'V2.4', note: 'CURRENT — PUBLISHED', when: 'JUN 1, 2026 · C. HOLLIS', current: true },
    gps('V2.3'),
    imported,
  ],
  'job-safety-analysis': [
    { version: 'V3.1', note: 'CURRENT — PUBLISHED', when: 'JUN 2, 2026 · C. HOLLIS', current: true },
    gps('V3.0'),
    imported,
  ],
  'customer-equipment': [
    { version: 'V1.0', note: 'CURRENT — DRAFT', when: 'MAY 18, 2026 · C. HOLLIS', current: true },
    gps('V0.9'),
    imported,
  ],
  'incident-investigation': [
    { version: 'V1.2', note: 'CURRENT — PUBLISHED', when: 'MAY 12, 2026 · C. HOLLIS', current: true },
    gps('V1.1'),
    imported,
  ],
};

const filing = (
  id: string,
  submittedLabel: string,
  formNumber: string,
  workOrder: string,
  customer: string,
  submittedBy: string,
  review: string,
  source: string,
): TemplateFiling => ({ id, submittedLabel, formNumber, workOrder, customer, submittedBy, review, source });

export const TEMPLATE_FILINGS: Record<string, TemplateFiling[]> = {
  'sales-ticket': [filing('st-88119', 'JUN 12 · 06:40', 'ST-88119', '2026 46005950-WO', 'PERMIAN BASIN ENERGY', 'C. HOLLIS', 'NEEDS CORRECTION', 'GOCANVAS')],
  'customer-equipment': [filing('coei-0088', 'JUN 9 · 08:10', 'COEI-0088', '2026 46006068-WO', 'CONOCOPHILLIPS · EDDY 9-31', 'T. WHITLOCK', 'APPROVED', 'INTERNAL')],
  'calibration-report': [filing('cal-1180', 'JUN 10 · 16:50', 'CAL-1180', '2026 46006027-WO', 'DIAMONDBACK E&P', 'T. WHITLOCK', 'REJECTED', 'GOCANVAS')],
  'noise-exposure': [filing('nem-0211', 'JUN 6 · 11:20', 'NEM-0211', '2026 46006044-WO', 'PIONEER NATURAL · REEVES 22-9', 'S. NGUYEN', 'MISSING LINK', 'GOCANVAS')],
  'gas-sampling': [filing('aqr-3391', 'JUN 11 · 15:05', 'AQR-3391', '2026 46005950-WO', 'PERMIAN BASIN · SPRABERRY 31-4H', 'J. MARTINEZ', 'PENDING REVIEW', 'GOCANVAS')],
  'bbs-stop-card': [filing('bbs-2204', 'JUN 10 · 14:22', '46006068-WO', '2026 46006068-WO', 'CONOCOPHILLIPS · EDDY 9-31', 'P. GRANT', 'APPROVED', 'INTERNAL')],
  'permit-to-work': [filing('ptw-5521', 'JUN 11 · 16:22', 'PTW-5521', '2026 46006013-WO', 'DEVON ENERGY · MIDLAND PAD 7', 'R. SALINAS', 'WO MISMATCH', 'GOCANVAS')],
  'job-safety-analysis': [filing('jsa-7710', 'JUN 12 · 07:12', 'JSA-7710', '2026 46005950-WO', 'PERMIAN BASIN SPRABERRY 31-4H', 'J. MARTINEZ', 'APPROVED', 'GOCANVAS')],
};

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
