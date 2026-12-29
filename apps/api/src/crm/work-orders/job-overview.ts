import { NotFoundException } from '@nestjs/common';
import { REAL_WORK_ORDER } from '../common/open-jobs.util';
import type { PrismaService } from '../../prisma/prisma.service';
import { customerReceivable } from '../customers/receivables';

/** What a job's forms say about the work, with the form it was written on. */
export type WorkNote = { text: string; formId: string; date: string | null };
type FormText = { formId: string; date: Date | null; text: string | null };

/**
 * The same words are on form after form: each text once, from the newest form that has it. A "." or "-" is how the
 * technicians skip a question.
 */
export function workNotes(rows: FormText[]): WorkNote[] {
  const seen = new Set<string>();
  return [...rows]
    .sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0))
    .flatMap(({ formId, date, text }) => {
      const words = (text ?? '').replace(/\s+/g, ' ').trim();
      const key = words.toUpperCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      if (!/\p{L}{2}/u.test(words) || /^(N A|NA|NONE)$/.test(key) || seen.has(key)) return [];
      seen.add(key);
      return [{ text: words, formId, date: date?.toISOString() ?? null }];
    });
}

/**
 * What surrounds a job and is not in its packet: what the forms say was done, its people's roles, its equipment by name,
 * how to reach the contact and the site, the jobs before and after it there, and the customer's jobs and balance.
 */
export async function jobOverview(prisma: PrismaService, id: string, contactIdOf: (customerId: string, name?: string | null) => Promise<string | null>) {
  const job = await prisma.workOrder.findUnique({
    where: { id },
    select: {
      code: true, serviceDate: true, locationId: true, customerId: true, submissionNumber: true,
      customer: { select: { id: true, netsuiteId: true, email: true, phone: true } },
      location: { select: { county: true, city: true, state: true, latitude: true, longitude: true, siteContact: true, accessNotes: true } },
      assets: { select: { assetCode: true } },
      closeoutReviews: { select: { submissionNote: true }, orderBy: { submittedAt: 'desc' }, take: 1 },
      dispatchAssignments: { where: { status: { not: 'CANCELLED' }, employeeId: { not: null } }, select: { employeeId: true } },
    },
  });
  if (!job) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Work order not found' });

  const live = { archivedAt: null, AND: [REAL_WORK_ORDER] };
  const atSite = { ...live, locationId: job.locationId };
  const { serviceDate: day, code } = job;
  const neighbor = (side: 'lt' | 'gt') =>
    job.locationId && day
      ? prisma.workOrder.findFirst({
          where: { ...atSite, OR: [{ serviceDate: { [side]: day } }, { serviceDate: day, code: { [side]: code } }] },
          orderBy: side === 'lt' ? [{ serviceDate: 'desc' }, { code: 'desc' }] : [{ serviceDate: 'asc' }, { code: 'asc' }],
          select: { id: true, code: true, serviceDate: true, jobType: true },
        })
      : null;

  const [work, contact, people, assets, siteJobs, earlier, later, customerJobs, receivable] = await Promise.all([
    formTexts(prisma, id, code),
    clientContact(prisma, job, contactIdOf),
    prisma.employee.findMany({
      where: { OR: [{ id: { in: job.dispatchAssignments.map((d) => d.employeeId!) } }, { timeEntryRecords: { some: { workOrderCode: code, archivedAt: null } } }] },
      select: { id: true, roleTitle: true },
    }),
    prisma.handoffRecord.findMany({
      where: { dataset: 'fleet_asset', recordKey: { in: job.assets.map((a) => a.assetCode) } },
      select: { recordKey: true, payload: true },
    }),
    job.locationId ? prisma.workOrder.count({ where: atSite }) : 0,
    neighbor('lt'),
    neighbor('gt'),
    prisma.workOrder.count({ where: { ...live, customerId: job.customerId } }),
    customerReceivable(prisma, job.customer),
  ]);
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
  const near = (other: typeof earlier) => other && { id: other.id, code: other.code, date: other.serviceDate?.toISOString() ?? null, jobType: other.jobType };

  return {
    data: {
      work: workNotes(work.filter((row) => row.kind === 'WORK')),
      notes: workNotes(work.filter((row) => row.kind === 'NOTE')),
      /** What the technician wrote when closing the job in the phone app. */
      closeoutNote: text(job.closeoutReviews[0]?.submissionNote),
      contact,
      site: job.location,
      roles: Object.fromEntries(people.flatMap((person) => (person.roleTitle.trim() ? [[person.id, person.roleTitle.trim()]] : []))) as Record<string, string>,
      assets: assets.map(({ recordKey, payload }) => {
        const asset = payload as Record<string, unknown>;
        return { code: recordKey, type: text(asset.asset_type), model: text(asset.model) };
      }),
      siteJobs,
      earlier: near(earlier),
      later: near(later),
      customerJobs,
      balance: receivable?.figures ? { owed: receivable.figures.balance, overdue: receivable.figures.overdue, daysOverdue: receivable.figures.daysOverdue } : null,
    },
  };
}
export type JobOverview = Awaited<ReturnType<typeof jobOverview>>['data'];

