import {
  ExecutionContext,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { JwtAuthGuard } from '../auth/guards/auth.guards';
import { CodeGeneratorService } from '../common/services/code-generator.service';
import { ExportService } from '../common/services/export.service';
import { RecordEventsService } from '../common/services/record-events.service';
import { UploadsService } from '../common/services/uploads.service';
import { InvoicesController } from '../operations/invoices/invoices.controller';
import { InvoicesService } from '../operations/invoices/invoices.service';
import { PrismaService } from '../prisma/prisma.service';
import { OfficeAlertsService } from '../alerts/office-alerts.service';
import { OverrideLogService } from '../settings/override-log.service';
import { SettingsController } from '../settings/settings.controller';
import { SettingsService } from '../settings/settings.service';
import { CardReconciliationsController } from './card-reconciliations/card-reconciliations.controller';
import { CardReconciliationsService } from './card-reconciliations/card-reconciliations.service';
import { ExpensesController } from './expenses/expenses.controller';
import {
  EXPENSE_AUTO_APPROVAL_LIMIT,
  ExpensesService,
} from './expenses/expenses.service';
import { PaymentCardsController } from './payment-cards/payment-cards.controller';
import { PaymentCardsService } from './payment-cards/payment-cards.service';

type Row = Record<string, unknown>;

/** Answers every service method, so only the guards decide. */
const anyService = new Proxy(
  {},
  {
    get: (_, name) =>
      name === 'then' || name === 'onModuleInit' ? undefined : () => ({}),
  },
);

const CUSTOMER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const newExpense = {
  expenseDate: '2026-01-02',
  merchant: 'Test',
  category: 'FUEL',
  amount: 1,
  customerId: CUSTOMER,
};

/** One expense and one reconciliation with one open charge; keeps what is written. */
function fakePrisma() {
  const state = {
    expense: {} as Row,
    openCharges: 1,
    deductions: [] as Row[],
    written: null as { where?: Row; data: Row } | null,
    changedMeanwhile: false,
    events: [] as Row[],
  };
  const row = () => ({
    id: 'e1',
    code: 'EXP-0001',
    expenseDate: new Date('2026-01-02T00:00:00.000Z'),
    merchant: 'Test',
    category: 'FUEL',
    amount: 1,
    ...state.expense,
  });
  const write = (args: { where?: Row; data: Row }) => {
    if (state.changedMeanwhile)
      return Promise.reject(
        Object.assign(new Error('No record'), { code: 'P2025' }),
      );
    state.written = args;
    // As the database: a field that is not named stays as it is.
    const named = Object.entries(args.data).filter(([, v]) => v !== undefined);
    return Promise.resolve({ ...row(), ...Object.fromEntries(named) });
  };
  const recon = () => ({
    id: 'r1',
    code: 'REC-1',
    status: 'OPEN',
    cardLabel: 'Test',
    cardholderId: OTHER,
    cardholder: null,
    exceptions: Array.from({ length: state.openCharges }, () => ({
      kind: 'UNMATCHED_CHARGE',
      source: 'STATEMENT',
      amount: 1,
      resolved: false,
    })),
  });
  const db: Row = {
    user: {
      // The user id is the role, so each request picks who asks.
      findUnique: ({ where }: { where: { id: string } }) =>
        Promise.resolve({ role: where.id, status: 'ACTIVE' }),
    },
    expense: {
      findFirst: () => Promise.resolve(row()),
      findMany: () => Promise.resolve([row()]),
      create: write,
      update: write,
    },
    employee: {
      findFirst: ({ where }: { where: { id?: string } }) =>
        Promise.resolve(
          where.id === OTHER
            ? {
                id: OTHER,
                userId: 'other-login',
                firstName: 'A',
                lastName: 'B',
              }
            : null,
        ),
    },
    recordEvent: {
      findMany: () => Promise.resolve([]),
      create: ({ data }: { data: Row }) => {
        state.events.push(data);
        return Promise.resolve(data);
      },
    },
    cardReconciliation: {
      findUnique: () => Promise.resolve(recon()),
      update: () => Promise.resolve({}),
    },
    bonusDeduction: {
      create: ({ data }: { data: Row }) => {
        state.deductions.push(data);
        return Promise.resolve(data);
      },
    },
  };
  db.$transaction = (run: (tx: Row) => unknown) => run(db);
  return { db, state };
}

async function start(prisma: Row, real: boolean) {
  const service = (type: new (...args: never[]) => unknown) =>
    real ? type : { provide: type, useValue: anyService };
  const module = await Test.createTestingModule({
    controllers: [
      ExpensesController,
      CardReconciliationsController,
      ...(real
        ? []
        : [PaymentCardsController, InvoicesController, SettingsController]),
    ],
    providers: [
      service(ExpensesService),
      service(CardReconciliationsService),
      ...(real
        ? []
        : [
            service(PaymentCardsService),
            service(InvoicesService),
            service(SettingsService),
            service(OverrideLogService),
            service(OfficeAlertsService),
          ]),
      {
        provide: CodeGeneratorService,
        useValue: { next: () => Promise.resolve('T-1') },
      },
      {
        provide: UploadsService,
        useValue: { urlFor: (path: string) => `/uploads/${path}` },
      },
      { provide: PrismaService, useValue: prisma },
      RecordEventsService,
      ExportService,
    ] as never,
  })
    .overrideGuard(JwtAuthGuard)
    .useValue({
      canActivate: (context: ExecutionContext) => {
        const req = context.switchToHttp().getRequest<{
          headers: Record<string, string>;
          user: unknown;
        }>();
        const role = req.headers['x-role'];
        req.user = { id: role, email: `${role}@example.com`, role };
        return true;
      },
    })
    .compile();
  const app = module.createNestApplication<INestApplication<App>>();
  if (real)
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
  // One listening port for the whole file. Without it each request opens its own, and under a busy
  // test run a request can land on another worker's app.
  await app.listen(0, '127.0.0.1');
  return app;
}

type Verb = 'post' | 'patch' | 'put' | 'delete';
const send = (
  app: INestApplication<App>,
  [verb, path]: [Verb, string],
  role: string,
  body: object = {},
) => request(app.getHttpServer())[verb](path).set('x-role', role).send(body);

describe('who may use the money and Settings routes', () => {
  let app: INestApplication<App>;
  beforeAll(async () => {
    app = await start(fakePrisma().db, false);
  });
  afterAll(() => app.close());

  const recon = '/crm/card-reconciliations/r1';
  const managers: [Verb, string][] = [
    ['post', '/crm/expenses/e1/approve'],
    ['post', '/crm/expenses/e1/return'],
    ['post', '/crm/expenses/e1/archive'],
    ['post', `${recon}/sync`],
    ['post', `${recon}/auto-match`],
    ['post', `${recon}/charges`],
    ['post', `${recon}/finish`],
    ...[
      'request-receipt',
      'waive',
      'link-expense',
      'mark-personal',
      'dispute',
      'delete',
    ].map((end): [Verb, string] => ['post', `${recon}/exceptions/x1/${end}`]),
    ['post', '/crm/payment-cards'],
    ['patch', '/crm/payment-cards/c1'],
    ['post', '/crm/payment-cards/c1/archive'],
    ['post', '/operations/invoices'],
    ['patch', '/operations/invoices/i1'],
    ['post', '/operations/invoices/i1/send'],
    ['post', '/operations/invoices/i1/undo'],
    ['put', '/settings/on-call-rules'],
  ];
  it.each(managers)('%s %s: managers only', async (verb, path) => {
    const as = async (role: string) =>
      (await send(app, [verb, path], role)).status;
    expect(await as('TECHNICIAN')).toBe(403);
    expect(await as('OPERATOR')).toBe(403);
    expect(await as('SUPERVISOR')).toBeLessThan(300);
    expect(await as('ADMIN')).toBeLessThan(300);
  });

  const admins: [Verb, string][] = [
    ['put', '/settings/company-profile'],
    ['patch', '/settings/business-rules/b1'],
    ['post', '/settings/retention/publish'],
    ['put', '/settings/payroll-rules'],
    ['put', '/settings/calendar'],
    ['delete', '/settings/time-categories/t1'],
    ['post', '/settings/mobile-sync/d1/reset'],
    ['patch', '/settings/notifications/n1'],
  ];
  it.each(admins)('%s %s: admins only', async (verb, path) => {
    const as = (role: string) => send(app, [verb, path], role);
    expect((await as('OPERATOR')).status).toBe(403);
    const refused = await as('SUPERVISOR');
    expect(refused.status).toBe(403);
    expect((refused.body as Row).message).toBe('Only admins can do this');
    expect((await as('ADMIN')).status).toBeLessThan(300);
  });

  it('leaves reading Settings open', async () => {
    await request(app.getHttpServer())
      .get('/settings/company-profile')
      .set('x-role', 'OPERATOR')
      .expect(200);
  });
});

const receiptUrl = '/uploads/expenses/a-receipt.png';
const lost = { noReceipt: true, missingReceiptReason: 'Lost' };
const readAt = new Date('2026-01-02T00:00:00.000Z');
const mine = {
  id: 'e1',
  repId: 'OPERATOR',
  amount: EXPENSE_AUTO_APPROVAL_LIMIT,
  noReceipt: false,
  receiptUrl: null,
  updatedAt: readAt,
};

describe('expenses and the card deduction', () => {
  let app: INestApplication<App>;
  const { db, state } = fakePrisma();
  beforeAll(async () => {
    app = await start(db, true);
  });
  afterAll(() => app.close());
  beforeEach(() => {
    state.expense = { ...mine, status: 'PENDING' };
    state.changedMeanwhile = false;
    state.openCharges = 1;
    state.deductions = [];
    state.written = null;
    state.events = [];
  });
  const edit = (role: string, body: object) =>
    send(app, ['patch', '/crm/expenses/e1'], role, body);

  it.each([
    // asked for a draft, amount over the limit, receipt, status saved
    [true, 0, { receiptUrl }, 'DRAFT'],
    [undefined, 0, { receiptUrl }, 'APPROVED'],
    [false, 0.01, { receiptUrl }, 'PENDING'],
    [false, 0, {}, 'PENDING'],
    [false, 0, { receiptUrl, ...lost }, 'MISSING_RECEIPT'],
  ])(
    'new expense, draft %s, %s over the limit, with %j is saved as %s',
    async (draft, over, receipt, saved) => {
      const amount = EXPENSE_AUTO_APPROVAL_LIMIT + over;
      const body = { ...newExpense, ...receipt, amount, draft };
      await send(app, ['post', '/crm/expenses'], 'OPERATOR', body).expect(201);
      expect(state.written?.data.status).toBe(saved);
    },
  );

  it.each([
    { receiptUrl: 'https://example.com/x.png' },
    { noReceipt: true, missingReceiptReason: ' ' },
    { expenseDate: '2999-01-01' },
    { amount: 0 },
    { merchant: ' ' },
  ])('refuses a new expense with %j', async (wrong) => {
    const body = { ...newExpense, ...wrong };
    await send(app, ['post', '/crm/expenses'], 'ADMIN', body).expect(400);
    expect(state.written).toBeNull();
  });

  it.each([
    [{ receiptUrl }, 'APPROVED'],
    [{}, 'PENDING'],
    [{ receiptUrl, amount: EXPENSE_AUTO_APPROVAL_LIMIT + 1 }, 'PENDING'],
    [lost, 'MISSING_RECEIPT'],
  ])('lets the owner hand in a draft: %j becomes %s', async (body, saved) => {
    state.expense = { ...mine, status: 'DRAFT' };
    await edit('OPERATOR', { ...body, draft: false }).expect(200);
    expect(state.written?.data.status).toBe(saved);
  });

  it('keeps an edited draft a draft until it is handed in', async () => {
    state.expense = { ...mine, status: 'DRAFT', receiptUrl };
    await edit('OPERATOR', { amount: 2 }).expect(200);
    expect(state.written?.data.status).toBe('DRAFT');
  });

  it.each(['PENDING', 'MISSING_RECEIPT', 'NEEDS_REVIEW'])(
    'puts a changed %s expense in front of a manager again, never approved',
    async (status) => {
      state.expense = { ...mine, status, receiptUrl };
      await edit('OPERATOR', { amount: 2 }).expect(200);
      expect(state.written?.data.status).toBe('PENDING');
    },
  );

  it('answers 409 when the expense changed while its operator was editing', async () => {
    state.changedMeanwhile = true;
    await edit('OPERATOR', { amount: 2 }).expect(409);
  });

  it.each(['OPERATOR', 'SUPERVISOR', 'ADMIN'])(
    'does not take a status or a login from %s',
    async (role) => {
      for (const extra of [{ status: 'APPROVED' }, { repId: OTHER }]) {
        const body = { ...newExpense, ...extra };
        await send(app, ['post', '/crm/expenses'], role, body).expect(400);
        await edit(role, extra).expect(400);
      }
      expect(state.written).toBeNull();
    },
  );

  it('lets only a manager add an expense for someone else', async () => {
    const body = { ...newExpense, employeeId: OTHER };
    await send(app, ['post', '/crm/expenses'], 'OPERATOR', body).expect(201);
    expect(state.written?.data).toMatchObject({
      repId: 'OPERATOR',
      employeeId: null,
    });
    await send(app, ['post', '/crm/expenses'], 'ADMIN', body).expect(201);
    expect(state.written?.data).toMatchObject({
      repId: 'other-login',
      employeeId: OTHER,
    });
  });

  it('lets an operator edit their own pending expense, but not whose it is', async () => {
    await edit('OPERATOR', { merchant: 'New', employeeId: OTHER }).expect(200);
    expect(state.written).toMatchObject({
      where: { id: 'e1', updatedAt: readAt },
      data: { merchant: 'New', status: 'PENDING' },
    });
    expect(state.written?.data).not.toHaveProperty('employeeId');
  });

  it.each([
    ['APPROVED', 'OPERATOR'],
    ['DRAFT', OTHER],
    ['PENDING', OTHER],
    ['PENDING', null],
  ])('refuses an operator on a %s expense of %s', async (status, repId) => {
    state.expense = { ...mine, repId, status };
    await edit('OPERATOR', { amount: 2 }).expect(403);
    expect(state.written).toBeNull();
    await edit('SUPERVISOR', { amount: 2 }).expect(200);
  });

  const decide = (step: string, body = {}) =>
    send(app, ['post', `/crm/expenses/e1/${step}`], 'SUPERVISOR', body);

  it('needs a written reason to send an expense back', async () => {
    await decide('return').expect(400);
    await decide('return', { reason: '  ' }).expect(400);
    expect(state.written).toBeNull();
    await decide('return', { reason: 'Wrong amount' }).expect(201);
    expect(state.written?.data.status).toBe('NEEDS_REVIEW');
    expect(state.events).toMatchObject([
      { action: 'EXPENSE_RETURNED', reason: 'Wrong amount' },
    ]);
  });

  it('approves once, and never a draft', async () => {
    await decide('approve').expect(201);
    expect(state.events).toMatchObject([{ action: 'EXPENSE_APPROVED' }]);
    for (const status of ['DRAFT', 'APPROVED']) {
      state.expense = { ...mine, status };
      await decide('approve').expect(409);
    }
  });

  it("never changes one of the client's expenses", async () => {
    state.expense = { ...mine, code: 'EXP-H-1', status: 'PENDING' };
    await edit('ADMIN', { amount: 2 }).expect(409);
    await decide('approve').expect(409);
    await decide('return', { reason: 'Wrong' }).expect(409);
    await decide('archive').expect(409);
    expect(state.written).toBeNull();
  });

  const finish = (role: string, force: boolean) =>
    send(app, ['post', '/crm/card-reconciliations/r1/finish'], role, { force });

  it('lets only an admin turn open charges into a deduction', async () => {
    await finish('OPERATOR', true).expect(403);
    await finish('SUPERVISOR', true).expect(403);
    expect(state.deductions).toHaveLength(0);
    await finish('ADMIN', true).expect(201);
    expect(state.deductions).toHaveLength(1);
  });

  it('lets a supervisor finish when no charge is open', async () => {
    await finish('SUPERVISOR', false).expect(400);
    state.openCharges = 0;
    await finish('SUPERVISOR', true).expect(201);
    expect(state.deductions).toHaveLength(0);
  });
});
