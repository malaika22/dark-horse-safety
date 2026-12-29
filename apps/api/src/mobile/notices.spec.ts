import { assignmentChanged, employeeNamed, jobPosted, jobStepped, saveNotices, settle, tell, type Notice } from './notices';

type Row = { id: string; userId: string; dedupeKey: string; body: string; type: string; requiresAction: boolean; resolved: boolean; push: string };
type Find = { where: Record<string, never> };

/** Just enough of the database, in memory. Every person and job is invented. */
function db({ off = [] as string[], cards = [] as object[], named = [] as object[] } = {}) {
  const rows: Row[] = [];
  const people = [
    { id: 'e1', userId: 'u1' },
    { id: 'e2', userId: 'u2' },
  ];
  const inOr = (row: Row, or: Array<{ userId?: string; dedupeKey: { startsWith: string } }>) =>
    or.some((part) => (!part.userId || part.userId === row.userId) && row.dedupeKey.startsWith(part.dedupeKey.startsWith));
  const tx = {
    employee: { findMany: ({ where }: { where: { id?: { in: string[] } } }) => Promise.resolve(where.id ? people.filter((person) => where.id!.in.includes(person.id)) : named) },
    mobileProfile: { findMany: ({ where }: { where: { userId: { in: string[] } } }) => Promise.resolve(off.filter((id) => where.userId.in.includes(id)).map((userId) => ({ userId }))) },
    dispatchAssignment: { findMany: () => Promise.resolve(cards) },
    mobileNotification: {
      findMany: ({ where }: Find) => Promise.resolve(rows.filter((row) => row.requiresAction && !row.resolved && inOr(row, where.OR))),
      updateMany: ({ where }: Find) => {
        const { id, OR } = where as unknown as { id?: { in: string[] }; OR?: never };
        for (const row of rows) if (id ? id.in.includes(row.id) : row.requiresAction && inOr(row, OR!)) row.resolved = true;
        return Promise.resolve({ count: 0 });
      },
      createMany: ({ data }: { data: Row[] }) => {
        for (const row of data) if (!rows.some((old) => old.userId === row.userId && old.dedupeKey === row.dedupeKey)) rows.push({ ...row, id: `n${rows.length}`, resolved: false });
        return Promise.resolve({ count: 0 });
      },
    },
  };
  return { rows, tx: tx as never };
}
const ask = (over: Partial<Notice> = {}): Notice => ({ to: 'e1', thread: 'x:1', type: 'T', title: 'Title', body: 'Why?', actionLabel: 'Reply', ...over });

describe('saving a notice', () => {
  it('goes to the person it is for, never to whoever decided, and not to someone without a login', async () => {
    const { rows, tx } = db();
    await tell(tx, 'u2', [ask(), ask({ to: 'e2' }), ask({ to: 'no-login' }), ask({ to: null })]);
    expect(rows.map((row) => [row.userId, row.push])).toEqual([['u1', 'WAITING']]);
  });

  it('is saved when notifications are off, marked silent', async () => {
    const { rows, tx } = db({ off: ['u1'] });
    await tell(tx, null, [ask()]);
    await saveNotices(tx, [{ ...ask({ thread: 'x:2' }), userId: 'u2' }], true);
    expect(rows.map((row) => [row.userId, row.push])).toEqual([['u1', 'SILENT'], ['u2', 'SILENT']]);
  });

  it('asks the same open question once, and puts a new one in its place', async () => {
    const { rows, tx } = db();
    await tell(tx, null, [ask({ at: new Date(1) })]);
    await tell(tx, null, [ask({ at: new Date(2) })]);
    expect(rows).toHaveLength(1);
    await tell(tx, null, [ask({ at: new Date(3), body: 'And when?' })]);
    expect(rows.map((row) => [row.body, row.resolved])).toEqual([['Why?', true], ['And when?', false]]);
    // Answered, then asked again in the same words: a new question.
    await settle(tx, ['e1'], ['x:1']);
    await tell(tx, null, [ask({ at: new Date(4), body: 'And when?' })]);
    expect(rows.filter((row) => !row.resolved)).toHaveLength(1);
    expect(rows).toHaveLength(3);
  });

  it('does not repeat a notice that was already saved under its key', async () => {
    const { rows, tx } = db();
    const news = ask({ actionLabel: undefined, thread: 'te:1:APPROVED' });
    await tell(tx, null, [news]);
    await tell(tx, null, [news]);
    expect(rows).toHaveLength(1);
  });
});

