import type { AuthUser } from '../../common/decorators/current-user.decorator';
import type { PrismaService } from '../../prisma/prisma.service';
import { actorLabel } from '../../safety/records/safety-input';
import {
  decryptRow,
  keyFromEnv,
  keyIdOf,
} from '../employees/restricted.service';

/** Pay amounts of the client's pay checks, pay cycles and off-cycle runs, encrypted (scripts/v8-steps/pay-amounts.cjs). */
export const PAY_DATASET = 'app.pay_amounts';

/**
 * The decrypted pay fields of handoff rows of `dataset`, by their recordKey. Null when the server has no
 * RESTRICTED_DATA_KEY (the amounts are then not available, never zero). Callers must be admins.
 */
export async function payAmounts(
  prisma: PrismaService,
  dataset: string,
  recordKeys: string[],
): Promise<Map<string, Record<string, unknown>> | null> {
  const key = keyFromEnv(process.env.RESTRICTED_DATA_KEY);
  if (!key) return null;
  const out = new Map<string, Record<string, unknown>>();
  if (!recordKeys.length) return out;
  const rows = await prisma.restrictedRecord.findMany({
    where: {
      dataset: PAY_DATASET,
      keyId: keyIdOf(key),
      recordKey: { in: recordKeys.map((k) => `${dataset}|${k}`) },
    },
    select: {
      dataset: true,
      recordKey: true,
      keyId: true,
      iv: true,
      tag: true,
      data: true,
    },
  });
  for (const row of rows)
    out.set(row.recordKey.slice(dataset.length + 1), decryptRow(key, row));
  return out;
}

/**
 * One pay amount of a handoff row, for a reveal: its sealed copy, else the plain value still on the row (until
 * scripts/seal-pay.cjs has moved it). Undefined when neither can be read (sealed and this server has no key, or no
 * amount on file): show that as not available, never as 0. Callers must be admins.
 */
export async function revealedAmount(
  prisma: PrismaService,
  dataset: string,
  recordKey: string,
  field: string,
  plain: unknown,
): Promise<number | undefined> {
  const sealed = (await payAmounts(prisma, dataset, [recordKey]))?.get(recordKey);
  const value = sealed?.[field] ?? plain;
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** Pay amounts are masked by default; this is what a masked amount shows. */
export const MASKED = '••••••';

/** "R. SMITH" for the signed-in user. */
export async function actorName(prisma: PrismaService, actor: AuthUser) {
  const user = await prisma.user.findUnique({
    where: { id: actor.id },
    select: { firstName: true, lastName: true },
  });
  return actorLabel(user?.firstName, user?.lastName, actor.email);
}

/** Logs that an admin revealed or exported pay amounts (what and where, never the values). */
export function auditPay(
  prisma: PrismaService,
  actor: AuthUser,
  action: string,
  target: string,
) {
  return auditReveal(prisma, actor, action, target, 'PAY AMOUNTS');
}

/** Logs that an admin revealed the phone numbers typed on a form (which form, never the numbers). */
export function auditPhones(
  prisma: PrismaService,
  actor: AuthUser,
  form: string,
) {
  return auditReveal(
    prisma,
    actor,
    'FORM PHONES REVEALED',
    form,
    'PHONE NUMBERS',
  );
}

async function auditReveal(
  prisma: PrismaService,
  actor: AuthUser,
  action: string,
  target: string,
  detail: string,
) {
  await prisma.accessAuditEvent.create({
    data: {
      actor: await actorName(prisma, actor),
      action,
      target,
      detail,
      occurredAt: new Date(),
      timeLabel: 'NOW',
      ip: '—',
      method: 'WEB',
      type: 'DATA',
      result: 'SUCCESS',
      severity: 'WARN',
      sortOrder: 0,
    },
  });
}

export type CycleCheck = {
  employeeName: string;
  /** Regular + unclassified hours (recent exports put all hours in "unclassified"), as on the employee Pay checks tab. */
  regularHours: number;
  /** The part of regularHours the export did not split into regular, overtime and PTO. */
  unclassifiedHours: number;
  overtimeHours: number;
  ptoHours: number;
  otherHours: number;
  /** False when the pay amounts could not be read (no key); the pay fields are then 0 and must show as not available. */
  hasPay: boolean;
  regularPay: number;
  overtimePay: number;
  ptoPay: number;
  otherPay: number;
  gross: number;
};

const n = (v: unknown) => Number(v) || 0;

/**
 * One handoff `payroll_check` payload (hours) plus its decrypted pay fields → hours and pay. Regular pay is gross
 * minus OT, PTO and other pay, so the split always adds up to gross.
 */
export function toCycleCheck(
  p: Record<string, unknown>,
  pay?: Record<string, unknown> | null,
): CycleCheck {
  const all = { ...p, ...(pay ?? {}) };
  const hasPay = all.gross_pay != null;
  const gross = n(all.gross_pay);
  const overtimePay = n(all.overtime_pay);
  const ptoPay = n(all.pto_pay);
  const otherPay = n(all.other_pay);
  return {
    employeeName: typeof p.employee_name === 'string' ? p.employee_name : '',
    regularHours: n(p.regular_hours) + n(p.unclassified_hours),
    unclassifiedHours: n(p.unclassified_hours),
    overtimeHours: n(p.overtime_hours),
    ptoHours: n(p.pto_hours),
    otherHours: n(p.other_hours),
    hasPay,
    regularPay:
      Math.round((gross - overtimePay - ptoPay - otherPay) * 100) / 100,
    overtimePay,
    ptoPay,
    otherPay,
    gross,
  };
}

/**
 * Pay checks the client's payroll export issued for one pay cycle (handoff `payroll_check`,
 * matched through the cycle's check date in `supp_pay_cycles`), with their pay decrypted.
 */
export async function cycleChecks(
  prisma: PrismaService,
  cycleCode: string,
): Promise<CycleCheck[]> {
  const cycle = await prisma.handoffRecord.findFirst({
    where: {
      dataset: 'supp_pay_cycles',
      payload: { path: ['code'], equals: cycleCode },
    },
    select: { payload: true },
  });
  const checkDate = (cycle?.payload as { check_date?: unknown } | null)
    ?.check_date;
  if (typeof checkDate !== 'string' || !checkDate) return [];
  const rows = await prisma.handoffRecord.findMany({
    where: {
      dataset: 'payroll_check',
      payload: { path: ['check_date'], equals: checkDate },
    },
    select: { recordKey: true, payload: true },
  });
  const pay = await payAmounts(
    prisma,
    'payroll_check',
    rows.map((r) => r.recordKey),
  );
  return rows.map((r) =>
    toCycleCheck(r.payload as Record<string, unknown>, pay?.get(r.recordKey)),
  );
}
