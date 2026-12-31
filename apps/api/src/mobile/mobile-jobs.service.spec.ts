import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { InvoicesService } from '../operations/invoices/invoices.service';
import { SalesTicketsService } from '../operations/sales-tickets/sales-tickets.service';
import { MobileJobsService } from './mobile-jobs.service';

type Row = Record<string, unknown>;

const employee = {
  id: 'e1',
  firstName: 'Test',
  lastName: 'Tech',
  displayName: 'T. TECH',
};
const assignment = {
  id: 'a1',
  workOrderId: 'w1',
  scheduledDate: new Date('2026-12-01'),
  workOrder: { code: 'WO-1', customerId: 'c1', location: null },
};
const lines = [
  { item: 'Technician labor', hours: 8, rate: 95 },
  { item: 'Standby', hours: 1.5, rate: 33.33 },
];
const stored = [
  { item: 'Technician labor', qty: 8, rate: 95, amount: 760 },
  { item: 'Standby', qty: 1.5, rate: 33.33, amount: 50 },
];

/** A one-ticket, one-closeout database: what the mobile service writes is what the office services read. */
function setup(ticket: Row | null, closeout: Row | null = null) {
  const db = { ticket, closeout };
  const joined = () =>
    db.ticket && {
      ...db.ticket,
      customer: { id: 'c1', name: 'ACME' },
      workOrder: { id: 'w1', code: 'WO-1' },
      employee: null,
      officeLines: db.ticket.officeLines ?? [],
      versions: [],
      createdAt: new Date(),
      updatedAt: db.ticket.updatedAt ?? new Date(),
    };
  /** updateMany: applied unless `where` no longer matches. */
  const updateMany =
    (key: 'ticket' | 'closeout') =>
    ({ where, data }: { where: Row; data: Row }) => {
      const row = db[key]!;
      const refused =
        (where.updatedAt && where.updatedAt !== row.updatedAt) ||
        (where.status && row.status === (where.status as { not: string }).not);
      if (!refused) db[key] = { ...row, ...data };
      return Promise.resolve({ count: refused ? 0 : 1 });
    };
  const create =
    (key: 'ticket' | 'closeout', status: string) =>
    ({ data }: { data: Row }) => {
      db[key] = { id: 'new', status, ...data };
      return Promise.resolve(db[key]);
    };
  const prisma = {
    dispatchAssignment: {
      findFirst: jest.fn().mockResolvedValue(assignment),
      findMany: jest.fn().mockResolvedValue([]),
    },
    salesTicket: {
      findFirst: jest.fn(() => Promise.resolve(joined())),
      updateMany: jest.fn(updateMany('ticket')),
      create: jest.fn(create('ticket', 'SUBMITTED')),
      // tieJobTime: the job has no ticket to tie time to in these tests.
      findMany: jest.fn().mockResolvedValue([]),
    },
    closeoutReview: {
      findUnique: jest.fn(() => Promise.resolve(db.closeout)),
      updateMany: jest.fn(updateMany('closeout')),
      create: jest.fn(create('closeout', 'PENDING')),
    },
    salesTicketVersion: { count: jest.fn().mockResolvedValue(0), create: jest.fn() },
    salesTicketOfficeLine: { updateMany: jest.fn() },
    $transaction: (work: (tx: unknown) => unknown): unknown => work(prisma),
    mobileNotification: { updateMany: jest.fn() },
    customer: { findUnique: jest.fn().mockResolvedValue(null) },
    workOrder: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    purchaseOrder: { findMany: jest.fn().mockResolvedValue([]) },
    workOrderPhoto: { findMany: jest.fn().mockResolvedValue([]) },
    handoffRecord: { findMany: jest.fn().mockResolvedValue([]) },
    timeEntry: {
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
      aggregate: jest.fn().mockResolvedValue({ _min: {}, _max: {} }),
    },
    $queryRaw: jest.fn().mockResolvedValue([]),
  };
  const ctx = {
    actor: () => Promise.resolve({ employee }),
    idempotent: (_u: string, _k: unknown, fn: () => unknown) => fn(),
    mustFind: (p: unknown) => p,
    fileUrl: () => Promise.resolve(undefined),
  };
  // The job's step is checked against a real database in test/job-flow.spec.ts.
  const flow = { run: (work: (tx: unknown) => unknown) => work(prisma), move: jest.fn(), tryMove: jest.fn(), lock: jest.fn(), note: jest.fn(), closeoutRounds: jest.fn().mockResolvedValue([]), completeIfDone: jest.fn() };
  const service = new MobileJobsService(ctx as never, prisma as never, {} as never, flow as never);
  jest
    .spyOn(service, 'closeout')
    .mockResolvedValue({ data: { canSubmit: true } } as never);
  return { db, prisma, service };
}

