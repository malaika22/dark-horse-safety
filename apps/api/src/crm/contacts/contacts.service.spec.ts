import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { ownedCustomerIds } from '../common/contact-matches';
import { ContactsService } from './contacts.service';

type Svc = {
  where(q: object): Promise<{ AND: unknown[] }>;
  syncPrimary(tx: unknown, id: string, customerId: string | null, isPrimary: boolean): Promise<void>;
  update: ContactsService['update'];
  unlink: ContactsService['unlink'];
  archive: ContactsService['archive'];
};
const service = (prisma: unknown, record: unknown = jest.fn()) =>
  new ContactsService(prisma as never, {} as never, {} as never, { record } as never, {} as never, {} as never) as unknown as Svc;
const boss = { id: 'u1', role: 'SUPERVISOR' } as AuthUser;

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
  const contact = (over: object) => ({ id: 'k1', code: 'CON-0001', fullName: 'QA', customers: [], ...over });
  const prisma = (existing: object) => {
    const db = {
      $transaction: (run: (tx: unknown) => unknown) => run(db),
      contact: {
        findUnique: jest.fn(async () => ({ ...existing })),
        update: jest.fn(async (args: { data: object }) => Object.assign(existing, args.data)),
      },
      contactCustomer: { deleteMany: jest.fn(), createMany: jest.fn(), updateMany: jest.fn() },
    };
    return db;
  };

  it.each([true, false])('an edit keeps isPrimary=%s', async (isPrimary) => {
    const db = prisma(contact({ isPrimary, primaryCustomerId: 'c1' }));
    const svc = service(db);
    const sync = jest.spyOn(svc, 'syncPrimary').mockResolvedValue(undefined);
    await svc.update('k1', { notes: 'x', primaryCustomerId: 'c1', customerLinks: [{ customerId: 'c1', isPrimary: true }] } as never, boss);
    expect(sync).toHaveBeenCalledWith(db, 'k1', 'c1', isPrimary);
  });

  it('taking a contact off its main customer passes "main" to the next one; off another customer leaves it', async () => {
    const link = (customerId: string) => ({ customerId, customer: { name: customerId } });
    const main = prisma(contact({ isPrimary: true, primaryCustomerId: 'c1', customers: [link('c1'), link('c2')] }));
    await service(main).unlink('k1', 'c1', boss);
    expect(main.contactCustomer.deleteMany).toHaveBeenCalledWith({ where: { contactId: 'k1', customerId: 'c1' } });
    expect(main.contact.update).toHaveBeenCalledWith({ where: { id: 'k1' }, data: { primaryCustomerId: 'c2', isPrimary: false } });
    const other = prisma(contact({ isPrimary: true, primaryCustomerId: 'c1', customers: [link('c1'), link('c2')] }));
    await service(other).unlink('k1', 'c2', boss);
    expect(other.contact.update).not.toHaveBeenCalled();
  });

  it("archives the app's own contact and writes it down, never one from the client's files", async () => {
    const record = jest.fn();
    await service(prisma(contact({ status: 'ACTIVE' })), record).archive('k1', boss);
    expect(record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      type: 'CONTACT', id: 'k1', action: 'CONTACT_ARCHIVED', user: boss,
      old: expect.objectContaining({ status: 'ACTIVE' }), new: expect.objectContaining({ status: 'ARCHIVED' }),
    }));
    const client = () => prisma(contact({ code: 'CON-H-0a1b2c3d', status: 'ACTIVE' }));
    await expect(service(client()).archive('k1', boss)).rejects.toThrow(/client's records/);
    await expect(service(client()).update('k1', { status: 'ARCHIVED' } as never, boss)).rejects.toThrow(/client's records/);
  });

  it('making a contact primary demotes the customer\'s other primary contact', async () => {
    const db = {
      contactCustomer: { updateMany: jest.fn((a) => ['ccUpdate', a]), upsert: jest.fn((a) => ['ccUpsert', a]) },
      contact: { updateMany: jest.fn((a) => ['cUpdateMany', a]), update: jest.fn((a) => ['cUpdate', a]) },
    };
    await service({}).syncPrimary(db, 'k1', 'c1', true);
    expect(db.contact.updateMany).toHaveBeenCalledWith({
      where: { primaryCustomerId: 'c1', isPrimary: true, id: { not: 'k1' } },
      data: { isPrimary: false },
    });
    expect(db.contact.update).toHaveBeenCalledWith({ where: { id: 'k1' }, data: { isPrimary: true } });
  });
});

describe('same-name contacts under one customer', () => {
  const k = (id: string, isPrimary = false, primaryCustomerId: string | null = 'c1', links: string[] = []) => ({
    id,
    isPrimary,
    primaryCustomerId,
    customers: links.map((customerId) => ({ customerId })),
  });

  it('only one of them gets the work orders: the lowest id', () => {
    expect(ownedCustomerIds(k('a'), [k('b')], ['c1'])).toEqual(['c1']);
    expect(ownedCustomerIds(k('b'), [k('a')], ['c1'])).toEqual([]);
  });

  it('the customer\'s primary contact wins over a lower id', () => {
    expect(ownedCustomerIds(k('b', true), [k('a')], ['c1'])).toEqual(['c1']);
    expect(ownedCustomerIds(k('a'), [k('b', true)], ['c1'])).toEqual([]);
  });

  it('a twin under another customer does not take this customer\'s work orders', () => {
    expect(ownedCustomerIds(k('b', false, 'c1', ['c2']), [k('a', false, 'c2')], ['c1', 'c2'])).toEqual(['c1']);
  });
});
