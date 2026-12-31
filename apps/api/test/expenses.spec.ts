import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Expense } from '@prisma/client';
import request from 'supertest';
import { UploadsService } from '../src/common/services/uploads.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs, type QaName } from './test-users';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const peopleStep = require('../scripts/link-expense-people.cjs') as { run: (db: unknown) => Promise<Record<string, number>> };

type Choice = { value: string | null; label: string; n: number; amount: number };
type Row = {
  id: string; code: string; day: string; amount: number; merchant: string; category: string | null; notes: string | null; state: string; status: string; receipt: string;
  paymentMethod: string | null; person: { id: string | null; name: string }; decision: { action: string; by: string; reason: string | null } | null; canEdit: boolean;
  customer: { id: string } | null; workOrder: { id: string } | null; statement: { form?: string; pictures: number | null } | null;
};
type List = {
  items: Row[]; total: number; totalAmount: number; choices: Record<'person' | 'category' | 'state' | 'receipt', Choice[]>;
  period: { from: string; to: string };
};
type Answer = { status: number; body: { error?: { code?: string; message?: string }; data?: unknown } };

/** Operations → Expenses (P6-S11). Every name is invented; the client rows are made here as the loader writes them. */
describeWithDatabase('company expenses', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let receiptUrl: string;
  const tokens: Partial<Record<QaName, string>> = {};
  const tag = `QA-EX-${randomUUID().slice(0, 8)}`.toUpperCase();
  const people: Record<'one' | 'twinA' | 'twinB', string> = { one: '', twinA: '', twinB: '' };
  const made: string[] = [];
  let customerId: string;
  let jobId: string;
  let clientRows: Expense[];

  const call = async (name: QaName, method: 'get' | 'post' | 'patch', path: string, body?: object): Promise<Answer> => {
    const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${tokens[name]}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body as Answer['body'] };
  };
  const ok = <T = Row>(answer: Answer) => {
    if (answer.status >= 300) throw new Error(`Refused with ${answer.status} ${answer.body.error?.code ?? ''}: ${String(answer.body.error?.message)}`);
    return answer.body.data as T;
  };
  const list = async (query = '', name: QaName = 'SUPERVISOR') => ok<List>(await call(name, 'get', `/crm/expenses?q=${tag}&period=all${query}`));
  const add = async (name: QaName, body: object = {}) => {
    const row = ok(await call(name, 'post', '/crm/expenses', { expenseDate: '2024-03-02', merchant: `${tag} SHOP`, category: 'Meals', amount: 80, ...body }));
    made.push(row.id);
    return row;
  };
  const events = (id: string) =>
    prisma.recordEvent.findMany({ where: { recordType: 'EXPENSE', recordId: id }, orderBy: { createdAt: 'asc' }, select: { action: true, reason: true, userName: true } });

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    receiptUrl = app.get(UploadsService).urlFor('expenses/qa.png');
    for (const name of ['ADMIN', 'SUPERVISOR', 'OPERATOR', 'TECHNICIAN'] as const) tokens[name] = await signInAs(app, name);
    for (const [key, displayName] of [['one', `${tag} ONE`], ['twinA', `${tag} TWIN`], ['twinB', `${tag} TWIN`]] as const)
      people[key] = (await prisma.employee.create({ data: { code: `${tag}-${key}`, firstName: tag, lastName: key, displayName, roleTitle: 'QA' } })).id;
    customerId = (await prisma.customer.create({ data: { code: tag, name: `${tag} CUSTOMER` } })).id;
    jobId = (await prisma.workOrder.create({ data: { code: `${tag}-JOB`, customerId } })).id;
    const rows = [
      { n: 1, person: `${tag} One`, vendor: `${tag} FUEL STOP`, notes: `${tag} Fuel`, amount: 40.1, day: '2023-11-30' },
      { n: 2, person: `${tag} TWIN`, vendor: '', notes: `${tag} Fuel`, amount: 20.2, day: '2023-10-01' },
      { n: 3, person: '', vendor: `${tag} HOTEL`, notes: `${tag} Lodging`, amount: 100, day: '2023-01-31' },
    ];
    for (const row of rows) {
      const code = `EXP-H-${tag}-${row.n}`;
      await prisma.expense.create({
        data: {
          code, expenseDate: new Date(`${row.day}T00:00:00Z`), merchant: row.vendor, category: '', paymentMethod: 'COMPANY CARD', amount: row.amount, notes: row.notes,
          repName: row.person || `${tag} NOBODY`, receiptCaptureMethod: 'CARD STATEMENT FORM HAS 7 RECEIPT IMAGES (RESTRICTED)',
        },
      });
      await prisma.handoffRecord.create({ data: { dataset: 'supp_expenses', recordKey: code, payload: { code, person_key: row.person, submission_number: `${tag}-F${row.n}`, statement_start_date: '2023-01-01' } } });
    }
    clientRows = await prisma.expense.findMany({ where: { code: { startsWith: `EXP-H-${tag}` } }, orderBy: { code: 'asc' } });
  });

  // Only what this file made.
  afterAll(async () => {
    if (prisma) {
      await prisma.recordEvent.deleteMany({ where: { recordType: 'EXPENSE', recordId: { in: made } } });
      await prisma.expense.deleteMany({ where: { OR: [{ id: { in: made } }, { code: { startsWith: `EXP-H-${tag}` } }] } });
      await prisma.handoffRecord.deleteMany({ where: { dataset: 'supp_expenses', recordKey: { startsWith: `EXP-H-${tag}` } } });
      await prisma.workOrder.deleteMany({ where: { code: `${tag}-JOB` } });
      await prisma.customer.deleteMany({ where: { code: tag } });
      await prisma.employee.deleteMany({ where: { code: { startsWith: tag } } });
    }
    await app?.close();
  });

  it('links a client expense to the one employee with that payroll name, and never guesses', async () => {
    await peopleStep.run(prisma);
    const linked = await prisma.expense.findMany({ where: { code: { startsWith: `EXP-H-${tag}` } }, orderBy: { code: 'asc' } });
    expect(linked.map((row) => row.employeeId)).toEqual([people.one, null, null]);
    // Nothing else on the client's rows moved.
    expect(linked.map((row) => ({ ...row, employeeId: null }))).toEqual(clientRows);
    expect((await peopleStep.run(prisma)).linkedNow).toBe(0);
  });

  it('counts and adds up exactly what is filtered', async () => {
    const all = await list();
    expect([all.total, all.totalAmount]).toEqual([3, 160.3]);
    const first = all.items[0];
    expect(first).toMatchObject({ day: '2023-11-30', category: `${tag} Fuel`, notes: null, state: 'client', receipt: 'statement', canEdit: false, person: { id: people.one, name: `${tag} ONE` } });
    expect(first.statement).toMatchObject({ form: `${tag}-F1`, pictures: 7 });
    for (const [filter, n, amount] of [
      [`&person=${people.one}`, 1, 40.1],
      [`&person=${encodeURIComponent(`${tag} TWIN`)}`, 1, 20.2],
      [`&category=${encodeURIComponent(`${tag} FUEL`)}`, 2, 60.3],
      ['&status=client', 3, 160.3],
      ['&status=open', 0, 0],
      ['&receipt=statement', 3, 160.3],
      ['&receipt=yes', 0, 0],
      [`&customer=${customerId}`, 0, 0],
    ] as const) {
      const found = await list(filter);
      expect({ filter, n: found.total, amount: found.totalAmount }).toEqual({ filter, n, amount });
    }
    // The choices of a filter count what the others leave.
    const { choices } = await list(`&category=${encodeURIComponent(`${tag} Lodging`)}`);
    expect(choices.category.map((c) => c.n)).toEqual([2, 1]);
    expect(choices.person).toMatchObject([{ label: `${tag} NOBODY`, n: 1, amount: 100 }]);
    expect((await call('SUPERVISOR', 'get', '/crm/expenses?status=PENDING')).status).toBe(400);
  });

  it('filters by whole days, sorts and pages without repeating a row', async () => {
    const days = async (query: string) => ok<List>(await call('SUPERVISOR', 'get', `/crm/expenses?q=${tag}&${query}`)).items.map((row) => row.day);
    expect(await days('period=2023-Q4')).toEqual(['2023-11-30', '2023-10-01']);
    expect(await days('from=2023-01-31&to=2023-10-01')).toEqual(['2023-10-01', '2023-01-31']);
    expect((await list('&sort=amount&direction=asc')).items.map((row) => row.amount)).toEqual([20.2, 40.1, 100]);
    // The row with no vendor comes last either way.
    for (const direction of ['asc', 'desc']) expect((await list(`&sort=vendor&direction=${direction}`)).items[2].merchant).toBe('');
    const pages = await Promise.all([1, 2, 3].map(async (page) => (await list(`&sort=person&pageSize=1&page=${page}`)).items[0].id));
    expect(new Set(pages).size).toBe(3);
  });

  it('exports every filtered row', async () => {
    const { csv } = ok<{ csv: string }>(await call('OPERATOR', 'get', `/crm/expenses/export?q=${tag}&period=all&sort=amount&direction=desc`));
    const lines = csv.split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/^Date,Number,Person,Vendor,Category,Amount,/);
    expect(lines[1]).toContain(`2023-01-31,EXP-H-${tag}-3,${tag} NOBODY,${tag} HOTEL,${tag} Lodging,100,COMPANY CARD`);
  });

  it("never changes a client expense", async () => {
    const [{ id }] = clientRows;
    for (const [method, path, body] of [
      ['patch', '', { amount: 1 }], ['post', '/approve', {}], ['post', '/return', { reason: 'No' }], ['post', '/archive', {}],
    ] as const) {
      const answer = await call('ADMIN', method, `/crm/expenses/${id}${path}`, body);
      expect([answer.status, answer.body.error?.code]).toEqual([409, 'CLIENT_RECORD']);
    }
    expect((await prisma.expense.findUnique({ where: { id } }))?.updatedAt).toEqual(clientRows[0].updatedAt);
  });

  it('takes an expense through sent back, changed and approved, and keeps who did it', async () => {
    const refused = await call('OPERATOR', 'post', '/crm/expenses', { expenseDate: '2024-03-02', merchant: tag, category: 'Meals', amount: 5, status: 'APPROVED' });
    expect(refused.status).toBe(400);
    const row = await add('OPERATOR', { workOrderId: jobId, paymentMethod: 'VISA ····1234' });
    // The job brings its customer; the last 4 digits are for admins.
    expect(row).toMatchObject({ state: 'waiting', receipt: 'no', customer: { id: customerId }, workOrder: { id: jobId }, paymentMethod: 'VISA', canEdit: true });
    expect((await list('', 'ADMIN')).items.find((item) => item.id === row.id)?.paymentMethod).toBe('VISA ····1234');
    expect((await list(`&job=${jobId}`)).total).toBe(1);
    expect((await call('SUPERVISOR', 'get', '/crm/expenses?q=1234&period=all')).body.data).not.toMatchObject({ items: [{ id: row.id }] });

    const step = (name: QaName, path: string, body = {}) => call(name, 'post', `/crm/expenses/${row.id}/${path}`, body);
    expect((await step('OPERATOR', 'approve')).status).toBe(403);
    expect((await step('OPERATOR', 'return', { reason: 'x' })).status).toBe(403);
    expect((await call('TECHNICIAN', 'get', '/crm/expenses')).status).toBe(403);
    expect((await step('SUPERVISOR', 'return', { reason: ' ' })).status).toBe(400);
    expect(ok(await step('SUPERVISOR', 'return', { reason: 'Which crew?' }))).toMatchObject({ state: 'returned', decision: { action: 'returned', reason: 'Which crew?' } });
    expect((await list('&status=returned')).total).toBe(1);

    const fixed = ok(await call('OPERATOR', 'patch', `/crm/expenses/${row.id}`, { notes: 'Crew 2', receiptUrl, receiptFileName: 'qa.png' }));
    expect(fixed).toMatchObject({ state: 'waiting', receipt: 'yes', decision: null, notes: 'Crew 2' });
    expect(ok(await step('ADMIN', 'approve'))).toMatchObject({ state: 'approved', decision: { action: 'approved', reason: null } });
    expect((await step('ADMIN', 'approve')).status).toBe(409);
    expect((await call('OPERATOR', 'patch', `/crm/expenses/${row.id}`, { amount: 1 })).status).toBe(403);
    expect((await events(row.id)).map((event) => event.action)).toEqual(['EXPENSE_ADDED', 'EXPENSE_RETURNED', 'EXPENSE_CHANGED', 'EXPENSE_APPROVED']);
    expect((await events(row.id)).every((event) => event.userName)).toBe(true);
  });

  it('approves a small expense with a receipt by itself, and says so', async () => {
    const row = await add('OPERATOR', { amount: 12.5, receiptUrl });
    expect(row).toMatchObject({ state: 'approved', decision: { action: 'approvedAlone' } });
  });

  it('gives a person the same count on the employee page, and as open when they leave', async () => {
    await add('SUPERVISOR', { employeeId: people.one });
    const panel = ok<{ total: number; totalAmount: number }>(await call('ADMIN', 'get', `/hr/employees/${people.one}/expenses`).then((a) => ({ ...a, body: { data: a.body } })));
    const shown = await list(`&person=${people.one}`);
    expect(panel).toMatchObject({ total: shown.total, totalAmount: shown.totalAmount });
    expect(shown.total).toBe(2);
    expect((await list(`&person=${people.one}&status=open`)).total).toBe(1);
    const leaving = ok<{ outstandingItems: Array<{ id: string; label: string; amount: number }> }>(await call('ADMIN', 'post', `/hr/employees/${people.one}/offboarding/start`, {}));
    expect(leaving.outstandingItems.find((item) => item.id === 'expenses')).toMatchObject({ label: 'Open expenses · 1 not approved', amount: 80 });
  });

  it('opens on all dates, the newest first', async () => {
    const opened = ok<List & { period: { id: string } }>(await call('SUPERVISOR', 'get', '/crm/expenses'));
    const all = ok<List>(await call('SUPERVISOR', 'get', '/crm/expenses?period=all'));
    expect([opened.period.id, opened.total]).toEqual(['all', all.total]);
    const days = opened.items.map((row) => row.day);
    expect(days).toEqual([...days].sort().reverse());
  });
});
