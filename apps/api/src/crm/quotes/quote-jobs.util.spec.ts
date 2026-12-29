import {
  byLikelihood,
  itemKey,
  matchContacts,
  mayHaveComeFrom,
  phoneKey,
  sameItems,
} from './quote-jobs.util';
import { quoteSubject } from './quote-subject.util';

const charged = (...lines: [string, number][]) =>
  [{ lines: lines.map(([item, unitPrice]) => ({ item, unitPrice })) }] as never;

describe('possible jobs', () => {
  it('takes jobs from the quote day to 60 days after', () => {
    expect(mayHaveComeFrom('2026-01-01', '2026-01-01')).toBe(true);
    expect(mayHaveComeFrom('2026-01-01', '2026-03-02')).toBe(true);
    expect(mayHaveComeFrom('2026-01-01', '2026-03-03')).toBe(false);
    expect(mayHaveComeFrom('2026-01-01', '2025-12-31')).toBe(false);
    expect(mayHaveComeFrom('2026-01-01', null)).toBe(false);
  });

  it('knows an item without its code, brackets and plural', () => {
    expect(itemKey('DHS-1024 AIR TRUCK (RENTAL PER DAY)')).toBe(
      itemKey('Air Trucks'),
    );
    expect(itemKey('400-0010 ROUND TRIP MILEAGE')).toBe(itemKey('Miles'));
    expect(itemKey('AIR TRUCK')).not.toBe(itemKey('AIR TRAILER'));
  });

  it('names the items on both, telling ones first, with the same price', () => {
    const quote = [
      { item: '400-0010 ROUND TRIP MILEAGE', rate: '1.50' },
      { item: 'DHS-1024 AIR TRUCK (RENTAL PER DAY)', rate: '200.00' },
      { item: 'GAS MONITOR', rate: '30.00' },
    ];
    expect(
      sameItems(quote, charged(['Mileage', 1.5], ['Air Truck', 250])),
    ).toEqual([
      {
        item: 'DHS-1024 AIR TRUCK (RENTAL PER DAY)',
        samePrice: false,
        everyday: false,
      },
      { item: '400-0010 ROUND TRIP MILEAGE', samePrice: true, everyday: true },
    ]);
    expect(sameItems(quote, [])).toEqual([]);
  });

  it('puts a telling item before a nearer date', () => {
    const near = {
      days: 1,
      same: [{ item: 'MILEAGE', samePrice: true, everyday: true }],
    };
    const telling = {
      days: 40,
      same: [{ item: 'AIR TRUCK', samePrice: false, everyday: false }],
    };
    expect([near, telling].sort(byLikelihood)[0]).toBe(telling);
  });
});

describe('matchContacts', () => {
  const contact = (fullName: string, more = {}) => ({
    fullName,
    email: null,
    mobile: null,
    officePhone: null,
    ...more,
  });

  it('never matches by name alone', () => {
    expect(
      matchContacts([contact('Jane Doe')], {
        name: 'Jane Doe',
        email: null,
        phone: null,
      }),
    ).toEqual([]);
    expect(
      matchContacts([contact('Jane Doe')], {
        name: 'Jane Doe',
        email: 'jane@example.com',
        phone: '432-555-0100',
      }),
    ).toEqual([]);
  });

  it('matches by email or phone and says which, the same name first', () => {
    const found = matchContacts(
      [
        contact('John Roe', { mobile: '+1 432 555 0100' }),
        contact('Jane Doe', { email: 'JANE@example.com' }),
      ],
      { name: 'Jane Doe', email: 'jane@example.com', phone: '(432) 555-0100' },
    );
    expect(found.map(({ contact: c, by }) => [c.fullName, by])).toEqual([
      ['Jane Doe', ['email']],
      ['John Roe', ['phone']],
    ]);
  });

  it('needs a whole number', () => {
    expect(phoneKey('555-0100')).toBeNull();
    expect(phoneKey('1-432-555-0100 ext 4')).toBe('4325550100');
  });
});

describe('quoteSubject', () => {
  it('uses the job information, else the first items without codes', () => {
    expect(quoteSubject('Two wells,\nnorth', ['X'])).toBe('Two wells, north');
    expect(quoteSubject('N/A', ['AIR TRUCK'])).toBe('AIR TRUCK');
    expect(quoteSubject('N/a - more units', ['X'])).toBe('more units');
    expect(quoteSubject('Nonexplosive tools', ['X'])).toBe('Nonexplosive tools');
    expect(
      quoteSubject(null, [
        '400-0010 ROUND TRIP MILEAGE',
        'DHS-1024 AIR TRUCK (PER DAY)',
      ]),
    ).toBe('AIR TRUCK and ROUND TRIP MILEAGE');
    expect(
      quoteSubject(null, ['AIR TRUCK', 'GAS MONITOR', 'SCBA', 'AIR TRUCK']),
    ).toBe('AIR TRUCK, GAS MONITOR and 1 more');
    expect(quoteSubject(null, [])).toBeNull();
  });
});
