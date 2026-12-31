import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { isClientRecord } from '../../common/client-record';

/** The customer PO of a job, as its own fields keep it (they replaced the "[PO_...]" tags in Notes). */
export type PoJob = {
  recordKind: string | null;
  poRequired: boolean | null;
  poNumber: string | null;
  poRequestedAt: Date | null;
  poReceivedAt: Date | null;
  customer: { requiresPo: boolean };
  quote: { hasPo: boolean; poNumber: string | null } | null;
};

export type PoStatus = 'ATTACHED' | 'RECEIVED' | 'REQUESTED' | 'MISSING' | 'NOT_REQUIRED' | 'NOT_SET';

/**
 * The one PO rule, read by the job page, GET po-status, the cancel preview and billing.
 *  - The number: the job's own, else the one on its quote.
 *  - Required: what the job says. A job made before the field existed follows its customer; a client job whose form
 *    gave no answer is not guessed.
 *  - Missing (something to do): required, no number, not marked received. Never on a client job: a "yes" with no
 *    number in the client's records is said, not chased.
 */
export function poState(job: PoJob) {
  const client = isClientRecord('JOB', job);
  const number = job.poNumber?.trim() || (job.quote?.hasPo ? job.quote.poNumber?.trim() : null) || null;
  const required = job.poRequired ?? (client ? false : job.customer.requiresPo);
  const received = Boolean(job.poReceivedAt);
  const missing = !client && required && !number && !received;
  const notRequired = job.poRequired === false && !number;
  const status: PoStatus = number ? 'ATTACHED' : received ? 'RECEIVED' : job.poRequestedAt ? 'REQUESTED' : missing ? 'MISSING' : notRequired ? 'NOT_REQUIRED' : 'NOT_SET';
  return { number, required, notRequired, received, missing, status };
}
export type PoState = ReturnType<typeof poState>;

/** What poState reads of a job. */
export const PO_JOB = {
  recordKind: true, poRequired: true, poNumber: true, poRequestedAt: true, poReceivedAt: true, customer: { select: { requiresPo: true } }, quote: { select: { hasPo: true, poNumber: true } },
} satisfies Prisma.WorkOrderSelect;

/** Ids of the jobs of `where` whose customer PO is missing, as their own page says. */
export async function jobsMissingPo(prisma: Prisma.TransactionClient, where: Prisma.WorkOrderWhereInput) {
  const jobs = await prisma.workOrder.findMany({
    where: { AND: [where, { OR: [{ poRequired: true }, { poRequired: null, customer: { requiresPo: true } }] }] },
    select: { id: true, ...PO_JOB },
  });
  return new Set(jobs.filter((job) => poState(job).missing).map((job) => job.id));
}

/** "PO: REQUIRED — MISSING", "PO: 4500012345", "PO: Not set": the line GET po-status has always answered with. */
export function poStatusLabel(po: PoState) {
  if (po.missing) return `PO: REQUIRED — ${po.status === 'REQUESTED' ? 'REQUESTED' : 'MISSING'}`;
  if (po.number) return `PO: ${po.number}`;
  if (po.required && po.status === 'NOT_SET') return 'PO: REQUIRED — NO NUMBER ON RECORD';
  return `PO: ${po.status === 'NOT_SET' ? 'Not set' : po.status.replace(/_/g, ' ')}`;
}

/** "DEC 29, 2026" in the yard's day, as the request answer has always shown it. */
export const poDayLabel = (at: Date | null) =>
  at ? at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' }).toUpperCase() : null;

/** A PO date is a day: stored at UTC midnight. */
export function poDay(value: string | undefined) {
  if (!value?.trim()) return undefined;
  const day = new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(day.getTime())) throw new BadRequestException({ code: 'PO_DATE_INVALID', message: 'The PO date is not a date.' });
  return day;
}

/** Names of the extra forms of one job: trimmed, upper case as the rules write them, each once, empty ones dropped. */
export function formNames(names: string[] | undefined) {
  return [...new Set((names ?? []).map((name) => name.trim().replace(/\s+/g, ' ').toUpperCase()).filter(Boolean))];
}
