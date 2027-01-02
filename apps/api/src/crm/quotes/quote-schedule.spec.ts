import { emailNotSent } from '../../auth/mail.service';
import { QuotesService, scheduleProblem } from './quotes.service';

const now = new Date('2027-01-05T15:00:00Z');
const quote = { id: 'q1', status: 'DRAFT', scheduledSendAt: new Date('2027-01-05T14:59:00Z'), scheduledTo: 'jo@customer.test', scheduledSubject: null, scheduledMessage: null, scheduledAttachmentIds: ['a1'], scheduledAttachPdf: true };

describe('scheduled quotes', () => {
  const run = async (row: object, send: () => Promise<unknown>, taken = 1) => {
    const prisma = { quote: { findMany: jest.fn().mockResolvedValue([{ ...quote, ...row }]), updateMany: jest.fn().mockResolvedValue({ count: taken }), update: jest.fn() } };
    const service = new QuotesService(...([prisma] as unknown as ConstructorParameters<typeof QuotesService>));
    const sent = jest.spyOn(service, 'send').mockImplementation(send as never);
    return { ...(await service.sendDueScheduled(now)).data, sent, prisma };
  };
  it('sends one that is due, with its files', async () => {
    const { results, sent, prisma } = await run({}, () => Promise.resolve({}));
    expect(results).toEqual([{ id: 'q1', ok: true }]);
    expect(sent).toHaveBeenCalledWith('q1', expect.objectContaining({ to: 'jo@customer.test', attachmentIds: ['a1'], attachPdf: true, schedule: 'now' }));
    expect(prisma.quote.update).not.toHaveBeenCalled();
  });
  it('keeps why it was not sent', async () => {
    const { results, prisma } = await run({}, () => Promise.reject(emailNotSent('Refused.')));
    expect(results).toEqual([{ id: 'q1', ok: false, error: 'Refused.' }]);
    expect(prisma.quote.update).toHaveBeenCalledWith({ where: { id: 'q1' }, data: { scheduledError: 'Refused.' } });
  });
  it('leaves one that somebody else took', async () => expect((await run({}, () => Promise.resolve({}), 0)).sent).not.toHaveBeenCalled());
  it('does not send a decided quote or one from days ago', async () => {
    expect(scheduleProblem({ status: 'WON', scheduledSendAt: now }, now)).toContain('already won');
    expect((await run({ scheduledSendAt: new Date('2027-01-01T00:00:00Z') }, () => Promise.resolve({}))).sent).not.toHaveBeenCalled();
  });
});
