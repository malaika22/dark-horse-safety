import { ConflictException } from '@nestjs/common';
import {
  CompliancePacketsService,
  NO_FORMS,
  countContents,
  parsePeriod,
} from './compliance-packets.service';
import { resultWhere } from '../../hr/training/training.service';

describe('parsePeriod', () => {
  it('defaults to the yard month and gives its stored bounds', () => {
    const p = parsePeriod(undefined, '2026-12-31');
    expect(p).toMatchObject({
      period: '2026-12',
      label: 'Dec 2026',
      first: '2026-12-01',
      last: '2026-12-31',
      future: false,
    });
    expect(p.start.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(p.end.toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
  it('knows February and future months, and refuses junk', () => {
    expect(parsePeriod('2024-02', '2026-12-28').last).toBe('2024-02-29');
    expect(parsePeriod('2027-01', '2026-12-31').future).toBe(true);
    expect(() => parsePeriod('2026-13')).toThrow();
    expect(() => parsePeriod('Dec 2026')).toThrow();
  });
});

describe('countContents', () => {
  it('counts each kind of record', () => {
    const line = (record: string) => ({
      workOrder: 'W',
      serviceDate: '',
      record,
      number: '',
      date: '',
    });
    expect(
      countContents(2, [
        line('JOB SAFETY ANALYSIS'),
        line('PERMIT · HOT WORK'),
        line('AIR QUALITY REPORT'),
        line('SITE EQUIPMENT INSPECTION'),
        line('H2S FORM'),
        line(NO_FORMS),
      ]),
    ).toEqual({
      workOrders: 2,
      jsas: 1,
      permits: 1,
      otherForms: 1,
      airQualityReports: 1,
      siteEquipmentInspections: 1,
    });
  });
});

describe('resultWhere', () => {
  it('keeps rostered, failed and not-current records out of certified', () => {
    expect(resultWhere('certified', '2026-12-28')).toEqual({
      status: { in: ['COMPLETE', 'CURRENT'] },
      OR: [
        { expiryAt: null },
        { expiryAt: { gte: new Date('2026-12-28T00:00:00.000Z') } },
      ],
    });
    expect(resultWhere('rostered')).toEqual({ status: 'PENDING' });
    expect(resultWhere('failed')).toEqual({ status: 'FAILED' });
    expect(resultWhere(undefined)).toBeNull();
  });
});

describe('CompliancePacketsService', () => {
  const actor = { id: 'u1', name: 'R. TESTER' };
  function make(packet: Record<string, unknown> | null, updated = 1) {
    const prisma = {
      workOrder: {
        groupBy: jest
          .fn()
          .mockResolvedValue([{ customerId: 'c1', _count: { _all: 3 } }]),
        aggregate: jest.fn().mockResolvedValue({
          _max: { serviceDate: new Date('2026-10-03T00:00:00.000Z') },
        }),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      compliancePacket: {
        findMany: jest.fn().mockResolvedValue(packet ? [packet] : []),
        findUnique: jest.fn().mockResolvedValue(packet),
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ ...packet, status: 'SENT' }),
        create: jest.fn(),
        upsert: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: updated }),
      },
      customer: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'c1', name: 'Acme' },
          { id: 'c2', name: 'Empty Co' },
        ]),
        findUnique: jest.fn().mockResolvedValue({ id: 'c1', name: 'Acme' }),
      },
      contactCustomer: { findMany: jest.fn().mockResolvedValue([]) },
    };
    return { prisma, service: new CompliancePacketsService(prisma as never) };
  }
  const pending = {
    id: 'p2',
    customerId: 'c2',
    customerName: 'Empty Co',
    status: 'PENDING',
    generatedAt: null,
    periodStart: new Date('2026-12-01T00:00:00.000Z'),
  };

  it('lists without writing, and hides never-generated packets of customers with no work that month', async () => {
    const { prisma, service } = make(pending);
    const res = await service.list({ period: '2026-09' });
    expect(prisma.compliancePacket.create).not.toHaveBeenCalled();
    expect(prisma.compliancePacket.upsert).not.toHaveBeenCalled();
    expect(prisma.customer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ['c1'] } } }),
    );
    expect(res.data.latestPeriod).toBe('2026-10');
  });

  it('opens on the last month with work orders when no month is asked for', async () => {
    const { prisma, service } = make(null);
    expect((await service.list({})).data.period).toBe('2026-10');
    prisma.workOrder.aggregate.mockResolvedValue({ _max: { serviceDate: null } });
    expect((await service.list({})).data.period).toBe(parsePeriod(undefined).period);
  });

  it('refuses a packet for a month with no work orders, a future month, and a sent packet', async () => {
    const { service } = make(null);
    await expect(
      service.generate({ customerId: 'c1', period: '2026-09' }, actor),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.generate({ customerId: 'c1', period: '2999-01' }, actor),
    ).rejects.toBeInstanceOf(ConflictException);
    const sent = make({
      ...pending,
      status: 'SENT',
      generatedAt: new Date(),
      sentBy: 'A. B',
      sentAt: new Date(),
    });
    await expect(
      sent.service.generate({ customerId: 'c2', period: '2026-09' }, actor),
    ).rejects.toThrow(/not regenerated/);
  });

  it('marks sent once, with the actor, and refuses a second time or before generating', async () => {
    const ready = make({
      ...pending,
      status: 'READY',
      generatedAt: new Date(),
    });
    await ready.service.markSent('p2', actor);
    const [arg] = ready.prisma.compliancePacket.updateMany.mock.calls[0] as [
      { data: unknown },
    ];
    expect(arg.data).toMatchObject({
      status: 'SENT',
      sentById: 'u1',
      sentBy: 'R. TESTER',
    });
    const raced = make(
      { ...pending, status: 'READY', generatedAt: new Date() },
      0,
    );
    await expect(raced.service.markSent('p2', actor)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(make(pending).service.markSent('p2', actor)).rejects.toThrow(
      /Generate the packet/,
    );
  });
});
