import { SalesTicketStatus } from '@prisma/client';
import { readOnlyReason, valueAtRate } from './sales-tickets.service';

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
    ).toMatch(/before the platform/);
    expect(
      readOnlyReason({
        status: SalesTicketStatus.SUBMITTED,
        netsuiteStatus: 'PRE_PLATFORM',
      }),
    ).toMatch(/before the platform/);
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
