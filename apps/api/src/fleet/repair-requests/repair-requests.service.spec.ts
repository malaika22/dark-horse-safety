import { BadRequestException } from '@nestjs/common';
import { RepairRequestsService, sortRepairs } from './repair-requests.service';

const row = (
  code: string,
  priority: string,
  reported: string,
  extra: Record<string, unknown> = {},
) =>
  ({
    code,
    priority,
    priorityLabel: priority,
    status: 'IN_REPAIR',
    etaAt: null,
    reportedAt: new Date(reported),
    assetLabel: code,
    ...extra,
  }) as never;

describe('sortRepairs', () => {
  it('priority by severity, unset last, then oldest first, then code', () => {
    const rows = [
      row('A', 'LOW', '2026-01-01'),
      row('B', 'MEDIUM', '2026-01-01', { priorityLabel: '—' }),
      row('C', 'URGENT', '2026-02-01', { status: 'CLOSED' }),
      row('D', 'HIGH', '2026-03-01'),
      row('E', 'HIGH', '2026-01-01'),
      row('F', 'HIGH', '2026-01-01'),
    ];
    expect(sortRepairs(rows).map((r: { code: string }) => r.code)).toEqual([
      'C',
      'E',
      'F',
      'D',
      'A',
      'B',
    ]);
  });
});

describe('RepairRequestsService.resolve', () => {
  function service(status: string, detail: Record<string, unknown>) {
    const existing = {
      id: 'r1',
      code: 'REP-H-1',
      assetCode: 'DHS-1',
      status,
      parentTruck: null,
      reportedAt: new Date(),
    };
    const prisma = {
      fleetRepairRequest: {
        findFirst: jest.fn().mockResolvedValue(existing),
        update: jest.fn().mockResolvedValue(existing),
      },
      $executeRawUnsafe: jest.fn().mockResolvedValue(1),
      $queryRawUnsafe: jest.fn().mockResolvedValue([{ detail }]),
    };
    const svc = new RepairRequestsService(prisma as never);
    jest.spyOn(svc as never, 'present').mockResolvedValue({} as never);
    return { svc, prisma };
  }

  it("keeps the client's Repairs made text and stores the outcome on its own", async () => {
    const { svc, prisma } = service('OPEN', { resolution: 'REPLACED STRAP' });
    await svc.resolve('r1', { resolution: 'REPAIRED' }, 'A. ADMIN');
    const call = prisma.$executeRawUnsafe.mock.calls.at(-1) as unknown[];
    const written = JSON.parse(String(call[2])) as Record<string, unknown>;
    expect(written.resolution).toBe('REPLACED STRAP');
    expect(written.outcome).toBe('REPAIRED');
    expect(written.resolvedBy).toBe('A. ADMIN');
  });

  it('refuses a cancelled or closed request', async () => {
    await expect(
      service('CANCELLED', {}).svc.resolve('r1', {}, 'A'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service('CLOSED', {}).svc.cancel('r1', 'A'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
