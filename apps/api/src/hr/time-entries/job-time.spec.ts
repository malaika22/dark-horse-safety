import { ticketOfTime, tieJobTime } from './job-time';

const ticket = (id: string, employeeId: string | null = null) => ({
  id,
  employeeId,
});

describe("the ticket of a technician's time on a job", () => {
  it("is the technician's own ticket, else the job's only one, else none", () => {
    const [one, two] = [ticket('t1', 'ann'), ticket('t2', 'bob')];
    expect(ticketOfTime([], 'ann')).toBeNull();
    // One ticket for the whole crew.
    expect(ticketOfTime([one], 'bob')).toBe('t1');
    // Each technician filed one.
    expect(ticketOfTime([one, two], 'ann')).toBe('t1');
    expect(ticketOfTime([one, two], 'bob')).toBe('t2');
    // Nothing says which.
    expect(ticketOfTime([one, two], 'cid')).toBeNull();
    expect(ticketOfTime([one, ticket('t3', 'ann')], 'ann')).toBeNull();
    expect(ticketOfTime([ticket('t4'), ticket('t5')], 'ann')).toBeNull();
  });

  const db = (tickets: object[], entries: object[]) => {
    const update = jest.fn();
    const findMany = jest.fn().mockResolvedValue(entries);
    return {
      update,
      findMany,
      db: {
        salesTicket: { findMany: jest.fn().mockResolvedValue(tickets) },
        timeEntry: { findMany, update },
      } as never,
    };
  };

  it('writes only the app entries whose ticket is another one', async () => {
    const made = db(
      [ticket('t1', 'ann'), ticket('t2', 'bob')],
      [
        { id: 'a', employeeId: 'ann', salesTicketId: 't1' },
        { id: 'b', employeeId: 'bob', salesTicketId: 't1' },
        { id: 'c', employeeId: 'cid', salesTicketId: 't1' },
      ],
    );
    expect(await tieJobTime(made.db, 'job')).toBe(2);
    expect(made.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workOrderId: 'job',
          importKey: null,
          source: { not: 'IMPORTED' },
        },
      }),
    );
    expect(made.update.mock.calls).toEqual([
      [{ where: { id: 'b' }, data: { salesTicketId: 't2' } }],
      [{ where: { id: 'c' }, data: { salesTicketId: null } }],
    ]);
  });

  it('leaves everything alone on a job without a ticket', async () => {
    const none = db([], []);
    expect(await tieJobTime(none.db, 'job')).toBe(0);
    expect(none.findMany).not.toHaveBeenCalled();
  });
});
