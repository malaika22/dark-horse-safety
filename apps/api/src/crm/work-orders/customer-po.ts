import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { pickTicketPo } from '../../operations/common/ticket-hours';

export function parsePoMeta(notes: string | null | undefined) {
  const text = notes ?? '';
  const statusMatch = text.match(/\[PO_STATUS\]\s*([A-Z_]+)/i);
  const numberMatch = text.match(/\[PO_NUMBER\]\s*([^\n]+)/i);
  const requestedMatch = text.match(/\[PO_REQUESTED\]\s*([^\n]+)/i);
  const reminderMatch = text.match(/\[PO_REMINDER\]\s*([^\n]+)/i);
  const status = (statusMatch?.[1] ?? 'MISSING').toUpperCase();
  return {
    status,
    poNumber: numberMatch?.[1]?.trim() || null,
    requestedLabel: requestedMatch?.[1]?.trim() || null,
    reminderLabel: reminderMatch?.[1]?.trim() || null,
    received: status === 'RECEIVED' || status === 'ATTACHED',
    requested: status === 'REQUESTED' || status === 'RECEIVED' || status === 'ATTACHED',
  };
}

type PoAnswer = { po: string | null; required: string | null };

/** The customer PO rule: required when the customer is flagged or the client's form said so; nothing is assumed otherwise. */
export function poState(
  wo: { notes: string | null; poNumber: string | null; customer: { requiresPo: boolean }; quote: { hasPo: boolean; poNumber: string | null } | null },
  extras: PoAnswer | undefined,
) {
  const meta = parsePoMeta(wo.notes);
  const clientPo = extras ? pickTicketPo([extras]) : null;
  const clientAnswer = (extras?.required ?? '').trim().toUpperCase();
  const poNumber =
    wo.poNumber?.trim() ||
    meta.poNumber ||
    (wo.quote?.hasPo ? wo.quote.poNumber?.trim() : null) ||
    (clientPo && clientPo !== 'NOT REQUIRED' ? clientPo : null) ||
    null;
  const required = wo.customer.requiresPo || clientAnswer === 'YES';
  return { meta, clientAnswer, poNumber, required, missing: required && !poNumber && !meta.received };
}

/** Ids of the jobs of `where` that need a customer PO and have none on file, by the rule of the job's own page. */
export async function jobsMissingPo(prisma: PrismaService, where: Prisma.WorkOrderWhereInput) {
  const answers = await prisma.$queryRaw<Array<PoAnswer & { form: string }>>(Prisma.sql`
    SELECT payload->>'submission_number' AS form, payload->'fields'->>'PO / AFE / COST CODE' AS po,
      payload->'fields'->>'IS THERE A PO, AFE OR COST CODE REQUIRED?' AS required
    FROM "HandoffRecord" WHERE dataset = 'supp_work_order_extras'
      AND payload->'fields' ?| ARRAY['PO / AFE / COST CODE', 'IS THERE A PO, AFE OR COST CODE REQUIRED?']`);
  const answerOf = new Map(answers.map((row) => [row.form, row]));
  const asked = answers.filter((row) => row.required?.trim().toUpperCase() === 'YES').map((row) => row.form);
  const jobs = await prisma.workOrder.findMany({
    where: { AND: [where, { OR: [{ customer: { requiresPo: true } }, { submissionNumber: { in: asked } }] }] },
    select: { id: true, notes: true, poNumber: true, submissionNumber: true, customer: { select: { requiresPo: true } }, quote: { select: { hasPo: true, poNumber: true } } },
  });
  return new Set(jobs.filter((job) => poState(job, answerOf.get(job.submissionNumber ?? '')).missing).map((job) => job.id));
}
