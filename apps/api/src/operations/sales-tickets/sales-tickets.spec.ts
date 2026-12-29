import { SalesTicketStatus } from '@prisma/client';
import {
  readOnlyReason,
  SalesTicketsService,
  ticketVendorPos,
  valueAtRate,
} from './sales-tickets.service';

describe('ticketVendorPos', () => {
  const line = (
    code: string,
    lineTotal: number | null,
    unitPrice: number | null,
  ) => ({
    code,
    poNumber: '2024 67000361-PO',
    submissionNumber: null,
    vendorName: code === 'PO-1' ? null : 'LEEK',
    purchaseType: 'RESALE',
    billedBackToCustomer: null,
    quantity: 1,
    unitPrice,
    lineTotal,
  });
  // ST-46002666: two item rows of one PO, each carrying the form total $564.95 = $357.98 + $206.97.
  it('shows one row per PO with the repeated total counted once', () => {
    expect(
      ticketVendorPos([
        line('PO-1', 564.95, 357.98),
        line('PO-2', 564.95, 206.97),
      ]),
    ).toEqual([
      {
        code: 'PO 2024 67000361-PO',
        status: 'LEEK · RESALE · $564.95',
        tone: 'neutral',
      },
    ]);
  });
  it('keeps different POs apart and leaves out an unknown amount', () => {
    const other = {
      ...line('PO-3', null, null),
      poNumber: null,
      quantity: null,
    };
    expect(
      ticketVendorPos([line('PO-1', 10, 10), other]).map((p) => p.code),
    ).toEqual(['PO 2024 67000361-PO', 'PO-3']);
    expect(ticketVendorPos([other])[0].status).toBe('LEEK · RESALE');
  });
});

describe('valueAtRate', () => {
  // ST-46006735: 9 h at $75 plus an air truck and mileage, $1,077 in all.
  it('keeps the ticket value at an unchanged rate', () => {
    expect(valueAtRate(1077, 75, 9, 75)).toBe(1077);
  });
  it('changes only the hourly lines, keeping mileage and rentals', () => {
    expect(valueAtRate(1077, 75, 9, 85)).toBe(1167);
    expect(valueAtRate(1077, 75, 9, 70)).toBe(1032);
  });
  it('rounds to cents', () => {
    expect(valueAtRate(100.1, 33.33, 1.5, 33.34)).toBe(100.12);
  });
});

describe('readOnlyReason', () => {
  it('locks client history and approved tickets', () => {
    expect(
      readOnlyReason({
        status: SalesTicketStatus.APPROVED,
        netsuiteStatus: 'PRE_PLATFORM',
      }),
    ).toMatch(/^Client history/);
    expect(
      readOnlyReason({
        status: SalesTicketStatus.SUBMITTED,
        netsuiteStatus: 'PRE_PLATFORM',
      }),
    ).toMatch(/^Client history/);
    expect(
      readOnlyReason({
        status: SalesTicketStatus.APPROVED,
        netsuiteStatus: null,
      }),
    ).toMatch(/approved/);
    expect(
      readOnlyReason({
        status: SalesTicketStatus.RETURNED,
        netsuiteStatus: null,
      }),
    ).toMatch(/technician/);
  });
  it('leaves tickets under review open', () => {
    expect(
      readOnlyReason({
        status: SalesTicketStatus.SUBMITTED,
        netsuiteStatus: null,
      }),
    ).toBeNull();
    expect(
      readOnlyReason({
        status: SalesTicketStatus.ADJUSTED,
        netsuiteStatus: 'NOT_SENT',
      }),
    ).toBeNull();
  });
});

describe('the sales ticket page', () => {
  // Everything here is made up.
  const line = (sales_ticket: string, item: string, quantity: number) => ({
    sales_ticket,
    item,
    quantity,
    unit_price: 2,
    line_total: quantity * 2,
  });
  const ticket = {
    id: 't1',
    code: 'ST-1',
    submissionNumber: 'S-1',
    customerId: 'c1',
    workOrderId: 'w1',
    status: 'APPROVED',
    netsuiteStatus: 'PRE_PLATFORM',
    serviceItem: 'TEST',
    submittedRate: 0,
    submittedHours: 0,
    submittedValue: 24,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    customer: { id: 'c1', name: 'TEST CO' },
    workOrder: { id: 'w1', code: '99000001' },
    employee: null,
    detailPacket: null,
  };
  const payload = {
    contact_name: 'Test Contact',
    contact_phone: '432-555-0111',
    tech_name: 'TEST TECH',
    sales_ticket_numbers: ['A', 'B'],
    sales_line_items: [
      line('A', '300-0002 MILEAGE (ROUND TRIP) - FIELD', 10),
      line('B', 'Rig Inspection', 2),
    ],
  };
  const known: Record<string, unknown> = {
    'salesTicket.findFirst': ticket,
    'customer.findUnique': {
      name: 'TEST CO',
      phone: '432-555-0122',
      billingAddress: '1 Main St',
      createdAt: new Date(0),
    },
    'timeEntry.aggregate': { _min: {}, _max: {} },
  };
  const writes: string[] = [];
  const prisma = new Proxy(
    {},
    {
      get: (_, model: string) =>
        model === '$queryRaw'
          ? (sql: TemplateStringsArray) =>
              Promise.resolve(
                Array.isArray(sql) && sql.join('').includes("'work_order'")
                  ? [{ payload }]
                  : [],
              )
          : new Proxy(
              {},
              {
                get: (__, method: string) => () => {
                  if (/create|update|delete|upsert/.test(method))
                    writes.push(`${model}.${method}`);
                  return Promise.resolve(
                    known[`${model}.${method}`] ??
                      (/^find(First|Unique)/.test(method) ? null : []),
                  );
                },
              },
            ),
    },
  );

  it('gives every phone and address in full, and writes nothing', async () => {
    const { data } = await new SalesTicketsService(prisma as never, {} as never).getOne('t1');
    expect(data.detail.company).toMatchObject({
      phone: '432-555-0122',
      billingAddress: '1 Main St',
    });
    expect(data.detail.site).toMatchObject({
      contact: 'Test Contact',
      contactPhone: '432-555-0111',
    });
    expect(JSON.stringify(data)).not.toMatch(/•|masked/);
    expect(writes).toEqual([]);
  });

  it('groups the lines by ticket, with the unit the item names', async () => {
    const { data } = await new SalesTicketsService(prisma as never, {} as never).getOne('t1');
    expect(
      data.detail.documents.map((d) => [d.number, d.total, d.lines[0].unit]),
    ).toEqual([
      ['A', 20, 'MILE'],
      ['B', 4, null],
    ]);
    expect(data.detail).toMatchObject({
      total: 24,
      clientNumbers: ['A', 'B'],
      crew: [{ id: null, name: 'TEST TECH' }],
      hasJobPage: true,
    });
  });
});
