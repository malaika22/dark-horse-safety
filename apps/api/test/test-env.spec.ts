import { assertSafeTestEnv, assertTestDatabase } from './test-env';

const url = (host: string, name: string) =>
  `postgresql://someone:s3cret@${host}:5432/${name}?schema=public`;
const safe = {
  DATABASE_URL: url('localhost', 'dhs_reset_test'),
  DIRECT_URL: url('localhost', 'dhs_reset_test'),
  LOAD_HANDOFF: 'false',
  RESEND_API_KEY: '',
  SMTP_PASS: ' ',
  R2_SECRET_ACCESS_KEY: undefined,
};

describe('test database guard', () => {
  it.each([
    ['localhost', 'dhs_reset_test'],
    ['127.0.0.1', 'ci'],
    ['[::1]', 'ci_1234'],
  ])('allows %s/%s', (host, name) => {
    const address = url(host, name);
    expect(() =>
      assertSafeTestEnv({
        ...safe,
        DATABASE_URL: address,
        DIRECT_URL: address,
      }),
    ).not.toThrow();
  });

  it.each([
    ['another name', { DATABASE_URL: url('localhost', 'dark_horse_safety') }],
    ['a longer name', { DATABASE_URL: url('localhost', 'dhs_reset_test2') }],
    ['a name like ci', { DATABASE_URL: url('localhost', 'cirrus') }],
    ['a remote host', { DATABASE_URL: url('db.example.com', 'ci') }],
    ['a remote direct host', { DIRECT_URL: url('db.example.com', 'ci') }],
    ['a look-alike host', { DATABASE_URL: url('localhost.example.com', 'ci') }],
    [
      'a host given as a parameter',
      { DATABASE_URL: `${url('localhost', 'ci')}&host=db.example.com` },
    ],
    ['no database', { DATABASE_URL: undefined }],
    ['no direct address', { DIRECT_URL: '' }],
    ['loaders on', { LOAD_HANDOFF: 'true' }],
    ['loaders not switched off', { LOAD_HANDOFF: undefined }],
    ['a Resend key', { RESEND_API_KEY: 's3cret' }],
    ['an SMTP password', { SMTP_PASS: 's3cret' }],
    ['a storage key', { R2_SECRET_ACCESS_KEY: 's3cret' }],
  ])('refuses %s, without printing a value', (_case, change) => {
    let message = '';
    try {
      assertSafeTestEnv({ ...safe, ...change });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('Refusing to run tests here');
    expect(message).not.toMatch(/s3cret|someone|example\.com|dark_horse/);
  });

  it('refuses when the database itself has another name', async () => {
    const answering = (name: string) => ({
      $queryRaw: () => Promise.resolve([{ name }]),
    });
    await expect(assertTestDatabase(answering('live'))).rejects.toThrow(
      'not a test database',
    );
    await expect(
      assertTestDatabase(answering('dhs_reset_test')),
    ).resolves.toBeUndefined();
  });
});
