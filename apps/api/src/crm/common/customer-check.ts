import { ForbiddenException } from '@nestjs/common';
import { CrmRecordStatus, type Customer, type Prisma } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import type { RecordEventsService } from '../../common/services/record-events.service';
import { yardTodayYmd } from '../../common/utils/yard-time.util';

/** What the check reads from a customer. */
export const CUSTOMER_FACTS = { name: true, status: true, msaOnFile: true, msaExpiry: true, archivedAt: true } satisfies Prisma.CustomerSelect;
type Facts = Pick<Customer, keyof typeof CUSTOMER_FACTS>;

export type CustomerCheck = {
  key: 'msa' | 'customer';
  label: string;
  ok: boolean;
  /** Not ok, and a manager's reason is needed to go on. Something the office never filled in is only a warning. */
  stops: boolean;
  detail: string;
};

// A date without a time: read in UTC, or it shows the day before.
const dayText = (date: Date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).replace(',', '');

/** May a job be made for this customer? Asked for a job from a quote, a job made directly, and a job given another customer. */
export function customerChecks(customer: Facts): CustomerCheck[] {
  const { msaExpiry, msaOnFile, archivedAt, status } = customer;
  const expired = Boolean(msaExpiry && msaExpiry.getTime() < Date.parse(`${yardTodayYmd()}T00:00:00.000Z`));
  const active = status === CrmRecordStatus.ACTIVE && !archivedAt;
  return [
    {
      key: 'msa',
      label: 'MSA Status',
      ok: !expired && (msaOnFile || Boolean(msaExpiry)),
      // Never recorded is not the same as run out: no customer in the client's data has an MSA on file.
      stops: expired,
      detail: msaExpiry ? `${expired ? 'Expired' : 'Valid through'} ${dayText(msaExpiry)}` : msaOnFile ? 'On file' : 'Not on file',
    },
    {
      key: 'customer',
      label: 'Customer Status',
      ok: active,
      stops: Boolean(archivedAt) || status === CrmRecordStatus.INACTIVE,
      detail: active ? 'Active' : archivedAt ? 'Archived' : String(status),
    },
  ];
}

/** "The customer's MSA expired Jan 1 2026." */
export const customerWords = ({ key, detail }: Pick<CustomerCheck, 'key' | 'detail'>) =>
  key === 'msa' ? `The customer's MSA ${detail === 'Not on file' ? 'is not on file' : `${detail[0].toLowerCase()}${detail.slice(1)}`}.` : `The customer is ${detail.toLowerCase()}.`;

/** For a form, before anything is saved: what needs a reason, and what is only worth knowing. */
export function customerNotes(customer: Facts) {
  const say = (checks: CustomerCheck[]) => checks.map(customerWords).join(' ') || null;
  const wrong = customerChecks(customer).filter((check) => !check.ok);
  return { stop: say(wrong.filter((check) => check.stops)), warning: say(wrong.filter((check) => !check.stops)) };
}

export type PassedCustomer = { text: string; blocks: string[]; reason: string };

/** Refuses a job for a customer that stops it, unless a manager wrote why it goes ahead. Gives back what the reason let past. */
export function allowCustomer(customer: Facts, overrideReason: string | undefined, user: AuthUser): PassedCustomer | null {
  const stops = customerChecks(customer).filter((check) => check.stops);
  if (!stops.length) return null;
  const text = stops.map(customerWords).join(' ');
  const reason = overrideReason?.trim();
  if (!reason) throw new ForbiddenException({ code: 'CUSTOMER_BLOCKED', message: `${text} Write down why the job goes ahead anyway.` });
  if (user.role !== 'ADMIN' && user.role !== 'SUPERVISOR') throw new ForbiddenException({ code: 'OVERRIDE_FORBIDDEN', message: 'Only an admin or a supervisor can go ahead anyway.' });
  return { text, reason, blocks: stops.map(({ key }) => `CUSTOMER:${key.toUpperCase()}`) };
}

/** One line in the job's history, and so in the Override Log. In the transaction that saves the job. */
export async function notePassedCustomer(
  events: RecordEventsService,
  tx: Prisma.TransactionClient,
  { workOrderId, customerId, passed, user }: { workOrderId: string; customerId: string; passed: PassedCustomer | null; user: AuthUser },
) {
  if (!passed) return;
  await events.record(tx, { type: 'WORK_ORDER', id: workOrderId, action: 'OVERRIDE', old: { conflict: passed.text }, new: { customerId, blocks: passed.blocks }, reason: passed.reason, user });
}