describe('a job on the dispatch board', () => {
  const card = (over: object = {}) => ({ id: 'a1', employeeId: 'e1', status: 'POSTED', scheduledDate: new Date('2026-09-14T00:00:00Z'), workOrder: { code: 'QA-1', recordKind: null }, ...over });
  const seen = (rows: Row[]) => rows.map((row) => [row.userId, row.type, row.body, row.resolved]);

  it.each([
    ['moved to another day', { scheduledDate: new Date('2026-09-16T00:00:00Z') }, [['u1', 'JOB_RESCHEDULED', 'QA-1 moved from Mon, Sep 14 to Wed, Sep 16.', false]]],
    ['moved to a day that clashes', { scheduledDate: new Date('2026-09-16T00:00:00Z'), status: 'CONFLICT' }, [['u1', 'JOB_RESCHEDULED', 'QA-1 moved from Mon, Sep 14 to Wed, Sep 16. The office still has to confirm it.', false]]],
    ['given to someone else', { employeeId: 'e2' }, [['u1', 'JOB_REASSIGNED', 'QA-1 was given to someone else. You are no longer on it.', false], ['u2', 'NEW_JOB_ASSIGNED', 'QA-1 needs your response.', false]]],
    ['marked reassigned', { status: 'REASSIGNED' }, [['u1', 'JOB_REASSIGNED', 'QA-1 was given to someone else. You are no longer on it.', false]]],
    ['left unassigned', { employeeId: null, status: 'TO_DISPATCH' }, [['u1', 'JOB_REMOVED', 'You are no longer on QA-1 on Mon, Sep 14.', false]]],
    ['cancelled for this person', { status: 'CANCELLED' }, [['u1', 'JOB_REMOVED', 'You are no longer on QA-1 on Mon, Sep 14.', false]]],
    ['not changed', {}, []],
  ])('%s', async (_name, after, expected) => {
    const { rows, tx } = db();
    await assignmentChanged(tx, 'boss', card(), card(after));
    expect(seen(rows)).toEqual(expected);
  });

  it('says nothing about a job that never reached the phone, or one of the client', async () => {
    const { rows, tx } = db();
    await assignmentChanged(tx, 'boss', card({ status: 'TO_DISPATCH' }), card({ employeeId: null, status: 'TO_DISPATCH' }));
    const client = { workOrder: { code: 'QA-OLD', recordKind: 'work_order' } };
    await assignmentChanged(tx, 'boss', card(client), card({ ...client, status: 'CANCELLED' }));
    await jobPosted(tx, 'boss', [card(client)]);
    expect(rows).toEqual([]);
  });

  it('closes the open "needs your response" when the job goes away', async () => {
    const { rows, tx } = db();
    await jobPosted(tx, 'boss', [card()]);
    await assignmentChanged(tx, 'boss', card(), card({ status: 'CANCELLED' }));
    expect(seen(rows).map(([, type, , resolved]) => [type, resolved])).toEqual([['NEW_JOB_ASSIGNED', true], ['JOB_REMOVED', false]]);
  });

  it('tells someone with several days on a job once, and says nothing for other steps', async () => {
    const { rows, tx } = db({ cards: [card({ id: 'a2' }), card(), card({ id: 'a3', employeeId: 'e2' })] });
    await jobStepped(tx, 'boss', { id: 'w1', code: 'QA-1' }, 'START');
    await jobStepped(tx, 'boss', { id: 'w1', code: 'QA-1' }, 'HOLD', 'WEATHER');
    expect(seen(rows)).toEqual([['u1', 'JOB_ON_HOLD', 'QA-1 is on hold: WEATHER', false], ['u2', 'JOB_ON_HOLD', 'QA-1 is on hold: WEATHER', false]]);
  });
});

it('finds a technician by name only when exactly one has it', async () => {
  const person = (id: string) => ({ id, firstName: 'Qa', lastName: 'Two Words', displayName: null });
  expect(await employeeNamed(db({ named: [person('e1')] }).tx, ' qa two words ')).toBe('e1');
  expect(await employeeNamed(db({ named: [person('e1')] }).tx, 'Qa Words')).toBeNull();
  expect(await employeeNamed(db({ named: [person('e1'), person('e2')] }).tx, 'Qa Two Words')).toBeNull();
});
