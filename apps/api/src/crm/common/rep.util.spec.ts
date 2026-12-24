import { activityRepWhere, quoteOwnerWhere } from './rep.util';

describe('rep filters', () => {
  it('match a user by id, or a rep with no login by name (any case) only on rows without a user', () => {
    expect(activityRepWhere('JANE DOE')).toEqual({
      OR: [{ repId: 'JANE DOE' }, { repId: null, repName: { equals: 'JANE DOE', mode: 'insensitive' } }],
    });
    expect(quoteOwnerWhere('u-1')).toEqual({
      OR: [{ ownerId: 'u-1' }, { ownerId: null, ownerName: { equals: 'u-1', mode: 'insensitive' } }],
    });
  });
});
