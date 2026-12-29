import {
  BbsDetailsService,
  matchCard,
  nameKey,
  otherCards,
} from './bbs-details';
import { mapObservation } from './safety-live.sync';
import type { PrismaService } from '../../prisma/prisma.service';

const oil = { id: 'c1', name: 'TEST OIL & GAS, LLC' };
const water = { id: 'c2', name: 'TEST WATER' };
const pad = { id: 's1', name: 'Pad 7-A', customer: oil };
const job = (
  code: string,
  customer = oil,
  location: { id: string; name: string } | null = pad,
) => ({ id: code, code, jobType: 'STANDBY', customer, location });
const card = { customer: 'Test Oil and Gas LLC', site: 'PAD 7 A' };

const cardRow = (
  id: string,
  date: string,
  extra: Record<string, unknown> = {},
) =>
  mapObservation(
    {
      observation_id: id,
      date,
      observer: 'Ana Lee',
      employee_name: 'Ana Lee',
      classification: 'SAFE',
      customer_name: card.customer,
      location: card.site,
      ...extra,
    },
    new Map(),
  );

describe('BBS card matching', () => {
  it('compares whole names, whatever the case and signs', () => {
    expect(nameKey(' Test Oil & Gas, LLC ')).toBe('test oil and gas llc');
    expect(
      matchCard({ customer: 'Test Oil' }, [oil], [], [job('J1')]),
    ).toMatchObject({
      customer: null,
      customersWithName: 0,
      job: { exact: [], near: [] },
    });
  });

  it('finds the customer, its site and the one job of that day', () => {
    const found = matchCard(
      card,
      [oil, water],
      [pad],
      [job('J1'), job('J2', oil, null), job('J3', water, null)],
    );
    expect(found.customer).toEqual(oil);
    expect(found.site).toEqual({ ...pad, own: true });
    expect(found.job).toEqual({ exact: [job('J1')], near: [] });
  });

  it('keeps several exact jobs apart from one', () => {
    expect(
      matchCard(card, [oil], [pad], [job('J1'), job('J2')]).job.exact,
    ).toHaveLength(2);
  });

  it('without an exact job, says what a job of that day shares with the card', () => {
    const { job: jobs, site } = matchCard(
      { customer: 'Test Water', site: card.site },
      [water],
      [pad],
      [job('J1'), job('J2', water, null), job('J3', oil, null)],
    );
    expect(jobs.exact).toEqual([]);
    expect(jobs.near.map((row) => [row.code, row.same])).toEqual([
      ['J1', 'site'],
      ['J2', 'customer'],
    ]);
    expect(site).toEqual({ ...pad, own: false });
  });

  it('picks between customers of one name only by the site', () => {
    const twin = { ...oil, id: 'c9' };
    expect(matchCard(card, [oil, twin], [pad], []).customer).toEqual(oil);
    expect(
      matchCard({ customer: card.customer }, [oil, twin], [], []),
    ).toMatchObject({ customer: null, customersWithName: 2 });
  });

  it('a card with no customer and site matches nothing, not other blanks', () => {
    expect(
      matchCard(
        {},
        [{ id: 'x', name: '.' }],
        [{ id: 'y', name: '-', customer: oil }],
        [job('J1', oil, null)],
      ),
    ).toEqual({
      customer: null,
      customersWithName: 0,
      site: null,
      job: { exact: [], near: [] },
    });
  });
});

describe('other cards', () => {
  it('lists the same person and the same place, newest first, without the card itself', () => {
    const self = cardRow('A', '2026-01-02');
    const cards = [
      self,
      cardRow('B', '2026-01-01', { customer_name: 'Else', location: 'Else' }),
      cardRow('C', '2026-01-03', {
        classification: 'AT-RISK',
        observer: 'Al Lee',
      }),
      cardRow('D', '2026-01-04', { customer_name: '', location: '' }),
    ];
    const found = otherCards(self, cards);
    expect(found.sameObserver.map((row) => row.id)).toEqual(['D', 'B']);
    expect(found.samePlace).toEqual([
      {
        id: 'C',
        dateOn: '2026-01-03',
        atRisk: true,
        observer: 'Al Lee',
        customer: card.customer,
        site: card.site,
      },
    ]);
  });
});

describe('BBS card shape', () => {
  it('keeps the signature apart from the pictures, and the names as the card has them', () => {
    const photo = (kind: string) => ({
      url: `https://test/${kind}`,
      kind,
      formName: 'CARD',
      columnName: kind,
    });
    const row = mapObservation(
      { observation_id: 'A', observer: 'Ana Lee', location: '' },
      new Map([['A', [photo('signature'), photo('photo/attachment')]]]),
    );
    expect(row.photos.map((item) => item.url)).toEqual([
      'https://test/photo/attachment',
    ]);
    expect(row.signatures?.map((item) => item.url)).toEqual([
      'https://test/signature',
    ]);
    expect([row.observerName, row.customer, row.site]).toEqual([
      'Ana Lee',
      undefined,
      undefined,
    ]);
  });

  it('reads the links of one card, the person by either order of the name', async () => {
    const list = (rows: unknown[]) => ({
      findMany: jest.fn().mockResolvedValue(rows),
    });
    const prisma = {
      customer: list([oil]),
      location: list([pad]),
      workOrder: list([job('J1')]),
      employee: list([
        { id: 'e1', displayName: 'LEE, ANA' },
        { id: 'e2', displayName: 'LEE, AL' },
      ]),
    };
    const self = cardRow('A', '2026-01-02');
    const links = await new BbsDetailsService(
      prisma as unknown as PrismaService,
    ).links(self, [self]);
    expect(links).toEqual({
      observerId: 'e1',
      customer: oil,
      customersWithName: 1,
      site: { ...pad, own: true },
      job: { exact: [job('J1')], near: [] },
      sameObserver: [],
      samePlace: [],
    });
  });

  it("uses an app card's typed site, and never a client card's customer as a site", async () => {
    const none = { findMany: jest.fn().mockResolvedValue([]) };
    const location = { findMany: jest.fn().mockResolvedValue([pad]) };
    const service = new BbsDetailsService({
      customer: none,
      location,
      workOrder: none,
      employee: none,
    } as unknown as PrismaService);
    const client = cardRow('A', '2026-01-02', { location: '' });
    expect((await service.links(client, [])).site).toBeNull();
    expect(location.findMany).not.toHaveBeenCalled();
    const made = {
      ...client,
      readOnlyReason: undefined,
      customer: undefined,
      well: 'PAD 7-A',
    };
    expect((await service.links(made, [])).site).toEqual({
      ...pad,
      own: false,
    });
  });
});
