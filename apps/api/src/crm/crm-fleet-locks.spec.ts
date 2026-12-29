import { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { JwtAuthGuard } from '../auth/guards/auth.guards';
import type { AuthUser } from '../common/decorators/current-user.decorator';
import { AssetsController } from '../fleet/assets/assets.controller';
import { AssetsService } from '../fleet/assets/assets.service';
import { InspectionsController } from '../fleet/inspections/inspections.controller';
import { InspectionsService } from '../fleet/inspections/inspections.service';
import { RepairRequestsController } from '../fleet/repair-requests/repair-requests.controller';
import { RepairRequestsService } from '../fleet/repair-requests/repair-requests.service';
import { UnaccountedController } from '../fleet/unaccounted/unaccounted.controller';
import { UnaccountedService } from '../fleet/unaccounted/unaccounted.service';
import { TimeOffController } from '../hr/time-off/time-off.controller';
import { TimeOffService } from '../hr/time-off/time-off.service';
import { FormRequestsController } from '../operations/form-requests/form-requests.controller';
import { FormRequestsService } from '../operations/form-requests/form-requests.service';
import { PrismaService } from '../prisma/prisma.service';
import { AccountabilityController } from './accountability/accountability.controller';
import { AccountabilityService } from './accountability/accountability.service';
import { ContactsController } from './contacts/contacts.controller';
import { ContactsService } from './contacts/contacts.service';
import { CustomersController } from './customers/customers.controller';
import { CustomersService } from './customers/customers.service';
import { DashboardController } from './dashboard/dashboard.controller';
import { DashboardService } from './dashboard/dashboard.service';
import { EodReportsController } from './eod-reports/eod-reports.controller';
import { EodReportsService } from './eod-reports/eod-reports.service';
import { FormRulesController } from './form-rules/form-rules.controller';
import { FormRulesService } from './form-rules/form-rules.service';
import { ItemRateMappingController } from './item-rate-mapping/item-rate-mapping.controller';
import { ItemRateMappingService } from './item-rate-mapping/item-rate-mapping.service';
import { LocationsController } from './locations/locations.controller';
import { LocationsService } from './locations/locations.service';
import { NetSuiteCustomerMappingController } from './netsuite-customer-mapping/netsuite-customer-mapping.controller';
import { NetSuiteCustomerMappingService } from './netsuite-customer-mapping/netsuite-customer-mapping.service';
import { NetSuiteItemMappingController } from './netsuite-item-mapping/netsuite-item-mapping.controller';
import { NetSuiteItemMappingService } from './netsuite-item-mapping/netsuite-item-mapping.service';
import { PricingRulesController } from './pricing-rules/pricing-rules.controller';
import { PricingRulesService } from './pricing-rules/pricing-rules.service';
import { QuotesController } from './quotes/quotes.controller';
import { QuotesService } from './quotes/quotes.service';
import { RequirementsController } from './requirements/requirements.controller';
import { RequirementsService } from './requirements/requirements.service';
import { RouteRulesController } from './route-rules/route-rules.controller';
import { RouteRulesService } from './route-rules/route-rules.service';
import { SalesActivitiesController } from './sales-activities/sales-activities.controller';
import { SalesActivitiesService } from './sales-activities/sales-activities.service';
import { TasksController } from './tasks/tasks.controller';
import { TasksService } from './tasks/tasks.service';

type Verb = 'post' | 'patch' | 'delete';
type Route = [Verb, string];

/** Answers every service method, so only the guards and the controllers decide. */
const anyService = new Proxy(
  {},
  {
    get: (_, name) =>
      name === 'then' || name === 'onModuleInit'
        ? undefined
        : () => ({ data: {} }),
  },
);

const SERVICES = [
  AssetsService,
  InspectionsService,
  RepairRequestsService,
  UnaccountedService,
  TimeOffService,
  FormRequestsService,
  AccountabilityService,
  ContactsService,
  CustomersService,
  DashboardService,
  EodReportsService,
  FormRulesService,
  ItemRateMappingService,
  LocationsService,
  NetSuiteCustomerMappingService,
  NetSuiteItemMappingService,
  PricingRulesService,
  QuotesService,
  RequirementsService,
  RouteRulesService,
  SalesActivitiesService,
  TasksService,
];

const prisma = {
  user: {
    // The user id is the role, so each request picks who asks.
    findUnique: ({ where }: { where: { id: string } }) =>
      Promise.resolve({ role: where.id, status: 'ACTIVE' }),
  },
  employee: {
    // The operator's login is tied to one employee record, "own".
    findFirst: ({ where }: { where: { id: string; userId: string } }) =>
      Promise.resolve(
        where.id === 'own' && where.userId === 'OPERATOR'
          ? { id: 'own' }
          : null,
      ),
  },
};

describe('who may use the CRM, fleet and request routes', () => {
  let app: INestApplication<App>;
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [
        AssetsController,
        InspectionsController,
        RepairRequestsController,
        UnaccountedController,
        TimeOffController,
        FormRequestsController,
        AccountabilityController,
        ContactsController,
        CustomersController,
        DashboardController,
        EodReportsController,
        FormRulesController,
        ItemRateMappingController,
        LocationsController,
        NetSuiteCustomerMappingController,
        NetSuiteItemMappingController,
        PricingRulesController,
        QuotesController,
        RequirementsController,
        RouteRulesController,
        SalesActivitiesController,
        TasksController,
      ],
      providers: [
        ...SERVICES.map((provide) => ({ provide, useValue: anyService })),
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
    app = module.createNestApplication<INestApplication<App>>();
    // One listening port for the whole file, so a busy test run can't cross wires.
    await app.listen(0, '127.0.0.1');
  });
  afterAll(() => app.close());

  const as = async (role: string, [verb, path]: Route, body: object = {}) =>
    (
      await request(app.getHttpServer())
        [verb](path)
        .set('x-role', role)
        .send(body)
    ).status;

  const posts = (base: string, ends: string[]) =>
    ends.map((end): Route => ['post', `${base}${end}`]);
  const managers: Route[] = [
    ...posts('/crm/customers', ['/bulk/archive', '/bulk/update', '/x/archive']),
    ['delete', '/crm/customers/x/documents/d'],
    ...posts('/crm/contacts', ['/bulk/archive', '/x/archive']),
    ...posts('/crm/locations', ['/bulk/archive', '/x/archive']),
    ...posts('/crm/quotes', [
      '/bulk/archive',
      '/send-due',
      '/x/convert-to-work-order',
      '/x/mark-won',
      '/x/mark-lost',
      '/x/archive',
    ]),
    ...posts('/crm/pricing-rules', [
      '/bulk/delete',
      '/x/approve',
      '/x/archive',
      '/x/duplicate',
    ]),
    ['patch', '/crm/item-rate-mapping/x/map'],
    ['patch', '/crm/item-rate-mapping/x/auto-sync'],
    ['patch', '/crm/item-rate-mapping/x/dhs-rate'],
    ...posts('/crm/item-rate-mapping', [
      '/sync',
      '/auto-match',
      '/x/unmap',
      '/x/accept-ns-rate',
      '/x/push-dhs-rate',
    ]),
    ['patch', '/crm/netsuite-customer-mapping/x/map'],
    ['patch', '/crm/netsuite-customer-mapping/x/auto-export'],
    ['patch', '/crm/netsuite-item-mapping/x/map'],
    ['patch', '/crm/netsuite-item-mapping/x/auto-sync'],
    ...['customer', 'item'].flatMap((kind) =>
      posts(`/crm/netsuite-${kind}-mapping`, [
        '/sync',
        '/auto-match',
        '/x/create',
        '/x/unmap',
      ]),
    ),
    ['patch', '/crm/form-rules/x'],
    ...posts('/crm/form-rules', [
      '',
      '/bulk/delete',
      '/x/archive',
      '/x/duplicate',
      '/x/copy-to-customer',
    ]),
    ['patch', '/crm/route-rules/x'],
    ...posts('/crm/route-rules', [
      '',
      '/bulk/delete',
      '/x/archive',
      '/x/copy-to-location',
    ]),
    ['patch', '/crm/requirements/x'],
    ...posts('/crm/requirements', ['', '/bulk/delete', '/x/archive']),
    ['post', '/crm/sales-activities/x/archive'],
    ['post', '/crm/tasks/x/archive'],
    ...posts('/crm/eod-reports', [
      '/bulk/remind',
      '/x/remind',
      '/x/request-detail',
      '/x/acknowledge',
    ]),
    ['patch', '/crm/accountability/weekly/x/review'],
    ['patch', '/crm/accountability/monthly/x/review'],
    ['post', '/crm/accountability/remind'],
    ['post', '/crm/dashboard/sync'],
    ...posts('/fleet', [
      '/assets/x/checkout',
      '/assets/x/check-in',
      '/inspections/records',
      '/inspections/x/repair',
      '/repair-requests/records',
      '/unaccounted/report',
    ]),
    ['post', '/operations/form-corrections'],
  ];
  it.each(managers)('%s %s: managers only', async (...route) => {
    expect(await as('OPERATOR', route)).toBe(403);
    expect(await as('SUPERVISOR', route)).toBeLessThan(300);
  });

  const everyone: Route[] = [
    ...['customers', 'contacts', 'locations', 'quotes'].flatMap(
      (name): Route[] => [
        ['post', `/crm/${name}`],
        ['patch', `/crm/${name}/x`],
      ],
    ),
    ...posts('/crm/quotes/x', ['/line-items', '/send', '/duplicate']),
    ['post', '/crm/sales-activities'],
    ['patch', '/crm/sales-activities/x'],
    // The service decides which prices an operator may edit.
    ['post', '/crm/pricing-rules'],
    ['patch', '/crm/pricing-rules/x'],
    ['post', '/crm/tasks'],
    ['patch', '/crm/tasks/x'],
    ...posts('/fleet', ['/assets/x/notes', '/repair-requests/x/notes']),
  ];
  it.each(everyone)('%s %s: operators too', async (...route) => {
    expect(await as('OPERATOR', route)).toBeLessThan(300);
  });

  it.each(['contacts', 'locations', 'sales-activities', 'tasks'])(
    'does not let an operator archive through the %s edit',
    async (name) => {
      const route: Route = ['patch', `/crm/${name}/x`];
      expect(await as('OPERATOR', route, { status: 'archived' })).toBe(403);
      expect(await as('OPERATOR', route, { status: 'ACTIVE' })).toBe(200);
      expect(await as('SUPERVISOR', route, { status: 'ARCHIVED' })).toBe(200);
    },
  );

  it.each(['/hr/time-off', '/hr/time-off/preview'])(
    '%s: an operator only for themselves, a supervisor for anyone',
    async (path) => {
      const route: Route = ['post', path];
      expect(await as('OPERATOR', route, { employeeId: 'other' })).toBe(403);
      expect(await as('OPERATOR', route, { employeeId: 'own' })).toBe(201);
      expect(await as('SUPERVISOR', route, { employeeId: 'other' })).toBe(201);
    },
  );
});

