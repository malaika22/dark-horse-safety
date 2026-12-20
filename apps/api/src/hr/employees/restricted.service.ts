import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isAdmin } from '../../auth/guards/admin.guard';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { actorLabel } from '../../safety/records/safety-input';

type Stored = {
  dataset: string;
  recordKey: string;
  keyId: string;
  iv: Uint8Array;
  tag: Uint8Array;
  data: Uint8Array;
};
type Row = Record<string, unknown>;
export type RestrictedField = {
  key: string | null;
  label: string;
  value: string;
  masked: boolean;
};

/** Admin edits live in their own encrypted row per employee code (stable across a reset), so the client's delivered values are never overwritten. */
export const EDITS_DATASET = 'app.employee_edits';
/** Fields an admin can change. SSN only ever holds its last 4. */
export const EDITABLE = [
  'ssn_last4',
  'personal_phone',
  'address',
  'birth_date',
  'employee_number',
  'pay_structure',
  'pay_rate',
] as const;
type EditableKey = (typeof EDITABLE)[number];

/** Same scheme as scripts/load-restricted-supplement.cjs: AES-256-GCM with "dataset|recordKey" as associated data. */
export function decryptRow(key: Buffer, row: Stored): Row {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(row.iv));
  decipher.setAAD(Buffer.from(`${row.dataset}|${row.recordKey}`));
  decipher.setAuthTag(Buffer.from(row.tag));
  return JSON.parse(
    Buffer.concat([
      decipher.update(Buffer.from(row.data)),
      decipher.final(),
    ]).toString('utf8'),
  ) as Row;
}

export function encryptRow(
  key: Buffer,
  dataset: string,
  recordKey: string,
  value: Row,
) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`${dataset}|${recordKey}`));
  const data = Buffer.concat([
    cipher.update(JSON.stringify(value), 'utf8'),
    cipher.final(),
  ]);
  return { keyId: keyIdOf(key), iv, tag: cipher.getAuthTag(), data };
}

export function keyFromEnv(value: string | undefined): Buffer | null {
  const key = Buffer.from(value ?? '', 'base64');
  return key.length === 32 ? key : null;
}

export function keyIdOf(key: Buffer) {
  return createHash('sha256').update(key).digest('hex').slice(0, 16);
}

const text = (value: unknown) =>
  typeof value === 'string'
    ? value.trim()
    : typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : '';
const last4 = (value: string) => value.replace(/\D/g, '').slice(-4);

/**
 * Masked by default: numbers show their last 4, everything else is hidden. An admin who asks to reveal sees the
 * values as delivered (SSN and card are only ever stored as their last 4).
 */
export function present(
  label: string,
  value: string,
  kind: 'last4' | 'hidden' | 'stored-last4',
  reveal: boolean,
  key: string | null = null,
): RestrictedField {
  if (!value) return { key, label, value: '—', masked: false };
  if (kind === 'stored-last4')
    return { key, label, value: `•••• ${last4(value)}`, masked: true };
  if (reveal) return { key, label, value, masked: false };
  if (kind === 'last4' && last4(value))
    return { key, label, value: `•••• ${last4(value)}`, masked: true };
  return { key, label, value: '••••••', masked: true };
}

/** Checks an admin edit: only known fields, plain text, SSN as exactly 4 digits. An empty value removes the edit. */
export function cleanEdits(
  input: unknown,
): Partial<Record<EditableKey, string>> {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new BadRequestException('Send the fields to change');
  const out: Partial<Record<EditableKey, string>> = {};
  for (const [key, raw] of Object.entries(input)) {
    if (!(EDITABLE as readonly string[]).includes(key))
      throw new BadRequestException(`${key} cannot be edited`);
    if (typeof raw !== 'string' || raw.length > 200)
      throw new BadRequestException(`${key} must be text up to 200 characters`);
    const value = raw.trim();
    if (key === 'ssn_last4' && value && !/^\d{4}$/.test(value))
      throw new BadRequestException('SSN takes the last 4 digits only');
    out[key as EditableKey] = value;
  }
  return out;
}

function latest(rows: Row[], dateField: string) {
  return [...rows].sort((a, b) =>
    text(b[dateField]).localeCompare(text(a[dateField])),
  )[0];
}

