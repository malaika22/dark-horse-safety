import { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { PrismaService } from '../../prisma/prisma.service';
import { EmployeePhoneService } from './employee-phone.service';
import { EmployeeRecordService } from './employee-record.service';
import { EmployeesController } from './employees.controller';
import { EmployeesService } from './employees.service';
import { RestrictedService } from './restricted.service';

// Everything here is made up.
const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const ROLES = ['ADMIN', 'SUPERVISOR', 'OPERATOR'] as const;
const name = {
  id: 'e1',
  code: 'PAY-TEST',
  firstName: 'Test',
  lastName: 'Person',
  displayName: 'PERSON, TEST',
};
const person = {
  ...name,
  roleTitle: 'Technician',
  status: 'ACTIVE',
  email: 'test@example.com',
  assignedTruck: 'DHS 99',
  adpEmployeeId: 'ADP-77',
  updatedAt: day('2026-01-01'),
  supervisor: null,
  reports: [{ ...name, id: 'e2', code: 'PAY-OTHER' }],
  notes: [
    {
      id: 'note-1',
      text: 'OFFICE NOTE',
      createdAt: '2026-01-02T00:00:00.000Z',
    },
  ],
  auditHistory: [
    {
      id: `audit-${Date.UTC(2026, 0, 2)}`,
      when: 'Just now',
      label: 'Note added',
    },
  ],
  payHistory: [
    { id: 'pay-1', date: '2026-01-03', by: 'Admin', label: 'Pay rate changed' },
  ],
  trainingCerts: [
    { id: 'cert-1', name: 'ADDED IN THE APP', status: 'PENDING' },
  ],
  user: {
    email: 'login@example.com',
    passwordHash: 'SECRET-HASH',
    status: 'ACTIVE',
  },
  // What the plain columns must never give away, should anything ever fill them.
  phone: '432-555-0101',
  homeAddress: '1 PRIVATE ST',
  payRate: 31.5,
};
const job = (code: string, more: object = {}) => ({
  id: `w-${code}`,
  code,
  status: 'COMPLETE',
  jobType: 'RENTAL',
  serviceDate: day('2026-02-03'),
  serviceEndDate: null,
  submissionNumber: `S-${code}`,
  customer: { id: 'c1', name: 'TEST CO' },
  location: null,
  ...more,
});
const ticket = (code: string, workOrder: object | null, more: object = {}) => ({
  id: `t-${code}`,
  code,
  status: 'APPROVED',
  submissionNumber: `N-${code}`,
  submittedValue: 0,
  adjustedValue: null,
  detailPacket: null,
  createdAt: day('2026-02-04'),
  customer: { id: 'c1', name: 'TEST CO' },
  workOrder,
  ...more,
});
const entry = (id: string, more: object = {}) => ({
  id,
  workDate: day('2026-02-03'),
  cycleLabel: '2026-03',
  category: 'REGULAR',
  hours: 8.25,
  clockIn: '06:00',
  clockOut: '14:15',
  status: 'APPROVED',
  customerName: 'TEST CO',
  workOrderCode: '1001',
  duplicateOfId: null,
  ...more,
});

type Args = { where?: Record<string, unknown>; skip?: number; take?: number };

function fakePrisma(
  calls: Array<{ model: string; method: string; args: Args }>,
  audits: unknown[],
) {
  const answers: Record<string, unknown> = {
    'employee.findUnique': person,
    'employee.findFirst': person,
    'workOrder.count': 60,
    'workOrder.findMany': [
      job('1001'),
      job('1002', { location: { id: 'l1', name: 'WELL 1' } }),
    ],
    'salesTicket.count': 3,
    'salesTicket.findMany': [
      ticket('ST-1', {
        id: 'w1',
        code: '1001',
        serviceDate: day('2026-02-03'),
        submissionNumber: 'S-1001',
        amount: 999,
      }),
      ticket(
        'ST-2',
        {
          id: 'w2',
          code: '1002',
          serviceDate: day('2026-02-01'),
          submissionNumber: 'S-1002',
          amount: 60,
        },
        {
          // Made in the app on a client's job: its own lines, not the client's.
          submissionNumber: null,
          status: 'SUBMITTED',
          submittedValue: 60,
          officeLines: [],
          detailPacket: {
            lineItems: [{ item: 'TECH TIME', qty: 2, rate: 30, amount: 60 }],
          },
        },
      ),
    ],
    'timeEntry.count': 2,
    'timeEntry.findMany': [
      entry('a'),
      entry('b', { duplicateOfId: 'a' }),
      entry('c', { category: 'NON_BILLABLE', hours: 1.5, workOrderCode: null }),
    ],
    'payCycle.findMany': [
      {
        code: '2026-03',
        startDate: day('2026-01-25'),
        endDate: day('2026-02-07'),
      },
    ],
    'trainingRecord.count': 1,
    'trainingRecord.findMany': [
      {
        id: 'r1',
        topic: 'REAL RECORD',
        kind: 'GENERAL',
        completedAt: day('2026-01-05'),
        expiryAt: null,
        status: 'COMPLETE',
      },
    ],
    'recordEvent.count': 2,
    'timeEditRequest.count': 1,
    'timeEditRequest.findMany': [
      {
        id: 'q1',
        workDate: day('2026-02-03'),
        status: 'PENDING',
        type: 'CLOCK_IN_CHANGE',
        workOrderCode: null,
      },
    ],
    'restrictedRecord.findMany': [],
  };
  const empty: Record<string, unknown> = {
    count: 0,
    findMany: [],
    findFirst: null,
    findUnique: null,
    groupBy: [],
  };
  const models = new Proxy(
    {},
    {
      get: (_, model: string) =>
        new Proxy(
          {},
          {
            get: (__, method: string) => (args: Args) => {
              calls.push({ model, method, args });
              if (model === 'timeEntry' && method === 'groupBy')
                return Promise.resolve(
                  JSON.stringify(args).includes('workOrderCode')
                    ? (
                        args.where?.workOrderCode as { in: string[] }
                      ).in.includes('1001')
                      ? [{ workOrderCode: '1001', _sum: { hours: 8.25 } }]
                      : []
                    : [{ cycleLabel: '2026-03' }, { cycleLabel: '2026-02' }],
                );
              return Promise.resolve(
                answers[`${model}.${method}`] ?? empty[method],
              );
            },
          },
        ),
    },
  ) as Record<string, unknown>;
  return new Proxy(models, {
    get: (target, key: string) => {
      if (key === 'then') return undefined;
      if (key === '$queryRaw')
        return (sql: TemplateStringsArray, ...values: unknown[]) => {
          calls.push({ model: 'raw', method: 'query', args: {} });
          const text = [
            // A tagged template, or a Prisma.sql object (the job labels).
            Array.isArray(sql) ? sql.join('?') : ((sql as { sql?: string }).sql ?? ''),
            ...values.map((v) => (v as { sql?: string })?.sql ?? ''),
          ].join(' ');
          if (text.includes('location_name'))
            return Promise.resolve([{ key: 'S-1001', site: 'SITE AS TYPED' }]);
          if (text.includes('supp_sales_ticket_derived'))
            return Promise.resolve([{ ticket: 'A1', total: 90 }]);
          if (text.includes('sales_line_items'))
            return Promise.resolve([
              {
                key: 'S-1001',
                ticketNumbers: ['A1', 'A2'],
                ticketTotals: [
                  { sales_ticket: 'A1', amount: 100 },
                  { sales_ticket: 'A2', amount: 40.5 },
                ],
                lines: [
                  {
                    sales_ticket: 'A1',
                    item: 'TRAILER PER DAY',
                    quantity: 2,
                    unit_price: 50,
                    line_total: 100,
                  },
                  {
                    sales_ticket: 'A2',
                    item: 'PARTS',
                    quantity: 1,
                    unit_price: 40.5,
                    line_total: 40.5,
                  },
                ],
                otherDocuments: null,
                otherLines: null,
              },
            ]);
          if (text.includes('time_correction'))
            return Promise.resolve(
              text.includes('count(*)')
                ? [{ n: 1 }]
                : [
                    {
                      submission: 'C-1',
                      date: '2026-01-04',
                      clockIn: '06:00',
                      clockOut: '15:00',
                      reason: 'FORGOT TO CLOCK IN',
                    },
                  ],
            );
          return Promise.resolve([]);
        };
      if (key === 'user')
        return {
          // The user id is the role, so each request picks who asks.
          findUnique: ({ where }: { where: { id: string } }) =>
            Promise.resolve({
              role: where.id,
              status: 'ACTIVE',
              firstName: 'Test',
              lastName: 'User',
            }),
        };
      if (key === 'accessAuditEvent')
        return {
          create: ({ data }: { data: unknown }) =>
            Promise.resolve(audits.push(data)),
        };
      return target[key];
    },
  });
}

describe('employee page', () => {
  let app: INestApplication<App>;
  const calls: Array<{ model: string; method: string; args: Args }> = [];
  const audits: unknown[] = [];
  const get = (path: string, role: string) =>
    request(app.getHttpServer())
      .get(`/hr/employees/e1${path}`)
      .set('x-role', role);
  const dataOf = async <T>(path: string, role: string) =>
    ((await get(path, role).expect(200)).body as { data: T }).data;

  beforeAll(async () => {
    const prisma = fakePrisma(calls, audits) as unknown as PrismaService;
    const assets = {
      catalog: () =>
        Promise.resolve([
          {
            assetCode: 'DHS-2',
            assetLabel: 'MONITOR',
            equipmentType: '',
            status: 'READY',
            parentTruck: 'DHS 99',
          },
          {
            assetCode: 'DHS-1',
            assetLabel: 'HARNESS',
            equipmentType: 'FALL',
            status: 'READY',
            parentTruck: 'DHS 99',
          },
          {
            assetCode: 'DHS-3',
            assetLabel: 'ON ANOTHER TRUCK',
            equipmentType: '',
            status: 'READY',
            parentTruck: 'DHS 98',
          },
        ]),
    };
    const records = new EmployeeRecordService(prisma, assets as never);
    const restricted = new RestrictedService(prisma);
    const module = await Test.createTestingModule({
      controllers: [EmployeesController],
      providers: [
        { provide: PrismaService, useValue: prisma },
        { provide: RestrictedService, useValue: restricted },
        { provide: EmployeePhoneService, useValue: { show: () => ({}) } },
        { provide: EmployeeRecordService, useValue: records },
        {
          provide: EmployeesService,
          useValue: new EmployeesService(
            prisma,
            {} as never,
            {} as never,
            restricted,
            records,
            {} as never,
          ),
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context
            .switchToHttp()
            .getRequest<{ headers: Record<string, string>; user: unknown }>();
          req.user = {
            id: req.headers['x-role'],
            role: req.headers['x-role'],
            email: 'u@example.com',
          };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
  });
  afterAll(() => app.close());
  beforeEach(() => {
    calls.length = 0;
    audits.length = 0;
  });

  it('gives each role exactly its own fields, and no role a restricted one', async () => {
    const everyone = [
      'archivedAt',
      'assignedTruck',
      'code',
      'company',
      'counts',
      'crew',
      'displayName',
      'email',
      'firstName',
      'hireDate',
      'id',
      'imported',
      'jobTitle',
      'lastDay',
      'lastName',
      'name',
      'offUntil',
      'offboardingStartedAt',
      'otherNames',
      'payrollProfile',
      'reports',
      'roleTitle',
      'status',
      'supervisor',
      'terminatedAt',
      'truck',
    ];
    const managers = [
      'adpEmployeeId',
      'assignedEquipment',
      'canEmailResetLink',
      'certExpiryDate',
      'certIssueDate',
      'certIssuingBody',
      'certReminderLeadDays',
      'certificationHeld',
      'companyCreditCard',
      'defaultTimeCategory',
      'emergencyContactName',
      'employmentType',
      'mobileAppAccess',
      'notes',
      'overtimeEligible',
      'payType',
      'ppeIssued',
      'sseEnabled',
      'sseEvaluationSchedule',
      'sseMentorId',
      'ssePeriodDays',
    ];
    const allowed = {
      OPERATOR: everyone,
      SUPERVISOR: [...everyone, ...managers],
      ADMIN: [...everyone, ...managers, 'payHistory', 'recorded'],
    };
    // The columns this made-up person leaves empty are undefined here (null in the database), so read the service, not the JSON.
    const service = app.get(EmployeesService);
    for (const role of ROLES) {
      const { data } = await service.getOne('e1', {
        manager: role !== 'OPERATOR',
        admin: role === 'ADMIN',
      });
      expect(Object.keys(data).sort()).toEqual([...allowed[role]].sort());
      const raw = (await get('', role).expect(200)).text;
      expect(raw).not.toMatch(/555|PRIVATE ST|31\.5|SECRET-HASH|login@example/);
      expect(/OFFICE NOTE|ADP-77/.test(raw)).toBe(role !== 'OPERATOR');
      expect(raw.includes('Pay rate changed')).toBe(role === 'ADMIN');
    }
  });

  it('counts only the tabs the viewer may open', async () => {
    const of = async (role: string) =>
      (await dataOf<{ counts: Record<string, number> }>('', role)).counts;
    expect(await of('OPERATOR')).toMatchObject({
      jobs: 60,
      tickets: 3,
      time: 0,
      forms: 0,
      training: 2,
      // The truck and the two assets on it: the rows the tab lists.
      equipment: 3,
      history: 0,
    });
    expect(await of('SUPERVISOR')).toMatchObject({
      time: 2,
      forms: 2,
      history: 0,
    });
    // Two login events, and one change noted on the employee.
    expect(await of('ADMIN')).toMatchObject({ time: 2, forms: 2, history: 3 });
  });

  it('dates a change noted on the employee by its own time, not "just now"', async () => {
    const { recorded } = await dataOf<{ recorded: unknown }>('', 'ADMIN');
    expect(recorded).toEqual([
      {
        id: `audit-${Date.UTC(2026, 0, 2)}`,
        at: '2026-01-02T00:00:00.000Z',
        label: 'Note added',
      },
    ]);
  });

  it('keeps pay, private details and timesheets from everyone else', async () => {
    for (const path of [
      '/restricted',
      '/restricted?reveal=1',
      '/pay-checks',
      '/pay-checks?reveal=1',
    ]) {
      await get(path, 'OPERATOR').expect(403);
      await get(path, 'SUPERVISOR').expect(403);
      await get(path, 'ADMIN').expect(200);
    }
    await request(app.getHttpServer())
      .patch('/hr/employees/e1/restricted')
      .set('x-role', 'SUPERVISOR')
      .send({ fields: { address: 'X' } })
      .expect(403);
    await get('/time', 'OPERATOR').expect(403);
    await get('/time', 'SUPERVISOR').expect(200);
  });

  it('pages jobs on the server, by employee id, with hours for managers only', async () => {
    type Jobs = {
      total: number;
      page: number;
      items: Array<Record<string, unknown>>;
    };
    const boss = await dataOf<Jobs>('/jobs?page=3&pageSize=20', 'SUPERVISOR');
    expect(boss).toMatchObject({ total: 60, page: 3, pageSize: 20 });
    expect(
      calls.find((c) => c.model === 'workOrder' && c.method === 'findMany')!
        .args,
    ).toMatchObject({
      skip: 40,
      take: 20,
      where: {
        isTest: false,
        dispatchAssignments: { some: { employeeId: 'e1' } },
      },
    });
    expect(boss.items[0]).toMatchObject({
      code: '1001',
      date: '2026-02-03',
      hours: 8.25,
      siteText: 'SITE AS TYPED',
    });
    // No time on the job is "not known", not 0.
    expect(boss.items[1]).toMatchObject({
      code: '1002',
      hours: null,
      siteText: null,
      location: { name: 'WELL 1' },
    });
    // One read each for the page, the count, the typed sites and the hours, and two for the status the job's own
    // page shows (the labels of finished client jobs), however many rows.
    expect(calls).toHaveLength(6);
    const operator = await dataOf<Jobs>('/jobs', 'OPERATOR');
    for (const row of operator.items) expect(row).not.toHaveProperty('hours');
  });

  it('shows what the customer was billed, document by document, and nothing about pay', async () => {
    type Tickets = {
      total: number;
      items: Array<{
        total: number;
        date: string;
        documents: Array<{ number: string; total: number; lines: unknown[] }>;
      }>;
    };
    const res = await get('/tickets?page=1', 'OPERATOR').expect(200);
    const { total, items } = (res.body as { data: Tickets }).data;
    expect(total).toBe(3);
    // A1 was invoiced at 90 after a discount; A2 has no invoiced figure, so its own total counts.
    expect(
      items[0].documents.map((d) => [d.number, d.total, d.lines.length]),
    ).toEqual([
      ['A1', 90, 1],
      ['A2', 40.5, 1],
    ]);
    expect(items[0]).toMatchObject({
      total: 130.5,
      date: '2026-02-03',
      job: { code: '1001' },
    });
    // Made in the app and not approved yet: its own lines and total.
    expect(items[1]).toMatchObject({
      total: 60,
      documents: [{ number: 'ST-2', status: 'SUBMITTED', total: 60 }],
    });
    expect(res.text).not.toMatch(/pay|gross|rate"|hours/i);
    expect(calls.map((c) => c.model)).not.toContain('restrictedRecord');
    expect(
      calls.find((c) => c.model === 'salesTicket' && c.method === 'findMany')!
        .args.where,
    ).toEqual({ employeeId: 'e1', archivedAt: null });
    calls.length = 0;
    const pay = await get('/pay-checks', 'ADMIN').expect(200);
    expect(pay.text).not.toMatch(/ST-|TRAILER|invoiced/);
    expect(calls.map((c) => c.model)).not.toContain('salesTicket');
  });

  it('adds up time by pay cycle without counting a repeated entry twice', async () => {
    type Time = {
      total: number;
      items: Array<{
        label: string;
        hours: number;
        byType: unknown;
        entries: Array<{ id: string; repeated: boolean }>;
      }>;
    };
    const time = await dataOf<Time>('/time?pageSize=1', 'SUPERVISOR');
    expect(time.total).toBe(2);
    expect(time.items).toHaveLength(1);
    expect(time.items[0]).toMatchObject({
      label: '2026-03',
      start: '2026-01-25',
      hours: 9.75,
      byType: [
        { type: 'REGULAR', hours: 8.25 },
        { type: 'NON_BILLABLE', hours: 1.5 },
      ],
    });
    expect(time.items[0].entries.map((e) => [e.id, e.repeated])).toEqual([
      ['a', false],
      ['b', true],
      ['c', false],
    ]);
  });

  it('keeps time corrections and their reasons for managers', async () => {
    expect((await get('/forms', 'OPERATOR').expect(200)).text).not.toMatch(
      /FORGOT|06:00|q1/,
    );
    expect(await dataOf('/forms', 'SUPERVISOR')).toMatchObject({
      timeEdits: [{ id: 'q1' }],
      timeCorrections: [{ reason: 'FORGOT TO CLOCK IN' }],
    });
  });

  it('lists training added in the app beside the real records, not instead of them', async () => {
    const topics = (
      await dataOf<Array<{ topic: string }>>('/training', 'OPERATOR')
    ).map((r) => r.topic);
    expect(topics).toEqual(['ADDED IN THE APP', 'REAL RECORD']);
  });

  it('lists the assets on the person’s own truck', async () => {
    expect(await dataOf('/equipment', 'OPERATOR')).toEqual({
      assets: [
        { code: 'DHS-1', label: 'HARNESS', type: 'FALL', status: 'READY' },
        { code: 'DHS-2', label: 'MONITOR', type: null, status: 'READY' },
      ],
      given: [],
      ppe: [],
    });
  });
});