describe('edits that carry something only a manager may do', () => {
  const operator = { id: 'u1', role: 'OPERATOR' } as AuthUser;
  const supervisor = { id: 'u2', role: 'SUPERVISOR' } as AuthUser;
  const refused = 'Only admins and supervisors can do this';
  let found: Record<string, unknown>;
  let written: Record<string, unknown> | undefined;
  let where: Record<string, unknown> | undefined;
  /** Rows written, by id. */
  let ended: string[];
  /** The approved price already in use for the same customer and item, if any. */
  let inUse: Record<string, unknown> | null;
  const model = {
    findUnique: () => Promise.resolve(found),
    findFirst: () => Promise.resolve(inUse),
    create: ({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve((written = data)),
    update: (args: {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    }) => {
      if (args.where.id === 'old') ended.push('old');
      else [where, written] = [args.where, args.data];
      return Promise.resolve(args.data);
    },
  };
  const db: Record<string, unknown> = {
    customer: model,
    quote: model,
    eodReport: model,
    pricingRule: model,
    user: model,
  };
  db.$transaction = (run: (tx: unknown) => unknown) => run(db);
  const make = <T>(type: new (...args: never[]) => T) =>
    Reflect.construct(type, [db, { next: () => Promise.resolve('T-1') }]) as T;
  beforeEach(() => {
    found = { id: 'x' };
    written = undefined;
    where = undefined;
    ended = [];
    inUse = null;
  });

  it('keeps approval out of the pricing edit, for managers too', async () => {
    found = { id: 'x', approvalStatus: 'PENDING' };
    const service = make(PricingRulesService);
    const dto = { rate: 5, approvalStatus: 'APPROVED' };
    await service.update('x', dto, supervisor);
    expect(written).toMatchObject({ rate: 5 });
    expect(written).not.toHaveProperty('approvalStatus');
    await service.approve('x', supervisor);
    expect(written).toMatchObject({ approvalStatus: 'APPROVED' });
  });

  const newPrice = {
    customerId: 'c1',
    serviceItem: 'TEST ITEM',
    rateType: 'Per Day',
    notes: 'Test',
    rate: 5,
    effectiveFrom: '2026-02-01',
    approvalStatus: 'APPROVED',
    approvedBy: 'A. TEST',
    status: 'ACTIVE',
  };

  it('saves an operator price as waiting, and ends the old one only on approval', async () => {
    inUse = { id: 'old' };
    const service = make(PricingRulesService);
    await service.create(newPrice, { ...operator, email: '' });
    expect(written).toMatchObject({
      approvalStatus: 'PENDING',
      status: 'PENDING',
      ownerId: operator.id,
      approvedBy: undefined,
      approvedAt: undefined,
    });
    expect(ended).toEqual([]);

    found = { id: 'x', ...written };
    await service.approve('x', supervisor);
    expect(written).toMatchObject({
      approvalStatus: 'APPROVED',
      status: 'ACTIVE',
    });
    expect(ended).toEqual(['old']);
  });

  it('puts a manager price to use at once, ending the old one', async () => {
    inUse = { id: 'old' };
    await make(PricingRulesService).create(newPrice, supervisor);
    expect(written).toMatchObject({
      approvalStatus: 'APPROVED',
      status: 'ACTIVE',
    });
    expect(ended).toEqual(['old']);
  });

  it('lets an operator edit only their own waiting price, which stays waiting', async () => {
    const service = make(PricingRulesService);
    const waiting = { id: 'x', approvalStatus: 'PENDING', ownerId: 'u1' };
    const dto = { rate: 6, status: 'ACTIVE', approvalStatus: 'APPROVED' };
    found = waiting;
    await service.update('x', dto, operator);
    expect(written).toMatchObject({ rate: 6 });
    expect(written).not.toHaveProperty('status');
    expect(written).not.toHaveProperty('approvalStatus');
    // The write itself skips a price approved in the meantime.
    expect(where).toMatchObject({ approvalStatus: 'PENDING', ownerId: 'u1' });
    for (const change of [
      { approvalStatus: 'APPROVED' },
      { approvalStatus: null },
      { ownerId: 'u2' },
      { ownerId: null },
      { archivedAt: new Date(0) },
    ]) {
      found = { ...waiting, ...change };
      await expect(service.update('x', dto, operator)).rejects.toThrow(refused);
    }
    found = { ...waiting, approvalStatus: 'APPROVED' };
    await service.update('x', dto, supervisor);
    expect(written).toMatchObject({ rate: 6, status: 'ACTIVE' });
  });

  it('lets an operator edit a customer, but not its NetSuite number', async () => {
    found = { id: 'x', netsuiteId: '111' };
    const service = make(CustomersService);
    // The edit form resends the number it loaded.
    await service.update('x', { phone: '555', netsuiteId: '111' }, operator);
    expect(written).toMatchObject({ phone: '555' });
    for (const netsuiteId of ['222', ''])
      await expect(
        service.update('x', { netsuiteId }, operator),
      ).rejects.toThrow(refused);
    await expect(
      service.create({ netsuiteId: '222' } as never, operator),
    ).rejects.toThrow(refused);
    await service.update('x', { netsuiteId: '222' }, supervisor);
    expect(written).toMatchObject({ netsuiteId: '222' });
  });

  it('lets an operator edit a quote, but not decide or archive it', async () => {
    const service = make(QuotesService);
    jest
      .spyOn(
        service as unknown as { captureVersion: () => void },
        'captureVersion',
      )
      .mockReturnValue(undefined);
    found = { id: 'x', status: 'DRAFT' };
    await service.update('x', { notes: 'New', status: 'SENT' }, operator);
    expect(written).toMatchObject({ notes: 'New', status: 'SENT' });
    for (const status of ['WON', 'LOST', 'CONVERTED', 'ARCHIVED'])
      await expect(service.update('x', { status }, operator)).rejects.toThrow(
        refused,
      );
    await service.update('x', { status: 'WON' }, supervisor);
    expect(written).toMatchObject({ status: 'WON' });
    // A won quote's edit form resends its status.
    found = { id: 'x', status: 'WON' };
    await service.update('x', { notes: 'Typo', status: 'WON' }, operator);
    expect(written).toMatchObject({ notes: 'Typo' });
  });

  it('lets an operator note an EOD report, but not review or acknowledge it', async () => {
    const service = make(EodReportsService);
    const ack = '\n---ACK---\n{"by":"A. TEST","at":"2026-01-02"}';
    found = { id: 'x', status: 'SUBMITTED', notes: `Day${ack}` };
    await service.update('x', { notes: `Day, more${ack}` }, operator);
    expect(written).toMatchObject({ notes: `Day, more${ack}` });
    for (const dto of [
      { status: 'NEEDS_REVIEW' },
      { notes: 'Day' },
      { notes: 'Day\n---ACK---\n{"by":"SOMEONE ELSE"}' },
    ])
      await expect(service.update('x', dto, operator)).rejects.toThrow(refused);
    await service.update('x', { status: 'NEEDS_REVIEW' }, supervisor);
    expect(written).toMatchObject({ status: 'NEEDS_REVIEW' });

    const report = { reportDate: '2026-01-02', repId: 'r1' };
    await service.create({ ...report, status: 'SUBMITTED' }, operator);
    await expect(
      service.create({ ...report, status: 'COMPLETE' }, operator),
    ).rejects.toThrow(refused);
  });
});