const existing = (over: Row = {}): Row => ({
  id: 't1',
  code: 'ST-M-1',
  status: 'SUBMITTED',
  netsuiteStatus: null,
  submittedValue: 100,
  submittedRate: 10,
  submittedHours: 10,
  returnNote: null,
  detailPacket: {},
  updatedAt: new Date('2026-12-01T12:00:00Z'),
  ...over,
});

describe('mobile sales ticket', () => {
  it.each([
    ['approved', { status: 'APPROVED' }, /approved/],
    ['cancelled', { status: 'CANCELLED' }, /cancelled/],
    ['client history', { netsuiteStatus: 'PRE_PLATFORM' }, /Client history/],
    ['sent to NetSuite', { netsuiteStatus: 'SENT_INVOICE' }, /invoiced/],
    ['marked sent', { detailPacket: { invoiceSend: { status: 'SENT' } } }, /invoiced/],
  ])('refuses to correct a ticket that is %s', async (_n, over, message) => {
    const { service, prisma } = setup(existing(over));
    const call = service.correctTicket('u1', 'a1', { lineItems: lines });
    await expect(call).rejects.toBeInstanceOf(ConflictException);
    await expect(call).rejects.toThrow(message);
    expect(prisma.salesTicket.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['submitted', { status: 'SUBMITTED' }],
    ['under review', { status: 'UNDER_REVIEW' }],
    ['adjusted', { status: 'ADJUSTED' }],
    ['returned', { status: 'RETURNED' }],
    ['returned after it was invoiced', { status: 'RETURNED', netsuiteStatus: 'CORRECTED_NETSUITE' }],
  ])('still corrects a ticket that is %s', async (_n, over) => {
    const { service, db } = setup(existing(over));
    const res = await service.correctTicket('u1', 'a1', { lineItems: lines });
    expect(res.data).toEqual({ id: 't1', code: 'ST-M-1', status: 'SUBMITTED', amount: 810, verifiedBy: 'T. TECH', verifiedAt: expect.any(String) as string });
    expect(db.ticket).toMatchObject({ status: 'SUBMITTED', submittedValue: 810 });
  });

  it('counts neither miles nor days as hours, and takes the hourly rate from the first hourly line', async () => {
    const { service, db } = setup(null);
    const mixed = [
      { item: 'Mileage 42.5 mi', hours: 42.5, rate: 1 },
      { item: 'Trailer (per day)', hours: 3, rate: 50 },
      { item: 'Technician labor', hours: 2, rate: 95 },
    ];
    await service.createTicket('u1', 'a1', { lineItems: mixed });
    expect(db.ticket).toMatchObject({ submittedHours: 2, submittedRate: 95, submittedValue: 382.5 });
    const milesOnly = setup(existing());
    await milesOnly.service.correctTicket('u1', 'a1', { lineItems: mixed.slice(0, 1) });
    expect(milesOnly.db.ticket).toMatchObject({ submittedHours: 0, submittedRate: 0, submittedValue: 42.5 });
  });

  it('keeps the office packet and adds to its audit notes', async () => {
    const { service, db } = setup(
      existing({
        status: 'RETURNED',
        returnNote: 'Wrong hours',
        detailPacket: {
          auditNotes: [{ title: 'Sales Ticket Saved', when: 'x', detail: 'OFFICE' }],
          vendorPos: { items: [1] },
          lines,
        },
      }),
    );
    await service.correctTicket('u1', 'a1', { lineItems: lines, notes: 'Fixed' });
    const packet = db.ticket!.detailPacket as Row & { auditNotes: Row[] };
    expect(packet).toMatchObject({ vendorPos: { items: [1] }, lineItems: stored, notes: 'Fixed' });
    expect(packet).not.toHaveProperty('lines');
    expect(packet.auditNotes.map((n) => n.title)).toEqual(['Corrected by Technician', 'Sales Ticket Saved']);
    expect(packet.auditNotes[0].detail).toBe('T. TECH - $100.00 -> $810.00 - Returned for: Wrong hours');
  });

  it('sent again: a discount stays, a correction comes off, and the version before keeps both with why it came back', async () => {
    const office = (id: string, kind: string, amount: number) => ({ id, kind, amount, reason: `QA ${kind}`, createdByName: 'QA BOSS', createdAt: new Date(0) });
    const { service, db, prisma } = setup(
      existing({
        status: 'RETURNED', returnNote: 'Wrong hours', returnedByName: 'QA BOSS', corrections: [{ field: 'HOURS' }], approvalStatus: 'CORRECTION_REQUESTED', adjustedValue: 60,
        officeLines: [office('d', 'DISCOUNT', -10), office('c', 'CORRECTION', -30)],
        detailPacket: { lineItems: [{ item: 'Technician labor', qty: 10, rate: 10, amount: 100 }], notes: 'First', verifiedBy: 'T. TECH', verifiedAt: '2026-12-01T10:00:00.000Z' },
      }),
    );
    await service.correctTicket('u1', 'a1', { lineItems: lines });
    expect(db.ticket).toMatchObject({ status: 'SUBMITTED', submittedValue: 810, adjustedValue: 800, approvalStatus: 'PENDING_REVIEW', returnNote: null, dueBackBy: null });
    expect(prisma.salesTicketOfficeLine.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['c'] } } }));
    expect(prisma.salesTicketVersion.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        version: 1, sentByName: 'T. TECH', notes: 'First', submittedValue: 100, total: 60, returnNote: 'Wrong hours', corrections: [{ field: 'HOURS' }],
        lines: [{ item: 'Technician labor', qty: 10, rate: 10, amount: 100 }],
        officeLines: [expect.objectContaining({ id: 'd', kept: true }), expect.objectContaining({ id: 'c', kept: false })],
      }) as unknown,
    });
  });

  it('refuses when the office changed the ticket after it was read', async () => {
    const { service, db, prisma } = setup(existing());
    prisma.salesTicket.findFirst.mockImplementationOnce(() => {
      const read = { officeLines: [], ...db.ticket } as never;
      db.ticket = { ...db.ticket, status: 'APPROVED', updatedAt: new Date() };
      return Promise.resolve(read);
    });
    await expect(service.correctTicket('u1', 'a1', { lineItems: lines })).rejects.toBeInstanceOf(ConflictException);
    expect(db.ticket!.status).toBe('APPROVED');
  });

  it.each(['new', 'saved before the fix'])(
    'shows the field lines and one total in the office detail and the invoice (%s)',
    async (kind) => {
      const { service, db, prisma } = setup(null);
      await service.createTicket('u1', 'a1', { lineItems: lines });
      if (kind !== 'new') db.ticket!.detailPacket = { lines, notes: null };
      // The database works out what the ticket comes to and where it stands: test/ticket-return and test/billing.
      prisma.$queryRaw.mockImplementation((query: Prisma.Sql) =>
        Promise.resolve(query.sql?.includes('"noInvoice"') ? [{ id: 'new', total: Number(db.ticket!.submittedValue), state: 'approval', status: 'SUBMITTED' }] : []),
      );
      const detail = await new SalesTicketsService(prisma as never, {} as never).getOne('new');
      expect(detail.data.detail).toMatchObject({
        documents: [
          {
            lines: stored.map((l) => ({
              item: l.item,
              quantity: l.qty,
              unitPrice: l.rate,
              total: l.amount,
            })),
            linesTotal: 810,
            total: 810,
          },
        ],
        total: 810,
      });
      expect(detail.data.amount).toBe(810);
      const invoice = await new InvoicesService(prisma as never).preview('new');
      expect(invoice.data).toMatchObject({ lineItems: stored, subtotal: 810, total: 810 });
    },
  );
});

