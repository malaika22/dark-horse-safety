import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { CRM_CODE_PREFIX, formatEntityCode } from '../utils/code.util';

type Db = Pick<PrismaService, '$queryRaw'>;

const kind = (prefix: string, table: string, pad = 6, column = 'code') => ({
  prefix,
  pad,
  from: Prisma.raw(`"${table}"`),
  column: Prisma.raw(`"${column}"`),
});

/** Every kind of record the app numbers. Each has its own Postgres sequence, "<kind>_code_seq"; a new kind needs one in a migration. */
export const NUMBERED = {
  customer: kind(CRM_CODE_PREFIX.customer, 'Customer'),
  contact: kind(CRM_CODE_PREFIX.contact, 'Contact'),
  location: kind(CRM_CODE_PREFIX.location, 'Location'),
  pricingRule: kind(CRM_CODE_PREFIX.pricingRule, 'PricingRule'),
  requirement: kind(CRM_CODE_PREFIX.requirement, 'CustomerRequirement'),
  formRule: kind(CRM_CODE_PREFIX.formRule, 'FormRule'),
  routeRule: kind(CRM_CODE_PREFIX.routeRule, 'RouteRule'),
  eodReport: kind(CRM_CODE_PREFIX.eodReport, 'EodReport', 6, 'reportCode'),
  salesActivity: kind(
    CRM_CODE_PREFIX.salesActivity,
    'SalesActivity',
    6,
    'activityCode',
  ),
  expense: kind(CRM_CODE_PREFIX.expense, 'Expense'),
  cardReconciliation: kind(
    CRM_CODE_PREFIX.cardReconciliation,
    'CardReconciliation',
  ),
  quote: kind(CRM_CODE_PREFIX.quote, 'Quote', 6, 'quoteNumber'),
  workOrder: kind(CRM_CODE_PREFIX.workOrder, 'WorkOrder'),
  task: kind(CRM_CODE_PREFIX.task, 'CrmTask'),
  employee: kind(CRM_CODE_PREFIX.employee, 'Employee', 4),
  timeEntry: kind('TE', 'TimeEntry'),
  issue: kind('ISS', 'SupervisorMessage'),
  supervisorRoute: kind('SR', 'SupervisorRoute', 3),
  recurringSeries: kind('SER', 'RecurringWorkOrderSeries', 4),
  inspection: kind('INS', 'FleetInspection', 4),
  correctiveAction: kind('CA', 'FleetCorrectiveAction', 4),
  calibration: kind('CAL', 'FleetCalibration', 4),
  repair: kind('REP', 'FleetRepairRequest', 4),
  inspectionRepair: kind('RR', 'FleetRepairRequest', 4),
  equipmentRule: kind('ER', 'EquipmentRule', 4),
  customerOwned: kind('COE', 'CustomerOwnedEquipment', 4),
  assetGM: kind('GM', 'FleetAssetProfile', 4, 'assetCode'),
  assetSC: kind('SC', 'FleetAssetProfile', 4, 'assetCode'),
  assetFE: kind('FE', 'FleetAssetProfile', 4, 'assetCode'),
  assetAT: kind('AT', 'FleetAssetProfile', 4, 'assetCode'),
  assetSF: kind('SF', 'FleetAssetProfile', 4, 'assetCode'),
  assetAS: kind('AS', 'FleetAssetProfile', 4, 'assetCode'),
  // App-made POs have no table of their own: they are kept on the sales ticket.
  purchaseOrder: {
    prefix: 'PO-APP',
    pad: 4,
    from: Prisma.raw(
      `(SELECT jsonb_path_query("detailPacket", '$.vendorPos.items[*].code') #>> '{}' AS code FROM "SalesTicket") po`,
    ),
    column: Prisma.raw('code'),
  },
};

export type NumberedKind = keyof typeof NUMBERED;

const sequence = (kind: NumberedKind) => `"${kind}_code_seq"`;

/** A free code for a new record. No two calls get the same number, also at the same moment; a number not used leaves a gap. */
export async function nextCode(
  prisma: Db,
  kind: NumberedKind,
): Promise<string> {
  const { prefix, pad, from, column } = NUMBERED[kind];
  // One number is nearly always free. When a data load or script took it, look further ahead each time.
  for (let take = 1; ; take *= 2) {
    const numbers = await prisma.$queryRaw<Array<{ n: bigint }>>`
      SELECT nextval(${Prisma.raw(`'${sequence(kind)}'`)}) AS n FROM generate_series(1, ${take}::int)`;
    if (!numbers.length) throw new Error(`No number for a new ${kind}`);
    const codes = numbers.map((row) =>
      formatEntityCode(prefix, Number(row.n), pad),
    );
    const used = await prisma.$queryRaw<Array<{ code: string }>>`
      SELECT ${column} AS code FROM ${from} WHERE ${column} = ANY(${codes}::text[])`;
    const free = codes.find((code) => !used.some((row) => row.code === code));
    if (free) return free;
  }
}

/** The code the next record will most likely get, to show on a form. Nothing is reserved. */
export async function previewCode(
  prisma: Db,
  kind: NumberedKind,
): Promise<string> {
  const [row] = await prisma.$queryRaw<Array<{ n: bigint }>>`
    SELECT last_value + is_called::int AS n FROM ${Prisma.raw(sequence(kind))}`;
  return formatEntityCode(
    NUMBERED[kind].prefix,
    Number(row.n),
    NUMBERED[kind].pad,
  );
}
