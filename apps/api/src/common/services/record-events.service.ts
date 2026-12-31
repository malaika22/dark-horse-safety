import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { sessionUser } from '../../auth/session-user';
import { PrismaService } from '../../prisma/prisma.service';
import { actorLabel } from '../../safety/records/safety-input';
import type { AuthUser } from '../decorators/current-user.decorator';
import { paginate, parsePage } from '../utils/pagination.util';

/** The record types that keep a history, and who may read it. */
const READERS = {
  WORK_ORDER: ['ADMIN', 'SUPERVISOR', 'OPERATOR'],
  /** A dispatch rule let past for this person; the record id is the employee's. It can name time off, so as the login's. */
  EMPLOYEE: ['ADMIN'],
  /** A dispatch rule let past for this truck; the record id is its fleet name. */
  TRUCK: ['ADMIN', 'SUPERVISOR', 'OPERATOR'],
  /** A calibration recorded in the app: a failed result a manager passed. */
  CALIBRATION: ['ADMIN', 'SUPERVISOR', 'OPERATOR'],
  /** The employee's login; the record id is the employee's. */
  EMPLOYEE_ACCESS: ['ADMIN'],
  /** A login with no employee; the record id is the user's. */
  LOGIN: ['ADMIN'],
  /** A form filed in the app without a job; the review of a job's form is in the job's history. */
  FORM: ['ADMIN', 'SUPERVISOR', 'OPERATOR'],
  /** A quote: became a job, and jobs linked to it and taken off by hand. */
  QUOTE: ['ADMIN', 'SUPERVISOR', 'OPERATOR'],
  /** A customer, a contact and a site (CRM → Accounts): added, changed, archived. */
  CUSTOMER: ['ADMIN', 'SUPERVISOR', 'OPERATOR'],
  CONTACT: ['ADMIN', 'SUPERVISOR', 'OPERATOR'],
  LOCATION: ['ADMIN', 'SUPERVISOR', 'OPERATOR'],
  /** A recurring series: started, changed, paused, resumed, ended, and the work orders it made. */
  RECURRING_SERIES: ['ADMIN', 'SUPERVISOR', 'OPERATOR'],
  /** A required-form rule (CRM → Required Forms). */
  FORM_RULE: ['ADMIN', 'SUPERVISOR', 'OPERATOR'],
  /** A company expense (Operations → Expenses): added, changed, approved, sent back. */
  EXPENSE: ['ADMIN', 'SUPERVISOR', 'OPERATOR'],
  /** An item of the price list (CRM → Price List); the record id is its id there. */
  PRICE_ITEM: ['ADMIN', 'SUPERVISOR', 'OPERATOR'],
  /** An invoice made from sales tickets: made, changed, marked as sent and undone. */
  INVOICE: ['ADMIN', 'SUPERVISOR', 'OPERATOR'],
  /** A form template (Safety → Form templates): put on the phones and taken off. */
  SAFETY_FORM: ['ADMIN', 'SUPERVISOR', 'OPERATOR'],
  /** What a technician sent (message, call for help, check-in, location access): answered and handled. */
  TECH_MESSAGE: ['ADMIN', 'SUPERVISOR'],
  /** A new home address a technician asked for: a personal detail. */
  HOME_ADDRESS_REQUEST: ['ADMIN'],
  /** A pay cycle: locked and unlocked. */
  PAY_CYCLE: ['ADMIN'],
  /** A setting of the office; the record id names the page's part ("dispatch-checks"). */
  SETTING: ['ADMIN', 'SUPERVISOR', 'OPERATOR'],
} satisfies Record<string, UserRole[]>;
export type RecordType = keyof typeof READERS;

type Fields = Record<string, unknown>;

/**
 * Restricted data: a field whose name contains one of these (case and "_" ignored) is stored as "changed", never
 * with its value. The unit test checks that it covers every field of hr/employees/restricted.service.ts.
 */
