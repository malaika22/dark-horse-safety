import { InvoicesService } from './invoices.service';

describe('InvoicesService.send (mark as sent)', () => {
  it('stores the user-marked send without claiming NetSuite got it', async () => {
    const ticket = {
      id: 't1',
      code: 'ST-1001',
      detailPacket: {},
      submittedValue: 100,
      adjustedValue: null,
      customer: { name: 'ACME' },
    };
    const prisma = {
      salesTicket: {
        findFirst: jest.fn().mockResolvedValue(ticket),
        update: jest.fn().mockResolvedValue(ticket),
      },
      workOrder: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([{ id: 't1', total: 100, state: 'ready', status: 'APPROVED' }]),
    };
    const service = new InvoicesService(prisma as never);
    const res = await service.send('t1', { recipient: 'AP - ap@acme.test', subject: 'Invoice' });

    expect(res.data.ok).toBe(true);
    const [[{ data }]] = prisma.salesTicket.update.mock.calls as Array<
      [{ data: { detailPacket: { invoiceSend: { status: string } } } }]
    >;
    expect(data.detailPacket.invoiceSend.status).toBe('SENT');
    expect(data).not.toHaveProperty('netsuiteStatus');
    expect(data).not.toHaveProperty('workflowStep');
  });
});
