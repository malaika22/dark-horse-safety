import { SalesTicketStatus } from '@prisma/client';
import {
  readOnlyReason,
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
