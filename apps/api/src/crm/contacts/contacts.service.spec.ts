import { ContactsService } from './contacts.service';

type Svc = {
  where(q: object): Promise<{ AND: unknown[] }>;
  syncPrimary(id: string, customerId: string | null, isPrimary: boolean): Promise<void>;
  update: ContactsService['update'];
};
const service = (prisma: unknown) => new ContactsService(prisma as never, {} as never, {} as never) as unknown as Svc;

describe('contact list filters', () => {
  it('"unassigned" means no rep on the contact and no owner on its customer', async () => {
    const { AND } = await service({}).where({ assignedRepId: 'unassigned' });
    expect(AND).toContainEqual({
      assignedRepId: null,
      OR: [
        { primaryCustomerId: null },
        { primaryCustomer: { assignedRepId: null, OR: [{ accountOwnerName: null }, { accountOwnerName: '' }] } },
      ],
    });
  });

  it('last activity filters on linked activities: one in range, none after it', async () => {
    const { AND } = await service({}).where({ lastActivityFrom: '2026-01-01', lastActivityTo: '2026-01-31' });
    const json = JSON.stringify(AND);
    expect(json).toContain('"some"');
    expect(json).toContain('"none"');
    expect(json).not.toContain('lastActivityAt');
  });

  it('a phone typed as shown matches by digits', async () => {
    const queryRaw = jest.fn(async () => [{ id: 'c1' }]);
    const { AND } = await service({ $queryRaw: queryRaw }).where({ q: '(432) 563' });
    expect(queryRaw).toHaveBeenCalled();
    expect(JSON.stringify(AND)).toContain('{"id":{"in":["c1"]}}');
  });
});

describe('contact primary flag', () => {
  const prisma = (existing: { isPrimary: boolean; primaryCustomerId: string }) => ({
    contact: {
      findUnique: jest.fn(async () => existing),
      update: jest.fn(async () => ({ id: 'k1', primaryCustomerId: existing.primaryCustomerId })),
      findUniqueOrThrow: jest.fn(async () => ({ id: 'k1' })),
    },
    contactCustomer: { deleteMany: jest.fn(), createMany: jest.fn() },
  });

  it.each([true, false])('an edit keeps isPrimary=%s', async (isPrimary) => {
    const svc = service(prisma({ isPrimary, primaryCustomerId: 'c1' }));
    const sync = jest.spyOn(svc, 'syncPrimary').mockResolvedValue(undefined);
    await svc.update('k1', { notes: 'x', primaryCustomerId: 'c1', customerLinks: [{ customerId: 'c1', isPrimary: true }] } as never);
    expect(sync).toHaveBeenCalledWith('k1', 'c1', isPrimary);
  });

  it('making a contact primary demotes the customer\'s other primary contact', async () => {
    const tx = jest.fn(async () => []);
    const db = {
      $transaction: tx,
      contactCustomer: { updateMany: jest.fn((a) => ['ccUpdate', a]), upsert: jest.fn((a) => ['ccUpsert', a]) },
      contact: { updateMany: jest.fn((a) => ['cUpdateMany', a]), update: jest.fn((a) => ['cUpdate', a]) },
    };
    await service(db).syncPrimary('k1', 'c1', true);
    expect(db.contact.updateMany).toHaveBeenCalledWith({
      where: { primaryCustomerId: 'c1', isPrimary: true, id: { not: 'k1' } },
      data: { isPrimary: false },
    });
    expect(db.contact.update).toHaveBeenCalledWith({ where: { id: 'k1' }, data: { isPrimary: true } });
  });
});
