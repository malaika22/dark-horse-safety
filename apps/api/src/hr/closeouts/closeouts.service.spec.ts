import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { buildPacket, isLive } from './closeout-packet';
import { CloseoutsService } from './closeouts.service';

const dec = (n: number) => new Prisma.Decimal(n);
const user = { id: 'u1', email: 'a@x.test', role: 'ADMIN', status: 'ACTIVE' };

function service(prisma: Record<string, unknown> = {}) {
  // The decision runs in the job's transaction; the real one is tried on a database in test/closeouts.spec.ts.
  const flow = { run: (work: (tx: unknown) => unknown) => work(prisma), lock: jest.fn(), note: jest.fn(), closeoutRounds: jest.fn().mockResolvedValue([]), completeIfDone: jest.fn() };
  return new CloseoutsService(prisma as never, flow as never);
}
const ticket = { id: 't1', submittedHours: dec(10), submittedValue: dec(900), serviceItem: 'H2S Standby', adjustedValue: null, officeLines: [], detailPacket: null };

describe('buildPacket', () => {
  it('leaves every section empty when the job has no records (nothing invented)', () => {
    const p = buildPacket({ tickets: [], timeEntries: [], purchaseOrders: [], requiredForms: [], missingForms: [] });
    expect(p).toMatchObject({ flags: [], flagCount: 0, avgDistanceMi: null, timeRows: [], forms: [], salesLines: [], salesTotal: null, purchaseOrders: [], salesTicketId: null });
  });

  it('flags from this job only: hours vs ticket, POs over threshold, missing forms', () => {
    const p = buildPacket({
      tickets: [ticket],
      timeEntries: [
        { hours: dec(6), billableHours: null, nonBillableHours: null, employee: { firstName: 'Ann', lastName: 'Lee' }, clockInDistanceMi: 0.4 },
        { hours: dec(6), billableHours: dec(5), nonBillableHours: dec(1), employee: { firstName: 'Bo', lastName: 'Ray' }, clockInDistanceMi: null },
      ],
      // over the $3,000 PO_APPROVAL_THRESHOLD
      purchaseOrders: [{ code: 'PO-1', poNumber: '7741', vendorName: 'Rig Supply', itemDescription: null, lineTotal: dec(3240) }],
      requiredForms: ['JSA', 'Customer Sign-Off'],
      missingForms: ['Customer Sign-Off'],
    });
    expect(p.flags.map((f) => f.code)).toEqual(['HOURS_VARIANCE', 'PO_OVER_THRESHOLD', 'FORM_MISSING']);
    expect(p.timeRows[0]).toEqual({ technician: 'A. LEE', clocked: 6, billable: null, nonBillable: null });
    expect(p.avgDistanceMi).toBe(0.4);
    expect(p.forms).toEqual([{ name: 'JSA', status: 'SUBMITTED' }, { name: 'Customer Sign-Off', status: 'MISSING' }]);
    expect(p.salesLines).toEqual([{ item: 'H2S Standby', hours: 10, total: 900 }]);
  });

  it("shows every line of every technician's ticket, and holds all of them against all the time", () => {
    const lines = [{ item: 'QA LABOR', qty: 2, rate: 10, amount: 20 }, { item: 'QA MONITOR', qty: 1, rate: 5, amount: 5 }];
    const time = (hours: number) => ({ hours: dec(hours), billableHours: null, nonBillableHours: null, employee: { firstName: 'Ann', lastName: 'Lee' }, clockInDistanceMi: null });
    const p = buildPacket({
      tickets: [{ ...ticket, submittedHours: dec(3), submittedValue: dec(25), detailPacket: { lineItems: lines } }, { ...ticket, id: 't2', submittedHours: dec(4), submittedValue: dec(40), adjustedValue: dec(35), officeLines: [{ id: 'o1', salesTicketId: 't2', kind: 'DISCOUNT', amount: dec(-5), reason: 'QA AGREED', createdById: null, createdByName: 'QA', createdAt: new Date(), removedAt: null, removedByName: null }] }],
      timeEntries: [time(3), time(4)],
      purchaseOrders: [], requiredForms: [], missingForms: [],
    });
    expect(p.salesLines).toEqual([{ item: 'QA LABOR', hours: 2, total: 20 }, { item: 'QA MONITOR', hours: 1, total: 5 }, { item: 'H2S Standby', hours: 4, total: 40 }, { item: 'Discount by the office: QA AGREED', hours: null, total: -5 }]);
    expect(p).toMatchObject({ salesTotal: 60, salesTicketId: 't1', flags: [] });
  });

  it('counts a PO total the client repeated on every item row once per row', () => {
    const row = (lineTotal: number, unitPrice: number) => ({ code: 'PO-2', poNumber: '2025 67000524-PO', vendorName: 'V', itemDescription: null, lineTotal: dec(lineTotal), unitPrice: dec(unitPrice), quantity: null });
    const p = buildPacket({ tickets: [], timeEntries: [], purchaseOrders: [row(532.65, 187.3), row(532.65, 92.35), row(532.65, 15), row(532.65, 238)], requiredForms: [], missingForms: [] });
    expect(p.purchaseOrders.map((po) => po.amount)).toEqual([187.3, 92.35, 15, 238]);
  });
});

describe('isLive', () => {
  it('is an open closeout of a job made in the app: never an accepted one, never one of the client', () => {
    const live = (status: string, recordKind: string | null = null) => isLive({ status, workOrder: { recordKind } });
    expect(['PENDING', 'HELD', 'RETURNED', 'ACCEPTED'].map((status) => live(status))).toEqual([true, true, true, false]);
    expect(live('PENDING', 'work_order')).toBe(false);
  });
});

describe('CloseoutsService.decide', () => {
  it('needs a reason to return a closeout', async () => {
    const prisma = { closeoutReview: { findUnique: jest.fn().mockResolvedValue({ id: 'c1', status: 'PENDING' }) } };
    await expect(service(prisma).decide('c1', { decision: 'RETURN' }, user)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service(prisma).decide('c1', { decision: 'HOLD', note: '  ' }, user)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('decides only a pending or held closeout, in one query', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const prisma = {
      closeoutReview: {
        findUnique: jest.fn().mockResolvedValue({ id: 'c1', status: 'ACCEPTED', decidedByName: 'A. Admin', decidedAt: new Date() }),
        updateMany,
      },
      user: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    await expect(service(prisma).decide('c1', { decision: 'ACCEPT' }, user)).rejects.toBeInstanceOf(BadRequestException);
    expect(updateMany.mock.calls[0][0].where).toEqual({ id: 'c1', status: { in: ['PENDING', 'HELD'] } });
  });
});
