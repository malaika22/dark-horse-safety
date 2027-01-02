import { OfficeAlertsService } from './office-alerts.service';

describe('Settings, Notifications', () => {
  const setUp = (on: { inApp: string[]; email: string[] }, sent: object = { sent: true }) => {
    const marks = new Set<string>();
    const last = jest.fn();
    const prisma = {
      notificationPreference: { findMany: ({ where }: { where: { inApp?: true } }) => Promise.resolve((where.inApp ? on.inApp : on.email).map((code) => ({ code }))) },
      timeEditRequest: { findMany: () => Promise.resolve([{ id: 'r1' }, { id: 'r2' }]) },
      payCycle: { findMany: () => Promise.resolve([{ id: 'c1' }]) },
      user: { findMany: () => Promise.resolve([{ email: 'a@x.test' }, { email: 'b@x.test' }]) },
      sentMark: {
        createManyAndReturn: ({ data }: { data: { key: string }[] }) => Promise.resolve(data.filter(({ key }) => !marks.has(key) && marks.add(key))),
        upsert: last,
      },
    };
    const mail = { sendCrmEmail: jest.fn().mockResolvedValue(sent) };
    return { mail, last, alerts: new OfficeAlertsService(prisma as never, mail as never, { get: (_: string, d: string) => d } as never) };
  };
  it('puts only what is switched on in the bell', async () => {
    expect(await setUp({ inApp: ['NP-02'], email: [] }).alerts.bell()).toEqual([expect.objectContaining({ id: 'time-edits', title: '2 time corrections from technicians to decide' })]);
    expect(await setUp({ inApp: [], email: ['NP-02'] }).alerts.bell()).toEqual([]);
  });
  it('emails each thing once to every manager, the daily ones after 7 AM', async () => {
    const { alerts, mail } = setUp({ inApp: [], email: ['NP-02', 'NP-06'] });
    await alerts.emailNew(new Date('2027-01-05T12:00:00Z')); // 6 AM yard time
    expect(mail.sendCrmEmail).toHaveBeenCalledTimes(2);
    await alerts.emailNew(new Date('2027-01-05T13:30:00Z'));
    expect(mail.sendCrmEmail).toHaveBeenCalledTimes(4);
    await alerts.emailNew(new Date('2027-01-06T13:30:00Z'));
    expect(mail.sendCrmEmail).toHaveBeenCalledTimes(4);
  });
  it('keeps why the email did not arrive', async () => {
    const { alerts, last } = setUp({ inApp: [], email: ['NP-02'] }, { sent: false, reason: 'Test mode.' });
    await alerts.emailNew();
    expect(last).toHaveBeenCalledWith(expect.objectContaining({ update: expect.objectContaining({ problem: 'Test mode.' }) as object }));
  });
});
