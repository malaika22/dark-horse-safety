import { firebaseAccount, pushMessage, PushService } from './push.service';

const KEY = {
  project_id: 'p1',
  client_email: 'a@p1.iam.gserviceaccount.com',
  private_key: 'line1\nline2',
};
const NOW = new Date('2027-01-02T12:00:00Z');

describe('firebaseAccount', () => {
  it('reads the key file as it is, in base64, and with \\n kept as text', () => {
    expect(firebaseAccount(JSON.stringify(KEY))).toEqual(KEY);
    expect(
      firebaseAccount(Buffer.from(JSON.stringify(KEY)).toString('base64')),
    ).toEqual(KEY);
    expect(
      firebaseAccount(JSON.stringify({ ...KEY, private_key: 'line1\\nline2' })),
    ).toEqual(KEY);
  });
  it('is off without a value and says what is wrong with a bad one', () => {
    expect(firebaseAccount(' ')).toBeNull();
    expect(() => firebaseAccount('nonsense')).toThrow('not the JSON key file');
    expect(() => firebaseAccount('{"project_id":"p1"}')).toThrow('misses');
  });
});

it('sends only text in data', () => {
  const { data } = pushMessage('t', {
    id: 'n1',
    type: 'JOB',
    title: 'T',
    body: 'B',
    reference: { type: 'JOB', id: 'a1' },
  }).message;
  expect(data).toEqual({
    notificationId: 'n1',
    type: 'JOB',
    reference: '{"type":"JOB","id":"a1"}',
  });
});

describe('sendWaiting', () => {
  const notice = (over = {}) => ({
    id: 'n1',
    userId: 'u1',
    type: 'JOB',
    title: 'T',
    body: 'B',
    reference: null,
    readAt: null,
    resolved: false,
    push: 'WAITING',
    createdAt: NOW,
    ...over,
  });
  const answer = (status: number, errorCode?: string) => ({
    ok: status === 200,
    status,
    json: () =>
      Promise.resolve(errorCode ? { error: { details: [{ errorCode }] } } : {}),
  });
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  async function run(opts: {
    rows?: ReturnType<typeof notice>[];
    tokens?: string[];
    answers?: unknown[];
    status?: string;
    access?: boolean;
  }) {
    const rows = opts.rows ?? [notice()];
    const devices = (opts.tokens ?? ['t1']).map((pushToken) => ({
      userId: 'u1',
      pushToken: pushToken,
    }));
    const prisma = {
      mobileNotification: {
        findMany: () =>
          Promise.resolve(
            rows
              .filter((row) => row.push === 'WAITING')
              .map((row) => ({ ...row })),
          ),
        updateMany: ({
          where,
          data,
        }: {
          where: { id?: string; push: string; createdAt?: { lt: Date } };
          data: { push: string };
        }) => {
          const hit = rows.filter(
            (row) =>
              row.push === where.push &&
              (!where.id || row.id === where.id) &&
              (!where.createdAt || row.createdAt < where.createdAt.lt),
          );
          hit.forEach((row) => {
            row.push = data.push;
          });
          return Promise.resolve({ count: hit.length });
        },
      },
      mobileDevice: {
        findMany: () => Promise.resolve(devices.filter((one) => one.pushToken)),
        updateMany: ({ where }: { where: { pushToken: { in: string[] } } }) => {
          devices.forEach((one) => {
            if (where.pushToken.in.includes(one.pushToken ?? ''))
              (one as { pushToken: string | null }).pushToken = null;
          });
          return Promise.resolve({ count: 1 });
        },
      },
      employee: {
        findMany: () =>
          Promise.resolve(
            opts.access === false
              ? []
              : [{ userId: 'u1', user: { status: opts.status ?? 'ACTIVE' } }],
          ),
      },
    };
    const service = new PushService(prisma as never);
    Object.assign(service, {
      account: KEY,
      accessToken: () => Promise.resolve('access'),
    });
    const fetchMock = jest.fn();
    for (const one of opts.answers ?? [answer(200)]) {
      if (one instanceof Error) fetchMock.mockRejectedValueOnce(one);
      else fetchMock.mockResolvedValueOnce(one);
    }
    global.fetch = fetchMock as never;
    await service.sendWaiting(NOW);
    return {
      push: rows.map((row) => row.push),
      tokens: devices.map((one) => one.pushToken),
      calls: fetchMock.mock.calls.length,
    };
  }

  it('sends once to every phone', async () => {
    expect(
      await run({
        tokens: ['t1', 't2', 't1'],
        answers: [answer(200), answer(200)],
      }),
    ).toMatchObject({ push: ['SENT'], calls: 2 });
  });
  it('leaves out what is old, seen, silent, or has no phone', async () => {
    const rows = [
      notice({ createdAt: new Date(NOW.getTime() - 2 * 3_600_000) }),
      notice({ id: 'n2', readAt: NOW }),
      notice({ id: 'n3', push: 'SILENT' }),
    ];
    expect(await run({ rows })).toMatchObject({
      push: ['LATE', 'SEEN', 'SILENT'],
      calls: 0,
    });
    expect(await run({ tokens: [] })).toMatchObject({
      push: ['NO_PHONE'],
      calls: 0,
    });
  });
  it('sends nothing to someone who lost access to the app', async () => {
    expect(await run({ access: false })).toMatchObject({
      push: ['NO_PHONE'],
      calls: 0,
    });
    expect(await run({ status: 'DEACTIVATED' })).toMatchObject({
      push: ['NO_PHONE'],
      calls: 0,
    });
  });
  it('forgets a phone that removed the app, and keeps the others', async () => {
    expect(
      await run({
        tokens: ['t1', 't2'],
        answers: [answer(404, 'UNREGISTERED'), answer(200)],
      }),
    ).toMatchObject({ push: ['SENT'], tokens: [null, 't2'] });
  });
  it('tries again after an outage, not after a refusal', async () => {
    expect((await run({ answers: [answer(503)] })).push).toEqual(['WAITING']);
    expect((await run({ answers: [new Error('offline')] })).push).toEqual([
      'WAITING',
    ]);
    expect(
      await run({ answers: [answer(400, 'INVALID_ARGUMENT')] }),
    ).toMatchObject({ push: ['FAILED'], tokens: ['t1'] });
  });
});
