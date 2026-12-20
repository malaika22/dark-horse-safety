import { createCipheriv, randomBytes } from 'crypto';
import { ForbiddenException } from '@nestjs/common';
import { decryptRow, keyIdOf, present, RestrictedService } from './restricted.service';

function encrypt(key: Buffer, dataset: string, recordKey: string, value: object) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`${dataset}|${recordKey}`));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return { dataset, recordKey, keyId: keyIdOf(key), iv, tag: cipher.getAuthTag(), data };
}

describe('restricted fields', () => {
  const key = randomBytes(32);

  it('decrypts what the loader encrypts, and rejects a row moved to another dataset', () => {
    const row = encrypt(key, 'employee_pii.directory', 'f|1', { personal_phone: '432-555-0199' });
    expect(decryptRow(key, row)).toEqual({ personal_phone: '432-555-0199' });
    expect(() => decryptRow(key, { ...row, dataset: 'other' })).toThrow();
  });

  it('masks to the last 4 or hides, and reveals only when asked', () => {
    expect(present('Phone', '432-555-0199', 'last4', false).value).toBe('•••• 0199');
    expect(present('Address', '1 Main St', 'hidden', false).value).toBe('••••••');
    expect(present('Address', '1 Main St', 'hidden', true).value).toBe('1 Main St');
    expect(present('SSN', '1234', 'stored-last4', true).value).toBe('•••• 1234');
    expect(present('Phone', '', 'last4', false)).toEqual({ label: 'Phone', value: '—', masked: false });
  });

  it('refuses to reveal for anyone but an admin', async () => {
    const prisma = {
      employee: { findUnique: jest.fn().mockResolvedValue({ displayName: 'DOE, JANE' }) },
      user: { findUnique: jest.fn().mockResolvedValue({ role: 'SUPERVISOR' }) },
      restrictedRecord: { findMany: jest.fn() },
    };
    const service = new RestrictedService(prisma as never);
    await expect(service.forEmployee('e1', 'u1', true)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.restrictedRecord.findMany).not.toHaveBeenCalled();
  });

  it('masks by default for an admin and reveals on request', async () => {
    process.env.RESTRICTED_DATA_KEY = key.toString('base64');
    const row = encrypt(key, 'employee_pii.directory', 'f|1', { personal_phone: '432-555-0199', birth_date: '1990-01-02' });
    const prisma = {
      employee: { findUnique: jest.fn().mockResolvedValue({ displayName: 'DOE, JANE' }) },
      user: { findUnique: jest.fn().mockResolvedValue({ role: 'ADMIN' }) },
      restrictedRecord: { findMany: jest.fn().mockResolvedValue([row]) },
    };
    const service = new RestrictedService(prisma as never);
    const masked = (await service.forEmployee('e1', 'u1', false)).data.fields;
    expect(masked.find((f) => f.label === 'Birth Date')?.value).toBe('••••••');
    const shown = (await service.forEmployee('e1', 'u1', true)).data.fields;
    expect(shown.find((f) => f.label === 'Birth Date')?.value).toBe('1990-01-02');
    delete process.env.RESTRICTED_DATA_KEY;
  });
});
