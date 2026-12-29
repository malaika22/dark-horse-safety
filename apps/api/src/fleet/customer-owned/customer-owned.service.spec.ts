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

describe('CustomerOwnedService save keeps the client text', () => {
  it('a re-save of the form keeps the typed owner, serial case and description', async () => {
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
    const update = jest.fn(
      async ({ data }: { data: Record<string, unknown> }) => ({
        ...existing,
        ...data,
      }),
    );
    const prisma = {
      customerOwnedEquipment: {
        findFirst: jest.fn(async () => existing),
        update,
      },
      $queryRaw: jest.fn(async () => []),
      $executeRaw: jest.fn(async () => 1),
    };
    const service = new CustomerOwnedService(prisma as never);
    await service.update('e1', {
      name: 'MONITOR INSPECTION - MA218-010087',
      type: 'MONITOR INSPECTION',
      customerName: 'Basin Oil & Gas',
      customerId: 'c1',
      serial: 'MA218-010087',
      location: 'NOTREES',
      nextDue: '2024-07-26',
      lastInspected: '2023-07-27',
      lastResult: 'PASS',
    });
    const data = update.mock.calls[0][0].data;
    expect(data).toMatchObject({
      description: 'MONITOR INSPECTION · Ma218-010087',
      customerName: 'Basin Oil & Gas, LLC',
      serial: 'Ma218-010087',
      wellSite: 'Notrees',
    });
    expect(data).not.toHaveProperty('reviewedAt');
  });
});