describe('mobile closeout', () => {
  it('refuses to re-open an accepted closeout', async () => {
    const { service, db } = setup(null, { id: 'r1', status: 'ACCEPTED' });
    const call = service.submitCloseout('u1', 'a1', {});
    await expect(call).rejects.toBeInstanceOf(ConflictException);
    await expect(call).rejects.toThrow(/already accepted/);
    expect(db.closeout).toEqual({ id: 'r1', status: 'ACCEPTED' });
  });

  it('refuses when it is accepted while the technician submits', async () => {
    const { service, db, prisma } = setup(null, { id: 'r1', status: 'ACCEPTED' });
    prisma.closeoutReview.findUnique.mockResolvedValueOnce({ id: 'r1', status: 'PENDING' });
    await expect(service.submitCloseout('u1', 'a1', {})).rejects.toBeInstanceOf(ConflictException);
    expect(db.closeout!.status).toBe('ACCEPTED');
  });

  it.each([null, 'PENDING', 'RETURNED', 'HELD'])('still submits when the closeout is %s', async (status) => {
    const before = Date.now();
    const { service, db } = setup(null, status ? { id: 'r1', status, submittedAt: new Date(0) } : null);
    const res = await service.submitCloseout('u1', 'a1', { notes: 'Done' });
    expect(res.data).toEqual({ id: status ? 'r1' : 'new', status: 'SUBMITTED' });
    expect(db.closeout).toMatchObject({ status: 'PENDING', submissionNote: 'Done' });
    // Sent again: the office reads the time of this round.
    expect((db.closeout!.submittedAt as Date).getTime()).toBeGreaterThanOrEqual(before);
  });
});
