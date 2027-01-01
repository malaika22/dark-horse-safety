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
  /** "" when there is nothing on file. */
  value: string;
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
  'emergency_contact_phone',
  'card_last4',
] as const;
type EditableKey = (typeof EDITABLE)[number];

/** Employee profile inputs that are restricted data: they live only in the encrypted edits row, never in Employee columns. */
export const PROFILE_FIELDS = {
  phone: 'personal_phone',
  homeAddress: 'address',
  dateOfBirth: 'birth_date',
  emergencyContactPhone: 'emergency_contact_phone',
  cardLast4: 'card_last4',
  payRate: 'pay_rate',
} as const satisfies Record<string, EditableKey>;
export type ProfileField = keyof typeof PROFILE_FIELDS;

/** The restricted inputs of a create/update body, as edits keys (null and "" clear the edit). */
export function profileEdits(body: Partial<Record<ProfileField, unknown>>) {
  const out: Partial<Record<EditableKey, string>> = {};
  for (const [field, key] of Object.entries(PROFILE_FIELDS)) {
    const raw = body[field as ProfileField];
    if (raw === undefined) continue;
    out[key] = raw == null ? '' : String(raw as string | number);
  }
  return out;
}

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
 * Hourly pay rates by employee code, read from the encrypted edits rows (typed rate first, then the rate from the
 * latest check). Server-side only, for admin-only pay maths; never send the result to a non-admin.
 */
export async function payRatesByCode(
  prisma: Pick<PrismaService, 'restrictedRecord'>,
  codes: string[],
): Promise<Map<string, number>> {
  return (await payRates(prisma, codes)).rates;
}

/**
 * The same rates in one query, plus `unreadable`: how many of these people have a sealed row this server cannot
 * open (no key, or sealed with another key). A total worked out while that is not 0 is not the whole total.
 */
