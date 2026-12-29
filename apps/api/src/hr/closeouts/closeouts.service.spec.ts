import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CloseoutsService } from './closeouts.service';

const dec = (n: number) => new Prisma.Decimal(n);
const user = { id: 'u1', email: 'a@x.test', role: 'ADMIN', status: 'ACTIVE' };

function service(prisma: Record<string, unknown> = {}) {
  const link = { requiredFormNames: jest.fn(), missingFormNames: jest.fn() };
  // The decision runs in the job's transaction; the real one is tried on a database in test/job-flow.spec.ts.
  const flow = { run: (work: (tx: unknown) => unknown) => work(prisma), lock: jest.fn(), note: jest.fn(), closeoutRounds: jest.fn().mockResolvedValue([]), completeIfDone: jest.fn() };
  return new CloseoutsService(prisma as never, link as never, flow as never);
}

describe('CloseoutsService.buildPacket', () => {
  it('leaves every section empty when the job has no records (nothing invented)', () => {
    const p = service().buildPacket({ ticket: null, timeEntries: [], purchaseOrders: [], requiredForms: [], missingForms: [] });
    expect(p).toMatchObject({ flags: [], flagCount: 0, avgDistanceMi: null, timeRows: [], forms: [], salesLines: [], purchaseOrders: [], salesTicketId: null });
  });

  it('flags from this job only: hours vs ticket, POs over threshold, missing forms', () => {
    const p = service().buildPacket({
      ticket: { id: 't1', submittedHours: dec(10), submittedValue: dec(900), serviceItem: 'H2S Standby', adjustedValue: null },
      timeEntries: [
        { hours: dec(6), billableHours: null, nonBillableHours: null, employee: { firstName: 'Ann', lastName: 'Lee' }, clockInDistanceMi: 0.4 },
        { hours: dec(6), billableHours: dec(5), nonBillableHours: dec(1), employee: { firstName: 'Bo', lastName: 'Ray' }, clockInDistanceMi: null },
      ],
      // over the $3,000 PO_APPROVAL_THRESHOLD
      purchaseOrders: [
        {
          code: 'PO-1',
          poNumber: '7741',
          vendorName: 'Rig Supply',
          itemDescription: null,
          lineTotal: dec(3240),
        },
      ],
      requiredForms: ['JSA', 'Customer Sign-Off'],
      missingForms: ['Customer Sign-Off'],
    });
    expect(p.flags.map((f) => f.code)).toEqual(['HOURS_VARIANCE', 'PO_OVER_THRESHOLD', 'FORM_MISSING']);
    expect(p.timeRows[0]).toEqual({ technician: 'A. LEE', clocked: 6, billable: null, nonBillable: null });
    expect(p.avgDistanceMi).toBe(0.4);
    expect(p.forms).toEqual([{ name: 'JSA', status: 'SUBMITTED' }, { name: 'Customer Sign-Off', status: 'MISSING' }]);
    expect(p.salesLines).toEqual([{ item: 'H2S Standby', hours: 10, total: 900 }]);
  });

  it('counts a PO total the client repeated on every item row once per row', () => {
    const row = (lineTotal: number, unitPrice: number) => ({ code: 'PO-2', poNumber: '2025 67000524-PO', vendorName: 'V', itemDescription: null, lineTotal: dec(lineTotal), unitPrice: dec(unitPrice), quantity: null });
    const p = service().buildPacket({ ticket: null, timeEntries: [], purchaseOrders: [row(532.65, 187.3), row(532.65, 92.35), row(532.65, 15), row(532.65, 238)], requiredForms: [], missingForms: [] });
    expect(p.purchaseOrders.map((po) => po.amount)).toEqual([187.3, 92.35, 15, 238]);
  });
});

describe('CloseoutsService.decide', () => {
  it('needs a reason to return a closeout', async () => {
    const prisma = { closeoutReview: { findUnique: jest.fn().mockResolvedValue({ id: 'c1', status: 'PENDING' }) } };
    await expect(service(prisma).decide('c1', { decision: 'RETURN' }, user)).rejects.toBeInstanceOf(BadRequestException);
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

describe('CloseoutsService.refreshFlags', () => {
  it('reads only this job and never writes the technician photos, sales total or notes', async () => {
    const update = jest.fn().mockResolvedValue({});
    const timeEntry = { findMany: jest.fn().mockResolvedValue([]) };
    const purchaseOrder = { findMany: jest.fn().mockResolvedValue([]) };
    const prisma = {
      closeoutReview: {
        findMany: jest.fn().mockResolvedValue([{ id: 'c1', customerId: 'cu1', workOrder: { id: 'w1', code: 'WO-1', salesTickets: [] } }]),
        update,
      },
      timeEntry,
      purchaseOrder,
    };
    const link = { requiredFormNames: jest.fn().mockResolvedValue([]), missingFormNames: jest.fn().mockResolvedValue([]) };
    await new CloseoutsService(prisma as never, link as never, {} as never).refreshFlags();
    expect(timeEntry.findMany.mock.calls[0][0].where).toEqual({ archivedAt: null, duplicateOfId: null, workOrderCode: 'WO-1' });
    expect(purchaseOrder.findMany.mock.calls[0][0].where).toEqual({ workOrderId: 'w1' });
    const data = update.mock.calls[0][0].data;
    for (const key of ['photos', 'salesTotal', 'submissionNote', 'decisionNote', 'locationLabel']) expect(data).not.toHaveProperty(key);
  });
});
