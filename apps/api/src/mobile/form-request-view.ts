import { AdditionalFormStatus, CrmRecordStatus, FormStage, type Prisma } from '@prisma/client';
import type { RequiredForm } from '../forms/required-forms';
import { historyOf, isWorkStopped, readHistory } from '../operations/form-requests/request-history';
import { employeeName } from './mobile-context.service';

type Person = { id: string; firstName: string; lastName: string; displayName: string | null };

/** A request from before the person was kept has only the name. */
export const askedBy = (employee: Person): Prisma.AdditionalFormRequestWhereInput => ({
  OR: [{ technicianId: employee.id }, { technicianId: null, technicianName: { equals: employeeName(employee), mode: 'insensitive' } }],
});

export const WAITING: AdditionalFormStatus[] = [AdditionalFormStatus.PENDING, AdditionalFormStatus.NEEDS_INFO];
const ADDED: AdditionalFormStatus[] = [AdditionalFormStatus.FORM_ADDED, AdditionalFormStatus.APPROVED];
export const isAdded = (status: AdditionalFormStatus) => ADDED.includes(status);

/** A finished job takes no more forms. */
export const isJobOver = (job: { status: CrmRecordStatus; archivedAt: Date | null }) =>
  job.archivedAt !== null || job.status === CrmRecordStatus.COMPLETE || job.status === CrmRecordStatus.ARCHIVED;

export const REQUEST_PARTS = {
  form: { select: { id: true, title: true } },
  workOrder: { select: { id: true, code: true, jobType: true, category: true, customer: { select: { name: true } }, location: { select: { name: true } } } },
} satisfies Prisma.AdditionalFormRequestInclude;
type Row = Prisma.AdditionalFormRequestGetPayload<{ include: typeof REQUEST_PARTS }>;

export const requestCard = (row: Pick<Row, 'id' | 'code' | 'formRequested' | 'urgency' | 'status' | 'createdAt' | 'history'>) => ({
  id: row.id, code: row.code, formRequested: row.formRequested, urgency: row.urgency, workStopped: isWorkStopped(row.history), status: row.status, createdAt: row.createdAt,
});

/** One request with everything its screens show. `needed`: the forms of its job now. */
export function requestDetail(row: Row, needed: RequiredForm[], assignmentId: string | null) {
  const { attachments, questions, decision } = readHistory(row.history);
  const added = isAdded(row.status);
  const denied = row.status === AdditionalFormStatus.DENIED;
  const need = added && row.form ? needed.find((form) => form.formId === row.form!.id) : undefined;
  const decidedAt = added || denied ? (decision?.at ?? row.updatedAt.toISOString()) : null;
  const sentAt = row.createdAt.toISOString();
  return {
    ...requestCard(row),
    /** For GET /jobs/:id. Null when the job was never this technician's. */
    assignmentId,
    workOrderId: row.workOrderId,
    workOrderCode: row.workOrder?.code ?? null,
    customer: row.workOrder?.customer.name ?? row.customerName,
    location: row.workOrder?.location?.name ?? (row.locationLabel === '—' ? null : row.locationLabel),
    jobType: row.workOrder?.jobType ?? row.workOrder?.category ?? null,
    requestReason: row.reasonShort,
    scopeChangeDescription: row.reason,
    /** The same text as scopeChangeDescription: the name it had first. */
    reason: row.reason,
    reviewer: row.reviewer,
    attachments,
    questions,
    decision: decidedAt ? { result: added ? 'APPROVED' : 'DENIED', by: decision?.by ?? (row.reviewer === 'UNASSIGNED' ? null : row.reviewer), at: decidedAt, note: decision?.note ?? null } : null,
    steps: [
      { key: 'SUBMITTED', state: 'DONE', at: sentAt },
      // The office has it from the moment the server has it.
      { key: 'RECEIVED', state: 'DONE', at: sentAt },
      { key: 'REVIEW', state: decidedAt ? 'DONE' : 'CURRENT', at: decidedAt },
      ...(denied ? [] : [{ key: 'FORM_ADDED', state: added ? 'DONE' : 'NEXT', at: decidedAt }]),
    ],
    timeline: historyOf(row.history),
    newFormAvailable: added,
    form: row.form
      ? {
          formId: row.form.id,
          title: row.form.title,
          required: Boolean(need),
          stage: need?.stage ?? null,
          blocksWork: need?.stage === FormStage.BEFORE_WORK && !need.filed,
          state: need?.state ?? null,
        }
      : null,
    jobForms: { required: needed.length, submitted: needed.filter((form) => form.filed).length },
  };
}
