import { activityRepWhere, defaultRepRange, quoteOwnerWhere } from './rep.util';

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

describe('defaultRepRange', () => {
  const today = new Date('2026-12-25T12:00:00');
  it('ends today when there is data in the last two weeks', () => {
    const r = defaultRepRange(today, [new Date('2026-12-20T12:00:00'), new Date('2026-05-27T12:00:00')]);
    expect(r.latest).toBe(false);
    expect(r.to.toDateString()).toBe(today.toDateString());
    expect(r.from.toDateString()).toBe(new Date('2026-12-12T12:00:00').toDateString());
  });
  it('ends on the latest data day when the data is older', () => {
    const r = defaultRepRange(today, [new Date('2026-09-16T12:00:00')]);
    expect(r.latest).toBe(true);
    expect(r.to.toDateString()).toBe(new Date('2026-09-16T12:00:00').toDateString());
    expect(r.from.toDateString()).toBe(new Date('2026-09-03T12:00:00').toDateString());
  });
  it('spans back to the kind that ends first, so activities that stop earlier than quotes still show', () => {
    const r = defaultRepRange(today, [new Date('2026-05-27T12:00:00'), new Date('2026-09-10T12:00:00'), new Date('2026-09-16T12:00:00')]);
    expect(r.latest).toBe(true);
    expect(r.to.toDateString()).toBe(new Date('2026-09-16T12:00:00').toDateString());
    expect(r.from.toDateString()).toBe(new Date('2026-05-14T12:00:00').toDateString());
  });
  it('ends today when there is no data at all', () => {
    expect(defaultRepRange(today, []).latest).toBe(false);
  });
});
