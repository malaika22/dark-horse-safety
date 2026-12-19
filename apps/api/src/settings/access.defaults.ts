export const ACCESS_ROLES = ['ADMIN', 'SUPERVISOR', 'TECHNICIAN', 'DISPATCHER', 'BILLING'];
export const ACCESS_MODULES = ['OPS', 'HR', 'FLEET', 'SAFETY'];
export const ACCESS_REGIONS = ['MIDLAND', 'ODESSA', 'PECOS', 'HQ'];

export const ACCESS_ROLE_DEFS = [
  { code: 'ADMIN', name: 'ADMIN', description: 'FULL SYSTEM ACCESS, USER AND PERMISSION MANAGEMENT', modules: 'ALL MODULES', dashboards: 'ALL', hidden: 'NONE', accessLabel: 'FULL', kind: 'SYSTEM', sortOrder: 1 },
  { code: 'SUPERVISOR', name: 'SUPERVISOR', description: 'CREW AND JOB MANAGEMENT, APPROVALS', modules: 'OPS, HR, SAFETY', dashboards: 'OPERATIONS', hidden: 'SETTINGS, BILLING EXPORT, PERMISSIONS', accessLabel: 'SCOPED', kind: 'SYSTEM', sortOrder: 2 },
  { code: 'DISPATCHER', name: 'DISPATCHER', description: 'SCHEDULING AND DISPATCH', modules: 'OPS, CRM', dashboards: 'OPERATIONS', hidden: 'SETTINGS, PAYROLL, PERMISSIONS', accessLabel: 'SCOPED', kind: 'SYSTEM', sortOrder: 3 },
  { code: 'TECHNICIAN', name: 'TECHNICIAN', description: 'FIELD AND MOBILE APP ACCESS', modules: 'OPS (OWN WORK ORDERS), SAFETY', dashboards: 'FIELD', hidden: 'SETTINGS, BILLING, PERMISSIONS', accessLabel: 'FIELD ONLY', kind: 'SYSTEM', sortOrder: 4 },
  { code: 'BILLING', name: 'BILLING', description: 'INVOICING, PAYROLL EXPORT, REPORTS', modules: 'CRM, REPORTS', dashboards: 'EXECUTIVE', hidden: 'SETTINGS, DISPATCH, PERMISSIONS', accessLabel: 'SCOPED', kind: 'SYSTEM', sortOrder: 5 },
];