/** The contact on the client's form, by their own record when the name matches one, else the form's customer address. */
async function clientContact(prisma: PrismaService, job: { customerId: string; submissionNumber: string | null; customer: { email: string | null; phone: string | null } }, contactIdOf: (customerId: string, name?: string | null) => Promise<string | null>) {
  const row = job.submissionNumber
    ? await prisma.handoffRecord.findUnique({ where: { dataset_recordKey: { dataset: 'work_order', recordKey: job.submissionNumber } }, select: { payload: true } })
    : null;
  const form = (row?.payload ?? {}) as Record<string, unknown>;
  const known = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
  const id = await contactIdOf(job.customerId, known(form.contact_name));
  const person = id ? await prisma.contact.findUnique({ where: { id }, select: { mobile: true, officePhone: true, email: true, roleTitle: true } }) : null;
  // Some forms repeat the technician's own address as the customer's.
  const formEmail = known(form.customer_email);
  return {
    role: known(person?.roleTitle),
    phone: known(form.contact_phone) ?? known(person?.mobile) ?? known(person?.officePhone),
    email: known(person?.email),
    customerPhone: known(form.customer_phone) ?? known(job.customer.phone),
    customerEmail: (formEmail !== known(form.tech_email) ? formEmail : null) ?? known(job.customer.email),
  };
}

/** Job descriptions and closing notes on the job's JSAs and permits. */
async function formTexts(prisma: PrismaService, workOrderId: string, code: string): Promise<Array<FormText & { kind: 'WORK' | 'NOTE' }>> {
  const forms = await prisma.$queryRaw<Array<{ id: string; at: Date | null; number: string | null; purpose: string | null }>>`
    SELECT id, "submittedAt" AS at, values->>'submission_number' AS number, values->>'purpose_of_entry' AS purpose
    FROM "SafetyFormSubmission" WHERE "workOrderId" = ${workOrderId} AND status <> 'DRAFT'`;
  const numbers = forms.flatMap((form) => form.number ?? []);
  const rows = numbers.length
    ? await prisma.$queryRaw<Array<{ number: string; work: string | null; note: string | null }>>`
        SELECT DISTINCT payload->>'submission_number' AS number,
               COALESCE(payload->'fields'->>'JOB DESCRIPTION', payload->'fields'->>'PURPOSE OF PERMIT (JOB DESCRIPTION)') AS work,
               payload->'fields'->>'NOTES & COMMENTS' AS note
        FROM "HandoffRecord"
        WHERE dataset IN ('supp_jsa_details', 'supp_permit_to_work_details') AND payload->>'submission_number' = ANY(${numbers})
          -- Short numbers ("00013") repeat across forms: those rows must also carry this work order.
          AND (payload->>'submission_number' LIKE '%-%' OR payload->>'wo_number' = ${code})
          AND (payload->'fields' ? 'JOB DESCRIPTION' OR payload->'fields' ? 'PURPOSE OF PERMIT (JOB DESCRIPTION)')`
    : [];
  return forms.flatMap((form) => {
    const own = rows.filter((row) => row.number === form.number);
    const line = (kind: 'WORK' | 'NOTE', text: string | null) => ({ kind, text, formId: form.id, date: form.at });
    return [line('WORK', form.purpose), ...own.flatMap((row) => [line('WORK', row.work), line('NOTE', row.note)])];
  });
}
