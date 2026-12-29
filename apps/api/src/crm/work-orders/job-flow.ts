import { CloseoutStatus, CrmRecordStatus, DispatchAssignmentStatus, Prisma } from '@prisma/client';
import type { JobLabel } from '../common/job-label';

/** The stored statuses a work order uses. ARCHIVED is a cancelled job. PENDING is older data, treated as a draft. */
export const JOB_STATUSES = ['DRAFT', 'PENDING', 'OPEN', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETE', 'ARCHIVED'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export type JobMove = 'READY' | 'ACCEPT' | 'START' | 'CLOSEOUT_SENT' | 'HOLD' | 'RELEASE' | 'CANCEL' | 'COMPLETE';
export type JobActor = 'MANAGER' | 'TECHNICIAN';

const BEFORE_WORK: JobStatus[] = ['DRAFT', 'PENDING', 'OPEN'];
const UNFINISHED: JobStatus[] = [...BEFORE_WORK, 'IN_PROGRESS'];

type Rule = {
  from: JobStatus[];
  /** SAME: the step is recorded, the stored status stays. BEFORE_HOLD: the status the job had when it was held. */
  to: JobStatus | 'SAME' | 'BEFORE_HOLD';
  by: JobActor[];
  /** What starts it. */
  trigger: string;
  /** Checked besides the status, by the caller named here. */
  condition: string;
  reasonRequired: boolean;
  /** RecordEvent.action. */
  history: string;
  /** "… so it can't be <refused>." */
  refused: string;
};

/**
 * Every move a work order can make. A pair that is not here is refused with 409.
 * Nothing leaves COMPLETE or ARCHIVED: reopening waits for the client's answer.
 * A client record (common/client-record) never moves at all.
 */
export const JOB_MOVES: Record<JobMove, Rule> = {
  READY: {
    from: ['DRAFT', 'PENDING'], to: 'OPEN', by: ['MANAGER'],
    trigger: 'PATCH /crm/work-orders/:id { status: OPEN }, "Ready to dispatch"',
    condition: 'none', reasonRequired: false, history: 'STATUS', refused: 'made ready to dispatch',
  },
  ACCEPT: {
    from: UNFINISHED, to: 'SAME', by: ['TECHNICIAN'],
    trigger: 'phone: POST /mobile/v1/jobs/:id/accept',
    condition: 'the assignment is POSTED (mobile-jobs)', reasonRequired: false, history: 'ACCEPT', refused: 'accepted',
  },
  START: {
    from: BEFORE_WORK, to: 'IN_PROGRESS', by: ['TECHNICIAN', 'MANAGER'],
    trigger: 'phone: first clock-in on the job; office: PATCH { status: IN_PROGRESS }',
    condition: 'the technician is on the job (mobile-clock); later clock-ins change nothing', reasonRequired: false, history: 'START', refused: 'started',
  },
  CLOSEOUT_SENT: {
    from: UNFINISHED, to: 'IN_PROGRESS', by: ['TECHNICIAN'],
    trigger: 'phone: POST /mobile/v1/jobs/:id/closeout',
    condition: 'the closeout has no blocking item (mobile-jobs)', reasonRequired: false, history: 'CLOSEOUT_SENT', refused: 'closed out',
  },
  HOLD: {
    from: UNFINISHED, to: 'ON_HOLD', by: ['MANAGER'],
    trigger: 'POST /crm/work-orders/:id/hold',
    condition: 'none', reasonRequired: true, history: 'HOLD', refused: 'put on hold',
  },
  RELEASE: {
    from: ['ON_HOLD'], to: 'BEFORE_HOLD', by: ['MANAGER'],
    trigger: 'POST /crm/work-orders/:id/release',
    condition: 'none', reasonRequired: false, history: 'RELEASE', refused: 'released',
  },
  CANCEL: {
    from: [...UNFINISHED, 'ON_HOLD'], to: 'ARCHIVED', by: ['MANAGER'],
    trigger: 'POST /crm/work-orders/:id/cancel',
    condition: 'no ticket is submitted or approved (cancelPreview)', reasonRequired: true, history: 'CANCEL', refused: 'cancelled',
  },
  COMPLETE: {
    from: ['OPEN', 'IN_PROGRESS'], to: 'COMPLETE', by: ['MANAGER'],
    trigger: 'PATCH /crm/work-orders/:id { status: COMPLETE }, "Approve"',
    condition: 'forms are filed (work-orders.service update)', reasonRequired: false, history: 'COMPLETE', refused: 'approved',
  },
};

/** The office's PATCH names a status; this is the move it means. */
export const MOVE_TO: Partial<Record<JobStatus, JobMove>> = { OPEN: 'READY', IN_PROGRESS: 'START', COMPLETE: 'COMPLETE' };

const STATE_WORDS: Record<JobStatus, string> = {
  DRAFT: 'a draft', PENDING: 'a draft', OPEN: 'open', IN_PROGRESS: 'in progress', ON_HOLD: 'on hold', COMPLETE: 'complete', ARCHIVED: 'cancelled',
};

export const isJobStatus = (value: string): value is JobStatus => (JOB_STATUSES as readonly string[]).includes(value);

/** Where the move leads from this status, or why not, in words a technician can read on the phone. */
export function judgeMove(code: string, status: string, move: JobMove): { ok: true; to: Rule['to'] } | { ok: false; message: string } {
  const rule = JOB_MOVES[move];
  if (isJobStatus(status) && rule.from.includes(status)) return { ok: true, to: rule.to };
  const state = isJobStatus(status) ? STATE_WORDS[status] : status.toLowerCase().replace(/_/g, ' ');
  const hint = status === 'ON_HOLD' && move !== 'HOLD' ? ' The office has to release it first.' : '';
  return { ok: false, message: `${code} is ${move === 'HOLD' && status === 'ON_HOLD' ? 'already on hold' : state}, so it can't be ${rule.refused}.${hint}` };
}

// ── The status people see ──

/** A closeout the office has in hand: sent and not returned, or accepted while the job is still open. */
const WAITING: CloseoutStatus[] = [CloseoutStatus.PENDING, CloseoutStatus.HELD, CloseoutStatus.ACCEPTED];

/**
 * Scheduled and Waiting for review are worked out, never stored, so they can't disagree with the records behind them.
 * NO_PAPERWORK and, for a client job, SCHEDULED are the display labels of common/job-label.
 */
export type ShownStatus = JobStatus | 'SCHEDULED' | 'WAITING_REVIEW' | JobLabel;
export const SHOWN_ONLY = ['SCHEDULED', 'WAITING_REVIEW'] as const;

export type FlowFacts = {
  status: string;
  jobLabel?: JobLabel | null;
  /** The status of each assignment that is not cancelled. */
  assignments: string[];
  /** The newest closeout. */
  closeout: string | null;
};

export function shownStatus(job: FlowFacts): string {
  if (job.jobLabel) return job.jobLabel;
  if (job.status !== 'OPEN' && job.status !== 'IN_PROGRESS') return job.status;
  if (job.closeout && WAITING.includes(job.closeout as CloseoutStatus)) return 'WAITING_REVIEW';
  if (job.status === 'OPEN' && job.assignments.includes('ACCEPTED')) return 'SCHEDULED';
  return job.status;
}

/** The jobs with that shown status, as a filter. The same rule as shownStatus(); job-flow.spec holds them together. */
export function shownStatusWhere(shown: string): Prisma.WorkOrderWhereInput {
  const waiting = { closeoutReviews: { some: { status: { in: WAITING } } } };
  const accepted = { dispatchAssignments: { some: { status: DispatchAssignmentStatus.ACCEPTED } } };
  if (shown === 'WAITING_REVIEW') return { status: { in: [CrmRecordStatus.OPEN, CrmRecordStatus.IN_PROGRESS] }, ...waiting };
  if (shown === 'SCHEDULED') return { status: CrmRecordStatus.OPEN, ...accepted, NOT: waiting };
  if (shown === 'OPEN') return { status: CrmRecordStatus.OPEN, NOT: [waiting, accepted] };
  if (shown === 'IN_PROGRESS') return { status: CrmRecordStatus.IN_PROGRESS, NOT: waiting };
  return { status: shown as CrmRecordStatus };
}

// ── What happens next ──

export type NextStep = {
  /** Who has to act. */
  by: 'OFFICE' | 'TECHNICIAN';
  text: string;
  /** Where the office does it. */
  href: string | null;
};

/** One line: who does what next. Null for a finished, cancelled or client job. */
export function nextStep(
  job: FlowFacts & {
    clientRecord: boolean;
    closeoutId: string | null;
    /** Tickets that are not cancelled. */
    tickets: Array<{ id: string; status: string }>;
    formsDone: boolean;
  },
): NextStep | null {
  const office = (text: string, href: string | null = null): NextStep => ({ by: 'OFFICE', text, href });
  const technician = (text: string): NextStep => ({ by: 'TECHNICIAN', text, href: null });
  if (job.clientRecord) return null;
  const has = (status: DispatchAssignmentStatus) => job.assignments.includes(status);
  switch (shownStatus({ ...job, jobLabel: null })) {
    case 'DRAFT':
    case 'PENDING':
      return office('Mark the job ready to dispatch');
    case 'OPEN':
      if (has('POSTED')) return technician('The technician accepts the job on the phone');
      if (has('TO_DISPATCH')) return office('Post the job to the technician’s phone', '/operations/dispatch');
      if (has('DECLINED')) return office('The technician declined: assign someone else', '/operations/dispatch');
      return office(job.assignments.length ? 'Fix the dispatch problem, then post the job' : 'Assign a technician', '/operations/dispatch');
    case 'SCHEDULED':
      return technician('The technician starts the job by clocking in on it');
    case 'IN_PROGRESS':
      return technician(job.closeout === 'RETURNED' ? 'The technician corrects the returned closeout and sends it again' : 'The technician finishes the work and sends the closeout');
    case 'WAITING_REVIEW': {
      if (job.closeout !== 'ACCEPTED') return office('Review the closeout', job.closeoutId ? `/hr/closeout-review?status=${job.closeout}&id=${job.closeoutId}` : null);
      const returned = job.tickets.find((ticket) => ticket.status === 'RETURNED');
      if (returned) return technician('The technician corrects the returned sales ticket');
      const open = job.tickets.find((ticket) => ticket.status === 'SUBMITTED' || ticket.status === 'UNDER_REVIEW');
      if (open) return office('Approve the sales ticket', `/operations/sales-tickets/${open.id}`);
      if (!job.formsDone) return technician('The technician files the missing forms');
      return office('Approve the job');
    }
    case 'ON_HOLD':
      return office('Release the job to continue');
    default:
      return null;
  }
}
