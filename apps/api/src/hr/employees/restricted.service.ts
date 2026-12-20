import { createDecipheriv, createHash } from 'crypto';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

type Stored = { dataset: string; recordKey: string; keyId: string; iv: Uint8Array; tag: Uint8Array; data: Uint8Array };
type Row = Record<string, unknown>;
export type RestrictedField = { label: string; value: string; masked: boolean };

/** Same scheme as scripts/load-restricted-supplement.cjs: AES-256-GCM with "dataset|recordKey" as associated data. */
export function decryptRow(key: Buffer, row: Stored): Row {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(row.iv));
  decipher.setAAD(Buffer.from(`${row.dataset}|${row.recordKey}`));
  decipher.setAuthTag(Buffer.from(row.tag));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(row.data)), decipher.final()]).toString('utf8')) as Row;
}

export function keyFromEnv(value: string | undefined): Buffer | null {
  const key = Buffer.from(value ?? '', 'base64');
  return key.length === 32 ? key : null;
}

export function keyIdOf(key: Buffer) {
  return createHash('sha256').update(key).digest('hex').slice(0, 16);
}

const text = (value: unknown) => (value == null ? '' : String(value).trim());
const last4 = (value: string) => value.replace(/\D/g, '').slice(-4);

/**
 * Masked by default: numbers show their last 4, everything else is hidden. An admin who asks to reveal sees the
 * values as delivered (SSN and card are only ever stored as their last 4).
 */
export function present(label: string, value: string, kind: 'last4' | 'hidden' | 'stored-last4', reveal: boolean): RestrictedField {
  if (!value) return { label, value: '—', masked: false };
  if (kind === 'stored-last4') return { label, value: `•••• ${last4(value)}`, masked: true };
  if (reveal) return { label, value, masked: false };
  if (kind === 'last4' && last4(value)) return { label, value: `•••• ${last4(value)}`, masked: true };
  return { label, value: '••••••', masked: true };
}

function latest(rows: Row[], dateField: string) {
  return [...rows].sort((a, b) => text(b[dateField]).localeCompare(text(a[dateField])))[0];
}

function mostCommon(values: string[]) {
  const counts = new Map<string, number>();
  for (const value of values.filter(Boolean)) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

@Injectable()
export class RestrictedService {
  constructor(private readonly prisma: PrismaService) {}

  async forEmployee(employeeId: string, userId: string, reveal: boolean) {
    const [employee, user] = await Promise.all([
      this.prisma.employee.findUnique({ where: { id: employeeId }, select: { displayName: true } }),
      // The role is read fresh rather than trusted from the login token.
      this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } }),
    ]);
    if (!employee) throw new NotFoundException('Employee not found');
    const canReveal = user?.role === 'ADMIN';
    if (reveal && !canReveal) throw new ForbiddenException('Only admins can reveal restricted fields');

    const key = keyFromEnv(process.env.RESTRICTED_DATA_KEY);
    if (!key) return { data: { available: false, reason: 'RESTRICTED DATA KEY IS NOT SET ON THE SERVER', canReveal, revealed: false, fields: [] } };

    const stored = await this.prisma.restrictedRecord.findMany({
      where: { personKey: { equals: employee.displayName?.trim() ?? '', mode: 'insensitive' } },
      select: { dataset: true, recordKey: true, keyId: true, iv: true, tag: true, data: true },
    });
    const keyId = keyIdOf(key);
    const unreadable = stored.filter((row) => row.keyId !== keyId).length;
    const by = new Map<string, Row[]>();
    for (const row of stored) {
      if (row.keyId !== keyId) continue;
      const list = by.get(row.dataset) ?? [];
      list.push(decryptRow(key, row));
      by.set(row.dataset, list);
    }
    const rows = (dataset: string) => by.get(dataset) ?? [];

    const directory = rows('employee_pii.directory')[0] ?? {};
    const ssn = latest(rows('employee_ssn_bank.adp_ssn_and_payment').filter((row) => text(row.ssn_last4)), 'check_date');
    const rate = latest(rows('employee_pii.adp_pay_rates_by_check').filter((row) => text(row.pay_rate)), 'check_date');
    const address = [text(directory.address_1), text(directory.address_2), [text(directory.city), text(directory.state), text(directory.zipcode)].filter(Boolean).join(' ')]
      .filter(Boolean)
      .join(', ');
    const birthDate = text(directory.birth_date) || mostCommon(rows('employee_pii.form_ids_and_birth_dates').map((row) => text(row.date_of_birth)));
    const cards = [...new Set(rows('payment_details.payment_details').map((row) => last4(text(row.card_last4))).filter(Boolean))];
    const ssnLast4 = text(ssn?.ssn_last4) || text(rows('employee_ssn_bank.visual_acuity_ssn_last4').find((row) => text(row.ssn_last4))?.ssn_last4);

    const fields: RestrictedField[] = [
      present('SSN', ssnLast4, 'stored-last4', reveal),
      present('Personal Phone', text(directory.personal_phone), 'last4', reveal),
      present('Home Address', address, 'hidden', reveal),
      present('Birth Date', birthDate, 'hidden', reveal),
      present('Employee Number', text(directory.employee_number), 'last4', reveal),
      present('Pay Structure', text(directory.pay_structure), 'hidden', reveal),
      present('Pay Rate (Directory)', text(directory.pay_rate), 'hidden', reveal),
      present(
        'Latest Pay Rate (ADP)',
        rate ? `${text(rate.pay_rate)} · ${text(rate.earning_label)} · ${text(rate.check_date).slice(0, 10)}` : '',
        'hidden',
        reveal,
      ),
      ...cards.map((card, index) => present(cards.length > 1 ? `Company Card ${index + 1}` : 'Company Card', card, 'stored-last4', reveal)),
    ];
    return {
      data: {
        available: true,
        reason: unreadable ? `${unreadable} ROWS WERE ENCRYPTED WITH A DIFFERENT KEY` : '',
        canReveal,
        revealed: reveal,
        fields,
      },
    };
  }
}
