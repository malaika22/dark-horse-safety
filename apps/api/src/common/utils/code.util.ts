/** Sequential human-readable codes: CUST-000001, CON-000042, etc. */
export function formatEntityCode(prefix: string, sequence: number, pad = 6) {
  return `${prefix}-${String(sequence).padStart(pad, '0')}`;
}

export const CRM_CODE_PREFIX = {
  customer: 'CUST',
  contact: 'CON',
  location: 'LOC',
  pricingRule: 'PR',
  requirement: 'REQ',
  formRule: 'FR',
  routeRule: 'RR',
  eodReport: 'EOD',
  salesActivity: 'SA',
  expense: 'EXP',
  cardReconciliation: 'CR',
  quote: 'Q',
  workOrder: 'WO',
  task: 'TASK',
  employee: 'EMP',
} as const;
