import { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { JwtAuthGuard } from '../auth/guards/auth.guards';
import { FormRequestsController } from '../operations/form-requests/form-requests.controller';
import { FormRequestsService } from '../operations/form-requests/form-requests.service';
import { PrismaService } from '../prisma/prisma.service';
import { SafetyFormsController } from '../safety/forms/safety-forms.controller';
import { SafetyFormsService } from '../safety/forms/safety-forms.service';
import { JsaDetailsService } from '../safety/records/jsa-details';
import type { PermitRecord } from '../safety/records/permits.data';
import { ReportsHubService } from '../safety/records/reports-hub.service';
import {
  applyLiveSafetyOps,
  SafetyOpsService,
} from '../safety/records/safety-ops.service';
import { SafetyRecordsController } from '../safety/records/safety-records.controller';
import { SafetyRecordsService } from '../safety/records/safety-records.service';
import { SettingsController } from '../settings/settings.controller';
import { SettingsService } from '../settings/settings.service';
import { EmployeeRecordService } from './employees/employee-record.service';
import { EmployeesController } from './employees/employees.controller';
import { EmployeesService } from './employees/employees.service';
import { RestrictedService } from './employees/restricted.service';
import { GpsFlagsController } from './gps-flags/gps-flags.controller';
import { GpsFlagsService } from './gps-flags/gps-flags.service';
import { TimeOffController } from './time-off/time-off.controller';
import { TimeOffService } from './time-off/time-off.service';
import { TrainingController } from './training/training.controller';
import { TrainingService } from './training/training.service';

// Everything here is made up. Every phone ends in 01xx after 555.
const PHONE = /555[\s.)-]*01\d\d/;
const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const ROLES = ['ADMIN', 'SUPERVISOR', 'OPERATOR'];

const permit = (row: Partial<PermitRecord>) =>
  ({
    id: 'X',
    wo: '28000431',
    customer: 'TEST CO',
    location: 'WELL 1',
    job: 'TEST JOB',
    submittedBy: 'T. TECH',
    technician: 'T. TECH',
    reviewer: '—',
    status: 'SUBMITTED',
    dateOn: '2026-01-02',
    fields: [],
    sections: [],
    signoffs: [],
    history: [],
    priorOverrides: [],
    photos: [],
    source: 'handoff',
    ...row,
  }) as unknown as PermitRecord;

const ptw = permit({
  id: '2099 60000214-PTW',
  type: 'PTW',
  job: 'CALL 432-555-0101 BEFORE ENTRY',
  fields: [
    { label: 'CONTACT', value: 'J. DOE (432) 555-0102' },
    { label: 'SPACE / TANK', value: '9876543210' },
    { label: 'GPS', value: '31.1234567,-101.1234567' },
  ],
  sections: [
    {
      title: 'GAS READINGS · 1',
      items: [{ title: 'READING 1', note: 'O2 20.9 · CO 35', status: 'RECORDED' }],
    },
  ],
  signoffs: [
    { name: 'J. DOE', role: 'CREW', meta: '432.555.0103', status: 'SIGNED' },
  ],
});
const plain = permit({ id: '2099 60000215-PTW', type: 'PTW' });
const jsa = permit({ id: '2099 60000216-JSA', type: 'JSA' });
const jsaRow = {
  submission_number: jsa.id,
  source_row: 1,
  fields: {
    EMS: '911',
    FIRE: '432-555-0104',
    'NAME OF SUPERVISOR IN CHARGE OF CREW & PHONE NUMBER': 'J. DOE 4325550105',
    'JOB STEP': 'Lift',
    HAZARD: 'Call 432 555 0106',
  },
};
const submission = {
  id: 's1',
  code: 'SUB-1',
  submissionNumber: '2099 60000217-CSP',
  workOrderCode: null,
  submittedAt: day('2026-01-02'),
  createdAt: day('2026-01-02'),
  status: 'LOCKED',
  form: { title: 'Permit', definition: { sections: [] } },
  meta: {},
  values: {
    contact_name_phone_number: 'J. DOE 432-555-0107',
    space_information_tank: '9876543210',
    personnel: [{ name: 'J. DOE', emergency_phone_number: '432-555-0108' }],
  },
};
const correction = {
  id: 'c1',
  code: 'FCR-1',
  status: 'RESUBMITTED',
  submissionId: 's1',
  createdAt: day('2026-01-03'),
  requestedBy: 'O. OFFICE',
  issueFlagged: 'Wrong contact',
  correctionInstruction: 'Fix it',
  resubmission: {
    version: 'V2',
    resubmittedBy: 'T. TECH',
    submitted: '2026-01-04T00:00:00.000Z',
    values: { contact_name_phone_number: 'J. DOE 432-555-0109' },
  },
};

