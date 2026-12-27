import { containsCi, orderByFrom } from './pagination.util';

describe('orderByFrom', () => {
  const map = { name: 'name', lastSync: 'lastSyncAt' };

  it('maps an allowed sort and always ends with an id tiebreaker', () => {
    expect(orderByFrom('lastSync', 'asc', map, { name: 'asc' })).toEqual([
      { lastSyncAt: 'asc' },
      { id: 'asc' },
    ]);
  });

  it('falls back for an unknown sort and still breaks ties on id', () => {
    expect(orderByFrom('bogus', undefined, map, { createdAt: 'desc' })).toEqual([
      { createdAt: 'desc' },
      { id: 'asc' },
    ]);
  });
});

describe('containsCi', () => {
  it('escapes LIKE wildcards so they match literally', () => {
    expect(containsCi(' 50%_off\\ ')).toEqual({ contains: '50\\%\\_off\\\\', mode: 'insensitive' });
    expect(containsCi('  ')).toBeUndefined();
  });
});