export async function payRates(
  prisma: Pick<PrismaService, 'restrictedRecord'>,
  codes: string[],
): Promise<{ rates: Map<string, number>; unreadable: number }> {
  const rates = new Map<string, number>();
  if (!codes.length) return { rates, unreadable: 0 };
  const key = keyFromEnv(process.env.RESTRICTED_DATA_KEY);
  const keyId = key ? keyIdOf(key) : null;
  const stored = await prisma.restrictedRecord.findMany({
    where: { dataset: EDITS_DATASET, recordKey: { in: codes } },
    select: { dataset: true, recordKey: true, keyId: true, iv: true, tag: true, data: true },
  });
  let unreadable = 0;
  for (const row of stored) {
    if (!key || row.keyId !== keyId) {
      unreadable += 1;
      continue;
    }
    const edits = decryptRow(key, row);
    const rate = Number(
      (text(edits.pay_rate) || text(edits.pay_rate_from_checks)).replace(/[$,\s]/g, ''),
    );
    if (Number.isFinite(rate) && rate > 0) rates.set(row.recordKey, rate);
  }
  return { rates, unreadable };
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
    if (key === 'card_last4' && value && !/^\d{4}$/.test(value))
      throw new BadRequestException('Card takes the last 4 digits only');
    // Payroll reads it as a number, so "$28.50 / HR" is kept as "$28.50" and words are refused.
    if (key === 'pay_rate' && value) {
      const rate = /^(\$?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(?:(?:\/|per)?\s*(?:hr|hour))?\.?$/i.exec(value);
      if (!rate) throw new BadRequestException('Pay rate takes an amount, like 28.50');
      out.pay_rate = rate[1];
      continue;
    }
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

  /** The restricted fields of one employee, with the admin edits row. */
  private fields(rows: (dataset: string) => Row[]) {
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

    const field = (key: EditableKey, label: string, delivered: string) => ({
      key,
      label,
      value: value(key, delivered),
    });
    const fields: RestrictedField[] = [
      // Only ever the last 4 of an SSN or card number: that is all the client gave.
      {
        key: 'ssn_last4',
        label: 'SSN (last 4)',
        value: last4(value('ssn_last4', ssnLast4)),
      },
      field('personal_phone', 'Personal Phone', text(directory.personal_phone)),
      field('address', 'Home Address', address),
      field('birth_date', 'Birth Date', birthDate),
      field(
        'employee_number',
        'Employee Number',
        text(directory.employee_number),
      ),
      field('pay_structure', 'Pay Structure', text(directory.pay_structure)),
      field('pay_rate', 'Pay Rate (Directory)', text(directory.pay_rate)),
      {
        key: null,
        label: 'Latest Pay Rate (ADP)',
        value: rate
          ? `${text(rate.pay_rate)} · ${text(rate.earning_label)} · ${text(rate.check_date).slice(0, 10)}`
          : '',
      },
      field('emergency_contact_phone', 'Emergency Contact Phone', ''),
      {
        key: 'card_last4',
        label: 'Card (last 4)',
        value: last4(value('card_last4', '')),
      },
      // Pay rate the earlier loader worked out from the latest check (regular pay / regular hours), kept encrypted.
      {
        key: null,
        label: 'Pay Rate (Latest Check)',
        value: text(edits.pay_rate_from_checks),
      },
      ...cards.map((card, index) => ({
        key: null,
        label:
          cards.length > 1
            ? `Company Card ${index + 1} (last 4)`
            : 'Company Card (last 4)',
        value: card,
      })),
    ];
    return { fields, edits };
  }

  /** The emergency phone on file, for the employee's own phone app; null when there is none. */
  async emergencyPhone(employeeId: string) {
    const { rows } = await this.load(employeeId);
    return (
      text((rows(EDITS_DATASET)[0] ?? {}).emergency_contact_phone) || null
    );
  }

  /** Throws unless the actor may write restricted fields now (an admin, with the key set on the server). */
  async assertCanEdit(actor: AuthUser) {
    if (!(await isAdmin(this.prisma, actor.id)))
      throw new ForbiddenException('Only admins can edit restricted fields');
    if (!keyFromEnv(process.env.RESTRICTED_DATA_KEY))
      throw new BadRequestException(
        'Restricted data key is not set on the server',
      );
  }

  /** Admins only: the full values. Reading them is not logged; changing them is. */
  async forEmployee(employeeId: string, actor: AuthUser) {
    if (!(await isAdmin(this.prisma, actor.id)))
      throw new ForbiddenException('Only admins can see these fields');
    const { key, unreadable, rows } = await this.load(employeeId);
    if (!key)
      return {
        data: {
          available: false,
          reason: 'Not available: the data key is not set on the server',
          edited: [] as string[],
          fields: [] as RestrictedField[],
        },
      };
    const { fields, edits } = this.fields(rows);
    return {
      data: {
        available: true,
        reason: unreadable
          ? `Not available: ${unreadable} rows were locked with another key`
          : '',
        edited: EDITABLE.filter((field) => text(edits[field])),
        fields,
      },
    };
  }

  /**
   * Admin only. Saves the changed fields over the delivered values; an empty value goes back to the delivered one, and
   * so does the delivered value itself: the edits row never holds a copy of what the client gave.
   */
  async update(employeeId: string, actor: AuthUser, input: unknown) {
    if (!(await isAdmin(this.prisma, actor.id)))
      throw new ForbiddenException('Only admins can edit restricted fields');
    const changes = cleanEdits(input);
    const { rows } = await this.load(employeeId);
    const delivered = this.fields((dataset) =>
      dataset === EDITS_DATASET ? [] : rows(dataset),
    ).fields;
    for (const field of delivered)
      if (field.key && field.value && changes[field.key] === field.value)
        changes[field.key] = '';
    const { employee } = await this.seal(employeeId, changes);
    // Field names only; the values never go into the log.
    await this.audit(
      actor,
      'RESTRICTED FIELDS EDITED',
      employee.code,
      Object.keys(changes).join(', ').toUpperCase(),
    );
    return this.forEmployee(employeeId, actor);
  }

  /** An employee's own emergency phone from the mobile app: sealed into the edits row, never a plain column. */
  async selfEdit(employeeId: string, actor: AuthUser, emergencyPhone: string) {
    const { employee } = await this.seal(employeeId, {
      emergency_contact_phone: emergencyPhone.trim(),
    });
    await this.audit(actor, 'RESTRICTED FIELDS EDITED (SELF)', employee.code, 'EMERGENCY_CONTACT_PHONE');
  }

  /** Merges changes into the employee's encrypted edits row; an empty value removes the field. */
  private async seal(employeeId: string, changes: Record<string, string>) {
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
    return { employee };
  }

  /** Pay rate and payment method per check date. Callers must be admins. */
  async payCheckExtras(employeeId: string) {
    const { key, rows } = await this.load(employeeId);
    const extras = new Map<string, { payRates: string; payment: string }>();
    if (!key) return extras;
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
      entry(date).payRates = [...new Set(list)].join(' · ');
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
      if (payment && !entry(date).payment) entry(date).payment = payment;
    }
    return extras;
  }
}