const employee = {
  id: 'e1',
  code: 'PAY-TEST',
  firstName: 'Test',
  lastName: 'Person',
  displayName: 'PERSON, TEST',
  crew: null,
  roleTitle: 'Technician',
  status: 'ACTIVE',
  bbsThisWeek: '0',
  createdAt: day('2026-01-01'),
  updatedAt: day('2026-01-01'),
};
const request1 = {
  id: 't1',
  employeeId: 'e1',
  employee,
  type: 'SICK',
  formType: 'FAMILY MEDICAL',
  reason: 'MADE-UP REASON',
  partDayDetail: 'MADE-UP NOTE',
  decisionNote: 'MADE-UP DECISION',
  attachments: [{ name: 'MADE-UP FILE' }],
  balanceAfter: 77,
  status: 'APPROVED',
  startDate: day('2026-02-03'),
  endDate: day('2026-02-04'),
  startLabel: '2026-02-03',
  endLabel: '2026-02-04',
  requestedLabel: '2026-01-20',
  requestedAt: day('2026-01-20'),
  hoursRequested: 0,
  dayCount: 2,
  createdAt: day('2026-01-20'),
  updatedAt: day('2026-01-20'),
};
const LEAVE = /SICK|MEDICAL|MADE-UP|"type"|"reason"|balanceAfter|77/;

const sse = (id: string, role: string) => ({
  id,
  payload: {
    submission_date: '2026-01-05',
    sse_person_key: 'PERSON, TEST',
    mentor_person_key: 'MENTOR, TEST',
    role_of_submitter: role,
    overall_rating_sse: '87',
    overall_rating_mentor: '88',
    fields: { COMMENTS: 'MADE-UP COMMENT' },
  },
});
const RATING = /MADE-UP|\b87\b|\b88\b/;
const record = {
  id: 'r1',
  employeeId: 'e1',
  employee,
  kind: 'SSE',
  topic: 'SSE',
  score: '87/130',
  status: 'COMPLETE',
  completedAt: day('2026-01-05'),
};
const flag = {
  id: 'g1',
  type: 'OUTSIDE_GEOFENCE',
  eventAt: day('2026-01-06'),
  distanceMi: 2,
  geofenceFt: 500,
  eventType: 'CLOCK-IN',
  clockLat: 31.5,
  clockLng: -101.5,
  decision: 'PENDING',
  employee,
};

type Audit = { action: string; target: string };
type Where = { where?: { dataset?: string; AND?: unknown[] } };

/** Every model answers "nothing" unless listed here. */
function fakePrisma(audits: Audit[], asked: unknown[]) {
  const empty: Record<string, unknown> = {
    count: 0,
    findMany: [],
    groupBy: [],
    findFirst: null,
    findUnique: null,
    aggregate: { _sum: {}, _max: {} },
  };
  const filled: Record<string, Record<string, unknown>> = {
    safetyForm: {
      findFirst: { id: 'f1', code: 'SF-HANDOFF-PTW', title: 'Permit', updatedAt: day('2026-01-01') },
    },
    safetyFormSubmission: { findFirst: submission, findUnique: submission },
    formCorrectionRequest: { findFirst: correction, findMany: [correction] },
    employee: { findFirst: employee, findUnique: employee },
    timeOffRequest: {
      findMany: [request1],
      findUnique: request1,
      create: request1,
      count: 1,
    },
    trainingRecord: { findMany: [record], count: 1 },
    hrGpsFlag: { findMany: [flag], findUnique: flag },
  };
  const special: Record<string, unknown> = {
    $queryRaw: (sql: TemplateStringsArray) =>
      Promise.resolve(
        sql.join('?').includes("'supp_jsa_details'")
          ? [{ id: 'h1', sub: jsa.id }]
          : [],
      ),
    handoffRecord: {
      findMany: ({ where }: Where) =>
        Promise.resolve(
          where?.dataset === 'supp_sse_mentor_ratings'
            ? [sse('m', 'MENTOR'), sse('s', 'SSE')]
            : where && 'id' in where
              ? [{ payload: jsaRow }]
              : [],
        ),
    },
    user: {
      // The user id is the role, so each request picks who asks.
      findUnique: ({ where }: { where: { id: string } }) =>
        Promise.resolve({ role: where.id, status: 'ACTIVE', firstName: 'Test', lastName: where.id }),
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
          get: (_, method: string) => (args: unknown) => {
            if (model === 'timeOffRequest' || model === 'trainingRecord')
              asked.push(args);
            return Promise.resolve(filled[model]?.[method] ?? empty[method]);
          },
        },
      );
    },
  });
}

