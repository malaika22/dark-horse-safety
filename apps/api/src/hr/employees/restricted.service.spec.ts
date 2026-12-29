import { createCipheriv, randomBytes } from 'crypto';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AdminGuard } from '../../auth/guards/admin.guard';
import { hidePay } from './hide-pay.interceptor';
import {
  cleanEdits,
  decryptRow,
  EDITS_DATASET,
  keyIdOf,
  present,
  profileEdits,
  RestrictedService,
} from './restricted.service';

function encrypt(
  key: Buffer,
  dataset: string,
  recordKey: string,
  value: object,
) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`${dataset}|${recordKey}`));
  const data = Buffer.concat([
    cipher.update(JSON.stringify(value), 'utf8'),
    cipher.final(),
  ]);
  return {
    dataset,
    recordKey,
    keyId: keyIdOf(key),
    iv,
    tag: cipher.getAuthTag(),
    data,
  };
}

const actor = {
  id: 'u1',
  email: 'admin@example.com',
  role: 'ADMIN',
  status: 'ACTIVE',
};

/** A fake Prisma that keeps restricted rows in memory and records audit events. */
function fakePrisma(role: string, rows: ReturnType<typeof encrypt>[]) {
  const audits: Array<{ action: string; detail: string }> = [];
  const prisma = {
    employee: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ code: 'PAY-0001', displayName: 'DOE, JANE' }),
    },
    user: {
      findUnique: jest
        .fn()
        .mockResolvedValue({
          role,
          status: 'ACTIVE',
          firstName: 'A',
          lastName: 'B',
        }),
    },
    accessAuditEvent: { create: jest.fn(({ data }) => audits.push(data)) },
    restrictedRecord: {
      findMany: jest.fn(() => Promise.resolve(rows)),
      upsert: jest.fn(({ create }: { create: ReturnType<typeof encrypt> }) => {
        const at = rows.findIndex(
          (row) =>
            row.dataset === create.dataset &&
            row.recordKey === create.recordKey,
        );
        if (at >= 0) rows.splice(at, 1);
        rows.push(create);
      }),
    },
  };
  return { prisma, audits };
}

