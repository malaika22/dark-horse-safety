import { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { JwtAuthGuard } from '../auth/guards/auth.guards';
import { PrismaService } from '../prisma/prisma.service';
import { HrCockpitService } from './dashboard/hr-cockpit.service';
import { HrDashboardController } from './dashboard/hr-dashboard.controller';
import { PayrollExportController } from './payroll-review/payroll-export.controller';
import { PayrollReviewController } from './payroll-review/payroll-review.controller';
import { PayrollReviewService } from './payroll-review/payroll-review.service';
import { TimeEditRequestsController } from './time-edit-requests/time-edit-requests.controller';
import { TimeEditRequestsService } from './time-edit-requests/time-edit-requests.service';

// Made-up numbers: 10 h at 11 = 110 gross; a 77.77 time edit; a 5,555 deduction.
const AMOUNTS = /\b110\b|77\.77|5,?555/;
const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

const cycle = {
  id: 'c1',
  code: '2099-01',
  label: 'Test cycle',
  cycleNumber: 1,
  startDate: day('2000-01-01'),
  endDate: day('2099-01-01'),
  status: 'OPEN',
};
const person = {
  id: 'e1',
  code: 'PAY-TEST',
  firstName: 'Test',
  lastName: 'Person',
  displayName: null,
  payRate: 11,
  status: 'ACTIVE',
  adpEmployeeId: 'ADP-TEST',
  supervisor: null,
};
const edit = {
  id: 't1',
  // Not the payroll person, whose row would go on hold.
  employeeId: 'e2',
  employee: person,
  workDate: day('2026-01-02'),
  type: 'ADMIN_OVERRIDE',
  status: 'PENDING',
  lockedCycle: true,
  deltaHours: 1,
  dollarDelta: 77.77,
  dollarDeltaLabel: '+$77.77',
  createdAt: day('2026-01-03'),
  updatedAt: day('2026-01-03'),
};
const entry = {
  id: 'w1',
  employeeId: 'e1',
  workDate: day('2026-01-02'),
  hours: 10,
  payrollHours: 10,
  billableHours: 10,
  billable: true,
  category: 'REGULAR',
  status: 'APPROVED',
};

type Audit = { actor: string; action: string; target: string };
type Body = {
  data: {
    items: unknown[];
    gross: { regular: unknown };
    bonus: { deductionTotal: unknown };
    grossTotal: unknown;
  };
};

/** Every model answers "nothing" unless listed here. */
function fakePrisma(audits: Audit[]) {
  const empty: Record<string, unknown> = {
    count: 0,
    findMany: [],
    groupBy: [],
    findFirst: null,
    findUnique: null,
    aggregate: { _sum: {}, _max: {} },
  };
  const filled: Record<string, Record<string, unknown>> = {
    payCycle: { findFirst: cycle, findUnique: cycle, findMany: [cycle] },
    employee: { findMany: [person], findUnique: person },
    timeEntry: {
      findMany: [entry],
      groupBy: [{ ...entry, _sum: { hours: 10 }, _count: { _all: 1 } }],
    },
    timeEditRequest: {
      findMany: [edit],
      findUnique: edit,
      update: edit,
      count: 1,
    },
    bonusDeduction: { findMany: [{ amount: 5555, reason: 'Test' }] },
  };
  const special: Record<string, unknown> = {
    $queryRaw: () => Promise.resolve([]),
    user: {
      // The user id is the role, so each request picks who asks.
      findUnique: ({ where }: { where: { id: string } }) =>
        Promise.resolve({
          id: where.id,
          role: where.id,
          status: 'ACTIVE',
          firstName: 'Test',
          lastName: where.id,
        }),
    },
    accessAuditEvent: {
      create: ({ data }: { data: Audit }) => {
        audits.push(data);
        return Promise.resolve(data);
      },
    },
  };
  return new Proxy(special, {
    get: (target, model: string) => {
      if (model in target || model === 'then') return target[model];
      return new Proxy(
        {},
        {
          get: (_, method: string) => () =>
            Promise.resolve(filled[model]?.[method] ?? empty[method]),
        },
      );
    },
  });
}

describe('pay amounts', () => {
  let app: INestApplication<App>;
  const audits: Audit[] = [];
  const savedKey = process.env.RESTRICTED_DATA_KEY;
  const get = (path: string, role: string) =>
    request(app.getHttpServer()).get(path).set('x-role', role);

  beforeAll(async () => {
    delete process.env.RESTRICTED_DATA_KEY;
    const module = await Test.createTestingModule({
      controllers: [
        PayrollReviewController,
        PayrollExportController,
        TimeEditRequestsController,
        HrDashboardController,
      ],
      providers: [
        PayrollReviewService,
        TimeEditRequestsService,
        HrCockpitService,
        { provide: PrismaService, useValue: fakePrisma(audits) },
      ],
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
    app = module.createNestApplication();
    // One listening port for the whole file. Without it each request opens its own, and under a busy
    // test run a request can land on another worker's app.
    await app.listen(0, '127.0.0.1');
  });
  afterAll(async () => {
    if (savedKey !== undefined) process.env.RESTRICTED_DATA_KEY = savedKey;
    await app.close();
  });
  beforeEach(() => (audits.length = 0));

  const pages = [
    '/hr/payroll-review/kpi',
    '/hr/payroll-review/lock-preview',
    '/hr/payroll-review/off-cycle',
    '/hr/payroll-review/off-cycle/kpi',
    '/hr/payroll-review/off-cycle/preview',
    '/hr/payroll-export/kpi',
    '/hr/payroll-export/confirm',
    '/hr/time-edit-requests',
    '/hr/time-edit-requests/t1',
  ];
  const exports: Array<[path: string, target: RegExp]> = [
    ['/hr/payroll-review/off-cycle/export', /OFF-CYCLE/],
    ['/hr/payroll-export/table', /2099-01/],
  ];

  it.each(pages)(
    '%s: an admin sees the amounts straight away, and reading is not logged',
    async (path) => {
      const res = await get(path, 'ADMIN').expect(200);
      expect(res.text).toMatch(AMOUNTS);
      expect(res.text).not.toMatch(/•|reveal|masked/i);
      expect(audits).toHaveLength(0);
    },
  );

  it.each(exports)(
    '%s: a downloaded file with pay is still logged, without the amounts',
    async (path, target) => {
      const res = await get(path, 'ADMIN').expect(200);
      expect(res.text).toMatch(AMOUNTS);
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        actor: 'T. ADMIN',
        action: 'PAY AMOUNTS EXPORTED',
      });
      expect(audits[0].target).toMatch(target);
      expect(JSON.stringify(audits[0])).not.toMatch(AMOUNTS);
    },
  );

  it.each(
    ['SUPERVISOR', 'OPERATOR', 'TECHNICIAN'].flatMap((role) =>
      [...pages, ...exports.map(([path]) => path)].map((path) => [role, path]),
    ),
  )(
    '%s gets no pay amount from %s, and nothing is logged',
    async (role, path) => {
      const res = await get(path, role);
      // Time edits are open to supervisors; the rest is refused.
      const open = role === 'SUPERVISOR' && path.startsWith('/hr/time-edit');
      expect(res.status).toBe(open ? 200 : 403);
      expect(res.text).not.toMatch(AMOUNTS);
      expect(audits).toHaveLength(0);
    },
  );

  it('gives a supervisor the time edits without their pay effect, also after an action', async () => {
    const list = await get('/hr/time-edit-requests', 'SUPERVISOR');
    expect((list.body as Body).data.items).toHaveLength(1);
    expect(list.text).not.toMatch(AMOUNTS);
    const acted = await request(app.getHttpServer())
      .post('/hr/time-edit-requests/t1/admin-note')
      .set('x-role', 'SUPERVISOR')
      .send({ adminNote: 'x' })
      .expect(201);
    expect(acted.text).not.toMatch(AMOUNTS);
    expect(audits).toHaveLength(0);
  });

  it('shows an admin the HR dashboard amounts straight away, with no audit entry', async () => {
    const res = await get('/hr/dashboard/cockpit', 'ADMIN').expect(200);
    const { gross, bonus } = (res.body as Body).data;
    expect(gross).toMatchObject({ total: 110, hours: 10 });
    expect(gross.regular).toEqual({ hours: 10, value: 110 });
    expect(bonus.deductionTotal).toBe(5555);
    expect(audits).toHaveLength(0);
  });

  it.each(['SUPERVISOR', 'OPERATOR', 'TECHNICIAN'])(
    'the HR dashboard gives %s no pay amount',
    async (role) => {
      const res = await get('/hr/dashboard/cockpit', role).expect(200);
      expect(res.text).not.toMatch(AMOUNTS);
      const { gross, bonus } = (res.body as Body).data;
      expect(gross).toBeNull();
      expect(bonus.deductionTotal).toBeNull();
      expect(audits).toHaveLength(0);
    },
  );

  it('reads as "Not available" when no amount can be shown, never 0', async () => {
    person.payRate = null as never;
    const res = await get('/hr/payroll-export/confirm', 'ADMIN');
    person.payRate = 11;
    expect((res.body as Body).data.grossTotal).toBe('Not available');
  });
});