const RESTRICTED = [
  'payrate',
  'paystructure',
  'payamount',
  'grosspay',
  'netpay',
  'hourlyrate',
  'salary',
  'wage',
  'earnings',
  'deduction',
  'bonus',
  'ssn',
  'socialsecurity',
  'bank',
  'routingnumber',
  'accountnumber',
  'birth',
  'address',
  'phone',
  'card',
  'employeenumber',
];
const CHANGED = 'changed';
const MAX_TEXT = 500;

export function isRestrictedField(name: string) {
  const key = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return RESTRICTED.some((word) => key.includes(word));
}

const cap = (text: string) =>
  text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;

/** A value as stored: plain JSON, restricted fields inside it hidden, long text cut. */
function stored(value: unknown): unknown {
  if (value == null) return null;
  if (typeof value === 'string') return cap(value);
  const json = JSON.stringify(value, (key, inner: unknown) =>
    inner != null && isRestrictedField(key) ? CHANGED : inner,
  );
  return json.length > MAX_TEXT ? cap(json) : (JSON.parse(json) as unknown);
}

/** Only the fields that differ between `old` and `new`, small and without restricted values. */
export function changedFields(before: Fields = {}, after: Fields = {}) {
  const old: Fields = {};
  const next: Fields = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const [from, to] = [before[key] ?? null, after[key] ?? null];
    if (JSON.stringify(from) === JSON.stringify(to)) continue;
    const hide = isRestrictedField(key);
    if (key in before) old[key] = hide ? CHANGED : stored(from);
    if (key in after) next[key] = hide ? CHANGED : stored(to);
  }
  return { old, new: next };
}

const jsonOrNull = (fields: Fields) =>
  Object.keys(fields).length
    ? (fields as Prisma.InputJsonObject)
    : Prisma.DbNull;

@Injectable()
export class RecordEventsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Call inside the transaction that makes the change, so both are saved or neither is. */
  async record(
    tx: Prisma.TransactionClient,
    event: {
      type: RecordType;
      id: string;
      action: string;
      old?: Fields;
      new?: Fields;
      reason?: string;
      user: AuthUser;
    },
  ) {
    const user = await tx.user.findUnique({
      where: { id: event.user.id },
      select: { firstName: true, lastName: true },
    });
    const fields = changedFields(event.old, event.new);
    await tx.recordEvent.create({
      data: {
        recordType: event.type,
        recordId: event.id,
        action: event.action,
        old: jsonOrNull(fields.old),
        new: jsonOrNull(fields.new),
        reason: event.reason?.trim() ? cap(event.reason.trim()) : null,
        userId: event.user.id,
        userName: actorLabel(user?.firstName, user?.lastName, event.user.email),
      },
    });
  }

  /** One record's events, newest first. The record itself may be gone. */
  async list(
    type: string,
    id: string,
    user: AuthUser,
    query: { page?: number; pageSize?: number },
  ) {
    await this.assertCanRead(type, user);
    const { page, pageSize, skip, take } = parsePage(
      query.page,
      query.pageSize,
    );
    const where = { recordType: type, recordId: id };
    const [total, items] = await this.prisma.$transaction([
      this.prisma.recordEvent.count({ where }),
      this.prisma.recordEvent.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take,
        select: {
          id: true,
          action: true,
          old: true,
          new: true,
          reason: true,
          userName: true,
          createdAt: true,
        },
      }),
    ]);
    return { data: paginate(items, total, page, pageSize) };
  }

  private async assertCanRead(type: string, user: AuthUser) {
    if (!Object.hasOwn(READERS, type))
      throw new NotFoundException('There is no history for this record type');
    const role = (await sessionUser(this.prisma, user.id))?.role;
    const readers: UserRole[] = READERS[type as RecordType];
    if (!role || !readers.includes(role))
      throw new ForbiddenException('You cannot see the history of this record');
  }
}
