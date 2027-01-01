/* eslint-disable @typescript-eslint/require-await -- the fake prisma methods stand in for async ones */
import { CustomerOwnedService } from './customer-owned.service';
import { coStatusOf, ownedByWhere } from './customer-owned-status';

describe('coStatusOf (Texas day, read time)', () => {
  const today = '2026-12-28';
  const due = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
  it('a failed inspection nobody reviewed needs review, whatever the due date', () => {
    expect(
      coStatusOf(
        {
          lastInspectionResult: 'FAIL',
          reviewedAt: null,
          nextDueAt: due('2027-06-01'),
        },
        today,
      ),
    ).toBe('NEEDS_REVIEW');
    expect(
      coStatusOf(
        {
          lastInspectionResult: 'FAIL',
          reviewedAt: null,
          nextDueAt: due('2025-06-01'),
        },
        today,
      ),
    ).toBe('NEEDS_REVIEW');
    // Reviewed: the due date decides again.
    expect(
      coStatusOf(
        {
          lastInspectionResult: 'FAIL',
          reviewedAt: new Date(),
          nextDueAt: due('2025-06-01'),
        },
        today,
      ),
    ).toBe('OVERDUE');
  });
  it('goes from expiring to overdue the day after the due date, not at load time', () => {
    const row = {
      lastInspectionResult: 'PASS',
      reviewedAt: null,
      nextDueAt: due('2027-01-03'),
    };
    expect(coStatusOf(row, '2027-01-03')).toBe('EXPIRING');
    expect(coStatusOf(row, '2027-01-04')).toBe('OVERDUE');
    expect(coStatusOf(row, '2026-11-01')).toBe('CURRENT');
  });
});

describe('ownedByWhere', () => {
  it('takes a typed name only from rows linked to no customer', () => {
    expect(ownedByWhere('c1', ' QA OIL ')).toEqual({
      OR: [
        { customerId: 'c1' },
        {
          customerId: null,
          customerName: { equals: 'QA OIL', mode: 'insensitive' },
        },
      ],
    });
    expect(ownedByWhere('c1', '')).toEqual({ OR: [{ customerId: 'c1' }] });
  });
});

describe('a device from the client\'s forms', () => {
  const existing = {
    id: 'e1',
    code: 'COE-H-1',
    description: 'MONITOR INSPECTION · Ma218-010087',
    customerId: 'c1',
    customer: { name: 'Basin Oil & Gas' },
    customerName: 'Basin Oil & Gas, LLC',
    wellSite: 'Notrees',
    county: null,
    lastInspectionResult: 'PASS',
    lastInspectionAt: new Date('2023-07-27T00:00:00.000Z'),
    nextDueAt: new Date('2024-07-26T00:00:00.000Z'),
    status: 'OVERDUE',
    type: 'MONITOR INSPECTION',
    model: null,
    serial: 'Ma218-010087',
    reviewedAt: null,
    reviewedBy: null,
    formName: 'MONITOR INSPECTION',
    submissionNumber: null,
    deviceCount: 2,
  };
  const shown = {
    name: 'MONITOR INSPECTION - MA218-010087',
    type: 'MONITOR INSPECTION',
    customerName: 'Basin Oil & Gas',
    customerId: 'c1',
    serial: 'MA218-010087',
    location: 'NOTREES',
  };
  const setup = (row = existing) => {
    const write = (name: string) =>
      jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...row, id: name, ...data }));
    const [update, create] = [write('e1'), write('e2')];
    const extras: string[] = [];
    const prisma = {
      customerOwnedEquipment: { findFirst: jest.fn(async () => row), update, create },
      $queryRaw: jest.fn(async () => []),
      $executeRaw: jest.fn(async (_: unknown, ...values: unknown[]) => extras.push(String(values[1]))),
    };
    return { service: new CustomerOwnedService(prisma as never), update, create, extras };
  };

  it('keeps the client\'s text when the form is saved as it was shown', async () => {
    const { service, update } = setup();
    await service.update('e1', shown);
    expect(update).not.toHaveBeenCalled();
  });

  it('can be linked to another customer, and keeps the name written on the form', async () => {
    const { service, update } = setup();
    await service.update('e1', { ...shown, customerId: 'c2', customerName: 'Other Oil' });
    expect(update.mock.calls[0][0].data).toEqual({ customerId: 'c2' });
  });

  it('refuses another serial, and refuses to change what a check found', async () => {
    const { service } = setup();
    await expect(service.update('e1', { ...shown, serial: 'OTHER-1' })).rejects.toThrow("came from the client's forms");
    await expect(service.update('e1', { ...shown, lastInspected: '2026-12-01' })).rejects.toThrow('Add a new check');
    const own = setup({ ...existing, code: 'COE-0001' });
    await own.service.update('e1', { ...shown, serial: 'OTHER-1' });
    expect(own.update.mock.calls[0][0].data).toEqual({ serial: 'OTHER-1' });
    await expect(own.service.update('e1', { ...shown, lastResult: 'FAIL' })).rejects.toThrow('Add a new check');
  });

  it('refuses a check that is still to come, or due before it was done', async () => {
    const { service, create } = setup();
    await expect(service.addCheck('e1', { date: '2099-01-01', result: 'PASS' }, 'A. BOSS')).rejects.toThrow('still to come');
    await expect(service.addCheck('e1', { date: '2026-01-02', result: 'PASS', nextDue: '2026-01-02' }, 'A. BOSS')).rejects.toThrow('after this one');
    expect(create).not.toHaveBeenCalled();
  });
});