function mostCommon(values: string[]) {
  const counts = new Map<string, number>();
  for (const value of values.filter(Boolean))
    counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

@Injectable()
export class RestrictedService {
  constructor(private readonly prisma: PrismaService) {}

  /** Decrypts every restricted row for one employee (matched on the payroll name) plus the admin edits. */
  private async load(employeeId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { code: true, displayName: true },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    const key = keyFromEnv(process.env.RESTRICTED_DATA_KEY);
    if (!key)
      return {
        employee,
        key: null,
        unreadable: 0,
        rows: (dataset: string) => new Map<string, Row[]>().get(dataset) ?? [],
      };
    const stored = await this.prisma.restrictedRecord.findMany({
      where: {
        OR: [
          {
            personKey: {
              equals: employee.displayName?.trim() ?? '',
              mode: 'insensitive',
            },
            NOT: { dataset: EDITS_DATASET },
          },
          { dataset: EDITS_DATASET, recordKey: employee.code },
        ],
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
    const keyId = keyIdOf(key);
    const by = new Map<string, Row[]>();
    for (const row of stored) {
      if (row.keyId !== keyId) continue;
      const list = by.get(row.dataset) ?? [];
      list.push(decryptRow(key, row));
      by.set(row.dataset, list);
    }
    return {
      employee,
      key,
      unreadable: stored.filter((row) => row.keyId !== keyId).length,
      rows: (dataset: string) => by.get(dataset) ?? [],
    };
  }

  private async audit(
    actor: AuthUser,
    action: string,
    employeeCode: string,
    detail: string,
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: actor.id },
      select: { firstName: true, lastName: true },
    });
    await this.prisma.accessAuditEvent.create({
      data: {
        actor: actorLabel(user?.firstName, user?.lastName, actor.email),
        action,
        target: `EMPLOYEE ${employeeCode}`,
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

  async forEmployee(
    employeeId: string,
    actor: AuthUser,
    reveal: boolean,
    logReveal = true,
  ) {
    const canReveal = await isAdmin(this.prisma, actor.id);
    if (reveal && !canReveal)
      throw new ForbiddenException('Only admins can reveal restricted fields');
    const { employee, key, unreadable, rows } = await this.load(employeeId);
    if (!key)
      return {
        data: {
          available: false,
          reason: 'RESTRICTED DATA KEY IS NOT SET ON THE SERVER',
          canReveal,
          revealed: false,
          edited: [] as string[],
          fields: [] as RestrictedField[],
        },
      };
    if (reveal && logReveal)
      await this.audit(
        actor,
        'RESTRICTED FIELDS REVEALED',
        employee.code,
        'EMPLOYEE DETAIL',
      );

    const directory = rows('employee_pii.directory')[0] ?? {};
    const edits = rows(EDITS_DATASET)[0] ?? {};
    const value = (field: EditableKey, delivered: string) =>
      field in edits ? text(edits[field]) : delivered;
    const ssn = latest(
      rows('employee_ssn_bank.adp_ssn_and_payment').filter((row) =>
        text(row.ssn_last4),
      ),
      'check_date',
    );
    const rate = latest(
      rows('employee_pii.adp_pay_rates_by_check').filter((row) =>
        text(row.pay_rate),
      ),
      'check_date',
    );
    const address = [
      text(directory.address_1),
      text(directory.address_2),
      [text(directory.city), text(directory.state), text(directory.zipcode)]
        .filter(Boolean)
        .join(' '),
    ]
      .filter(Boolean)
      .join(', ');
    const birthDate =
      text(directory.birth_date) ||
      mostCommon(
        rows('employee_pii.form_ids_and_birth_dates').map((row) =>
          text(row.date_of_birth),
        ),
      );
    const cards = [
      ...new Set(
        rows('payment_details.payment_details')
          .map((row) => last4(text(row.card_last4)))
          .filter(Boolean),
      ),
    ];
    const ssnLast4 =
      text(ssn?.ssn_last4) ||
      text(
        rows('employee_ssn_bank.visual_acuity_ssn_last4').find((row) =>
          text(row.ssn_last4),
        )?.ssn_last4,
      );

    const fields: RestrictedField[] = [
      present(
        'SSN',
        value('ssn_last4', ssnLast4),
        'stored-last4',
        reveal,
        'ssn_last4',
      ),
      present(
        'Personal Phone',
        value('personal_phone', text(directory.personal_phone)),
        'last4',
        reveal,
        'personal_phone',
      ),
      present(
        'Home Address',
        value('address', address),
        'hidden',
        reveal,
        'address',
      ),
      present(
        'Birth Date',
        value('birth_date', birthDate),
        'hidden',
        reveal,
        'birth_date',
      ),
      present(
        'Employee Number',
        value('employee_number', text(directory.employee_number)),
        'last4',
        reveal,
        'employee_number',
      ),
      present(
        'Pay Structure',
        value('pay_structure', text(directory.pay_structure)),
        'hidden',
        reveal,
        'pay_structure',
      ),
      present(
        'Pay Rate (Directory)',
        value('pay_rate', text(directory.pay_rate)),
        'hidden',
        reveal,
        'pay_rate',
      ),
      present(
        'Latest Pay Rate (ADP)',
        rate
          ? `${text(rate.pay_rate)} · ${text(rate.earning_label)} · ${text(rate.check_date).slice(0, 10)}`
          : '',
        'hidden',
        reveal,
      ),
      ...cards.map((card, index) =>
        present(
          cards.length > 1 ? `Company Card ${index + 1}` : 'Company Card',
          card,
          'stored-last4',
          reveal,
        ),
      ),
    ];
    return {
      data: {
        available: true,
        reason: unreadable
          ? `${unreadable} ROWS WERE ENCRYPTED WITH A DIFFERENT KEY`
          : '',
        canReveal,
        revealed: reveal,
        edited: Object.keys(edits).filter((field) => text(edits[field])),
        fields,
      },
    };
  }

  /** Admin only. Saves the changed fields over the delivered values; an empty value goes back to the delivered one. */
  async update(employeeId: string, actor: AuthUser, input: unknown) {
    if (!(await isAdmin(this.prisma, actor.id)))
      throw new ForbiddenException('Only admins can edit restricted fields');
    const changes = cleanEdits(input);
    const { employee, key, rows } = await this.load(employeeId);
    if (!key)
      throw new BadRequestException(
        'Restricted data key is not set on the server',
      );
    const merged: Row = { ...(rows(EDITS_DATASET)[0] ?? {}) };
    for (const [field, value] of Object.entries(changes)) {
      if (value) merged[field] = value;
      else delete merged[field];
    }
    const sealed = encryptRow(key, EDITS_DATASET, employee.code, merged);
    await this.prisma.restrictedRecord.upsert({
      where: {
        dataset_recordKey: { dataset: EDITS_DATASET, recordKey: employee.code },
      },
      create: {
        dataset: EDITS_DATASET,
        recordKey: employee.code,
        personKey: employee.displayName,
        ...sealed,
      },
      update: { personKey: employee.displayName, ...sealed },
    });
    // Field names only; the values never go into the log.
    await this.audit(
      actor,
      'RESTRICTED FIELDS EDITED',
      employee.code,
      Object.keys(changes).join(', ').toUpperCase(),
    );
    return this.forEmployee(employeeId, actor, true, false);
  }

  /** Pay rate and payment method per check date, masked unless an admin reveals them. Callers must be admins. */
  async payCheckExtras(employeeId: string, actor: AuthUser, reveal: boolean) {
    const { employee, key, rows } = await this.load(employeeId);
    const extras = new Map<string, { payRates: string; payment: string }>();
    if (!key) return extras;
    if (reveal)
      await this.audit(
        actor,
        'RESTRICTED FIELDS REVEALED',
        employee.code,
        'PAY CHECKS',
      );
    const day = (value: unknown) => text(value).slice(0, 10);
    const entry = (date: string) => {
      let found = extras.get(date);
      if (!found) extras.set(date, (found = { payRates: '', payment: '' }));
      return found;
    };
    const rates = new Map<string, string[]>();
    for (const row of rows('employee_pii.adp_pay_rates_by_check')) {
      if (!text(row.pay_rate)) continue;
      const list = rates.get(day(row.check_date)) ?? [];
      list.push(`${text(row.pay_rate)} ${text(row.earning_label)}`.trim());
      rates.set(day(row.check_date), list);
    }
    for (const [date, list] of rates)
      entry(date).payRates = present(
        'Pay Rate',
        [...new Set(list)].join(' · '),
        'hidden',
        reveal,
      ).value;
    const payments = [
      ...rows('employee_ssn_bank.adp_ssn_and_payment').map((row) => [
        day(row.check_date),
        [text(row.payment_mode), text(row.payment_details)]
          .filter(Boolean)
          .join(' '),
      ]),
      ...rows('employee_ssn_bank.payroll_summary_payment_details').map(
        (row) => [day(row.check_date), text(row.payment_details_or_check_no)],
      ),
    ];
    for (const [date, payment] of payments) {
      if (payment && !entry(date).payment)
        entry(date).payment = present(
          'Payment',
          payment,
          'hidden',
          reveal,
        ).value;
    }
    return extras;
  }
}