describe('restricted fields', () => {
  const key = randomBytes(32);
  beforeEach(() => (process.env.RESTRICTED_DATA_KEY = key.toString('base64')));
  afterEach(() => delete process.env.RESTRICTED_DATA_KEY);

  it('decrypts what the loader encrypts, and rejects a row moved to another dataset', () => {
    const row = encrypt(key, 'employee_pii.directory', 'f|1', {
      personal_phone: '432-555-0199',
    });
    expect(decryptRow(key, row)).toEqual({ personal_phone: '432-555-0199' });
    expect(() => decryptRow(key, { ...row, dataset: 'other' })).toThrow();
  });

  it('masks to the last 4 or hides, and reveals only when asked', () => {
    expect(present('Phone', '432-555-0199', 'last4', false).value).toBe(
      '•••• 0199',
    );
    expect(present('Address', '1 Main St', 'hidden', false).value).toBe(
      '••••••',
    );
    expect(present('Address', '1 Main St', 'hidden', true).value).toBe(
      '1 Main St',
    );
    expect(present('SSN', '1234', 'stored-last4', true).value).toBe(
      '•••• 1234',
    );
    expect(present('Phone', '', 'last4', false)).toMatchObject({
      label: 'Phone',
      value: '—',
      masked: false,
    });
  });

  it('refuses to reveal or edit for anyone but an admin', async () => {
    const { prisma } = fakePrisma('SUPERVISOR', []);
    const service = new RestrictedService(prisma as never);
    await expect(service.forEmployee('e1', actor, true)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      service.update('e1', actor, { birth_date: '1990-01-02' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.restrictedRecord.findMany).not.toHaveBeenCalled();
    expect(prisma.restrictedRecord.upsert).not.toHaveBeenCalled();
  });

  it('masks by default for an admin, reveals on request, and logs the reveal', async () => {
    const row = encrypt(key, 'employee_pii.directory', 'f|1', {
      personal_phone: '432-555-0199',
      birth_date: '1990-01-02',
    });
    const { prisma, audits } = fakePrisma('ADMIN', [row]);
    const service = new RestrictedService(prisma as never);
    const masked = (await service.forEmployee('e1', actor, false)).data.fields;
    expect(masked.find((f) => f.label === 'Birth Date')?.value).toBe('••••••');
    expect(audits).toHaveLength(0);
    const shown = (await service.forEmployee('e1', actor, true)).data.fields;
    expect(shown.find((f) => f.label === 'Birth Date')?.value).toBe(
      '1990-01-02',
    );
    expect(audits.map((a) => a.action)).toEqual(['RESTRICTED FIELDS REVEALED']);
  });

  it('saves admin edits over the delivered value, encrypted, and an empty value goes back to it', async () => {
    const rows = [
      encrypt(key, 'employee_pii.directory', 'f|1', {
        birth_date: '1990-01-02',
        personal_phone: '432-555-0199',
      }),
    ];
    const { prisma, audits } = fakePrisma('ADMIN', rows);
    const service = new RestrictedService(prisma as never);

    const edited = (
      await service.update('e1', actor, {
        birth_date: '1991-03-04',
        ssn_last4: '9876',
      })
    ).data;
    expect(edited.fields.find((f) => f.key === 'birth_date')?.value).toBe(
      '1991-03-04',
    );
    expect(edited.fields.find((f) => f.key === 'ssn_last4')?.value).toBe(
      '•••• 9876',
    );
    expect([...(edited.edited ?? [])].sort()).toEqual([
      'birth_date',
      'ssn_last4',
    ]);
    const stored = rows.find((row) => row.dataset === EDITS_DATASET);
    expect(stored?.recordKey).toBe('PAY-0001');
    expect(Buffer.from(stored?.data ?? []).toString('utf8')).not.toContain(
      '1991',
    );
    expect(audits.at(-1)).toMatchObject({
      action: 'RESTRICTED FIELDS EDITED',
      detail: 'BIRTH_DATE, SSN_LAST4',
    });

    const back = (await service.update('e1', actor, { birth_date: '' })).data;
    expect(back.fields.find((f) => f.key === 'birth_date')?.value).toBe(
      '1990-01-02',
    );
    expect(back.fields.find((f) => f.key === 'ssn_last4')?.value).toBe(
      '•••• 9876',
    );
  });

  it('gives the profile pages masked values only, for app-typed and delivered data', async () => {
    const rows = [
      encrypt(key, 'employee_pii.directory', 'f|1', { personal_phone: '432-555-0199' }),
      encrypt(key, EDITS_DATASET, 'PAY-0001', {
        address: '1 Main St',
        emergency_contact_phone: '432-555-0123',
        card_last4: '4321',
        pay_rate: '31.50',
      }),
    ];
    const { prisma, audits } = fakePrisma('SUPERVISOR', rows);
    const profile = await new RestrictedService(prisma as never).maskedProfile('e1');
    expect(profile).toEqual({
      phone: '•••• 0199',
      homeAddress: '••••••',
      dateOfBirth: null,
      emergencyContactPhone: '•••• 0123',
      cardLast4: '•••• 4321',
      payRate: '••••••',
    });
    expect(JSON.stringify(profile)).not.toContain('Main');
    expect(audits).toHaveLength(0);
  });

  it('maps profile inputs to edit keys, with null clearing an edit', () => {
    expect(profileEdits({ phone: '1', payRate: null, email: 'x' } as never)).toEqual({
      personal_phone: '1',
      pay_rate: '',
    });
    expect(() => cleanEdits({ card_last4: '12345' })).toThrow(BadRequestException);
  });

  it('rejects unknown fields and anything but 4 digits for SSN', () => {
    expect(() => cleanEdits({ bank_account: '123' })).toThrow(
      BadRequestException,
    );
    expect(() => cleanEdits({ ssn_last4: '123-45-6789' })).toThrow(
      BadRequestException,
    );
    expect(() => cleanEdits({ address: 42 })).toThrow(BadRequestException);
    expect(cleanEdits({ address: '  1 Main St ' })).toEqual({
      address: '1 Main St',
    });
  });
});

describe('pay data is admin only', () => {
  it('drops pay rate and pay history from employee responses', () => {
    expect(
      hidePay({
        data: { id: 'e1', payRate: 35, payHistory: [{ to: 35 }], name: 'x' },
      }),
    ).toEqual({
      data: { id: 'e1', payRate: null, payHistory: [], name: 'x' },
    });
    expect(hidePay({ data: { items: [{ id: 'e1', payRate: 35 }] } })).toEqual({
      data: { items: [{ id: 'e1', payRate: null }] },
    });
  });

  it('lets admins through and stops everyone else', async () => {
    const context = (id: string) =>
      ({
        switchToHttp: () => ({ getRequest: () => ({ user: { id } }) }),
      }) as never;
    const guard = (role: string) =>
      new AdminGuard({
        user: { findUnique: jest.fn().mockResolvedValue({ role, status: 'ACTIVE' }) },
      } as never);
    await expect(guard('ADMIN').canActivate(context('u1'))).resolves.toBe(true);
    await expect(
      guard('SUPERVISOR').canActivate(context('u1')),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
