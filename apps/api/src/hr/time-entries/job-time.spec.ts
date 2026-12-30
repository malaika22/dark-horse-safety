import { onlyTicket, tieJobTime } from './job-time';

describe("the ticket of a job's time", () => {
  it('is the only ticket of the job, and nothing when there is none or several', () => {
    expect(onlyTicket(['a'])).toBe('a');
    expect(onlyTicket([])).toBeNull();
    expect(onlyTicket(['a', 'b'])).toBeNull();
  });

  const db = (tickets: string[]) => {
    const updateMany = jest.fn().mockResolvedValue({ count: 2 });
    return {
      updateMany,
      db: {
        salesTicket: {
          findMany: jest.fn().mockResolvedValue(tickets.map((id) => ({ id }))),
        },
        timeEntry: { updateMany },
      } as never,
    };
  };

  it('gives the app entries without a ticket the only ticket; never a client row', async () => {
    const { db: one, updateMany } = db(['t1']);
    expect(await tieJobTime(one, 'job')).toBe(2);
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        workOrderId: 'job',
        importKey: null,
        source: { not: 'IMPORTED' },
        salesTicketId: null,
      },
      data: { salesTicketId: 't1' },
    });
  });

  it('takes the ticket off when the job has several, and writes nothing when it has none', async () => {
    const several = db(['t1', 't2']);
    await tieJobTime(several.db, 'job');
    expect(several.updateMany).toHaveBeenCalledWith({
      where: {
        workOrderId: 'job',
        importKey: null,
        source: { not: 'IMPORTED' },
        salesTicketId: { not: null },
      },
      data: { salesTicketId: null },
    });
    const none = db([]);
    expect(await tieJobTime(none.db, 'job')).toBe(0);
    expect(none.updateMany).not.toHaveBeenCalled();
  });
});