describe('private details', () => {
  let app: INestApplication<App>;
  const audits: Audit[] = [];
  const asked: unknown[] = [];
  const get = (path: string, role: string) =>
    request(app.getHttpServer()).get(encodeURI(path)).set('x-role', role);

  beforeAll(async () => {
    applyLiveSafetyOps({ permits: [ptw, plain, jsa] });
    const prisma = fakePrisma(audits, asked) as unknown as PrismaService;
    const settings = new SettingsService(prisma);
    // Its defaults seeding is not under test.
    jest
      .spyOn(settings as unknown as { ensure: () => Promise<void> }, 'ensure')
      .mockResolvedValue();
    const module = await Test.createTestingModule({
      controllers: [
        SafetyRecordsController,
        SafetyFormsController,
        FormRequestsController,
        SettingsController,
        TimeOffController,
        TrainingController,
        GpsFlagsController,
        EmployeesController,
      ],
      providers: [
        SafetyOpsService,
        JsaDetailsService,
        SafetyFormsService,
        FormRequestsService,
        TimeOffService,
        TrainingService,
        GpsFlagsService,
        RestrictedService,
        {
          provide: EmployeesService,
          useFactory: (restricted: RestrictedService, records: EmployeeRecordService) =>
            new EmployeesService(prisma, {} as never, {} as never, restricted, records),
          inject: [RestrictedService, EmployeeRecordService],
        },
        {
          provide: EmployeeRecordService,
          useValue: new EmployeeRecordService(prisma, {} as never),
        },
        { provide: SafetyRecordsService, useValue: {} },
        { provide: ReportsHubService, useValue: {} },
        { provide: SettingsService, useValue: settings },
        { provide: PrismaService, useValue: prisma },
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
  afterAll(() => app.close());
  beforeEach(() => {
    audits.length = 0;
    asked.length = 0;
  });

  // Each response that carries form answers, and what its reveal is logged as.
  const forms: Array<[path: string, target: string]> = [
    [`/safety/permits/${ptw.id}`, `PTW ${ptw.id}`],
    [`/safety/permits/${jsa.id}`, `JSA ${jsa.id}`],
    ['/safety/forms/f1/preview', 'FORM 2099 60000217-CSP'],
    ['/settings/forms/documents/SUB-1', 'FORM SUB-1'],
    ['/operations/form-corrections/c1', 'FORM CORRECTION FCR-1'],
  ];

  it.each(forms)('%s: phones masked for every role', async (path) => {
    for (const role of ROLES) {
      const res = await get(path, role).expect(200);
      expect(res.text).toContain('•••• 01');
      expect(res.text).not.toMatch(PHONE);
      expect(res.text).toContain(`"canReveal":${role === 'ADMIN'}`);
    }
    expect(audits).toEqual([]);
  });

  it.each(forms)('%s: an admin reveal is logged once', async (path, target) => {
    const res = await get(`${path}?reveal=1`, 'ADMIN').expect(200);
    expect(res.text).toMatch(PHONE);
    expect(res.text).not.toContain('••••');
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: 'FORM PHONES REVEALED', target });
    // Without the time, whose milliseconds can be any 3 digits.
    expect(
      JSON.stringify({ ...audits[0], occurredAt: null }),
    ).not.toMatch(/555|•/);
  });

  it.each(forms)('%s: the flag does nothing for others', async (path) => {
    for (const role of ['SUPERVISOR', 'OPERATOR']) {
      const res = await get(`${path}?reveal=1`, role).expect(200);
      expect(res.text).not.toMatch(PHONE);
    }
    expect(audits).toEqual([]);
  });

  it('keeps every other answer as it is, and logs nothing without a phone', async () => {
    const res = await get(`/safety/permits/${ptw.id}`, 'OPERATOR');
    const { data } = res.body as { data: PermitRecord };
    expect(data).toMatchObject({ id: ptw.id, wo: ptw.wo, sections: ptw.sections });
    expect(data.fields.slice(1)).toEqual(ptw.fields.slice(1));
    const form = await get(`/safety/permits/${jsa.id}`, 'OPERATOR');
    expect(form.text).toContain('{"label":"EMS","value":"911"}');
    await get(`/safety/permits/${plain.id}?reveal=1`, 'ADMIN').expect(200);
    expect(audits).toEqual([]);
  });

  it('masks the review list, and its search', async () => {
    const list = await get('/safety/permits', 'ADMIN').expect(200);
    expect(list.text).toContain('CALL •••• 0101');
    expect(list.text).not.toMatch(PHONE);
    const search = await get('/safety/permits?q=432-555-0101', 'OPERATOR');
    expect((search.body as { data: { total: number } }).data.total).toBe(0);
  });

  const timeOff = [
    '/hr/time-off?type=SICK&sort=type&q=sick',
    '/hr/time-off/calendar?type=SICK&q=sick',
    '/hr/time-off/export',
    '/hr/time-off/t1',
  ];
  it.each(timeOff)('%s: operators get the dates only', async (path) => {
    const res = await get(path, 'OPERATOR').expect(200);
    expect(res.text).toContain('2026-02-03');
    expect(res.text).not.toMatch(LEAVE);
    // Nor can they find it out by filtering, sorting or searching on it.
    expect(JSON.stringify(asked)).not.toMatch(/"type":|"reason":|"formType":/);
  });

  it('managers keep the leave type and reason', async () => {
    for (const role of ['ADMIN', 'SUPERVISOR']) {
      for (const path of timeOff)
        expect((await get(path, role)).text).toContain('SICK');
      const one = await get('/hr/time-off/t1', role);
      expect(one.text).toContain('MADE-UP REASON');
    }
  });

  it('leave review is for managers; a new request answers an operator without its type', async () => {
    await get('/hr/time-off/t1/review', 'OPERATOR').expect(403);
    await get('/hr/time-off/t1/review', 'SUPERVISOR').expect(200);
    const res = await request(app.getHttpServer())
      .post('/hr/time-off')
      .set('x-role', 'OPERATOR')
      .send({ employeeId: 'e1', type: 'SICK', startDate: '2026-02-03', endDate: '2026-02-04' })
      .expect(201);
    expect(res.text).not.toMatch(LEAVE);
  });

  it('the employee page follows the same rule', async () => {
    const operator = await get('/hr/employees/e1/time-off', 'OPERATOR').expect(200);
    expect(operator.text).toContain('2026-02-03');
    expect(operator.text).not.toMatch(LEAVE);
    expect((operator.body as { data: object }).data).not.toHaveProperty('paid');
    const boss = await get('/hr/employees/e1/time-off', 'SUPERVISOR').expect(200);
    expect(boss.body).toMatchObject({
      data: { items: [{ type: 'SICK', days: 2 }], paid: null },
    });
  });

  it.each([
    '/hr/training/sse',
    '/hr/training/records?sort=score',
    '/hr/training/records/export',
    '/hr/employees/e1/forms',
    '/hr/employees/e1/training',
  ])('%s: ratings and comments for managers only', async (path) => {
    const operator = await get(path, 'OPERATOR').expect(200);
    expect(operator.text).toMatch(/PERSON|2026-01-05/);
    expect(operator.text).not.toMatch(RATING);
    expect(JSON.stringify(asked)).not.toContain('scoreValue');
    expect((await get(path, 'SUPERVISOR')).text).toMatch(RATING);
  });

  it('clock-in positions are refused to operators', async () => {
    for (const path of ['/hr/gps-flags', '/hr/gps-flags/g1']) {
      await get(path, 'OPERATOR').expect(403);
      await get(path, 'SUPERVISOR').expect(200);
    }
  });
});
