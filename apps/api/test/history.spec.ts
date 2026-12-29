import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { RecordEventsService } from '../src/common/services/record-events.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { qaEmail, signInAs } from './test-users';

type Job = { workOrderId: string; assignmentId: string };

/** The write routes that must leave an event. A slice that adds a writer adds its route here. */
const EVENT_ROUTES: {
  method: 'post' | 'patch';
  route: string;
  body: object;
  action: string;
  reason: string | null;
  /** The status the job must have first; it starts as OPEN. */
  from?: 'ON_HOLD';
}[] = [
  {
    method: 'post',
    route: '/crm/work-orders/:workOrderId/hold',
    body: { reason: 'QA HOLD' },
    action: 'HOLD',
    reason: 'QA HOLD',
  },
  {
    method: 'post',
    route: '/crm/work-orders/:workOrderId/release',
    body: { note: 'QA RELEASE' },
    action: 'RELEASE',
    reason: 'QA RELEASE',
    from: 'ON_HOLD',
  },
  {
    method: 'post',
    route: '/crm/work-orders/:workOrderId/cancel',
    body: { reason: 'QA CANCEL' },
    action: 'CANCEL',
    reason: 'QA CANCEL',
  },
  {
    method: 'patch',
    route: '/crm/work-orders/:workOrderId',
    body: { status: 'COMPLETE' },
    action: 'COMPLETE',
    reason: null,
  },
  {
    method: 'post',
    route: '/operations/dispatch/:assignmentId/override',
    body: { reason: 'QA OVERRIDE' },
    action: 'OVERRIDE',
    reason: 'QA OVERRIDE',
  },
];

describeWithDatabase('record history', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let supervisor: string;
  let customerId: string | undefined;
  let job: Job;

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    supervisor = await signInAs(app, 'SUPERVISOR');
  });

  beforeEach(async () => {
    const code = `QA-HISTORY-${randomUUID()}`;
    const customer = await prisma.customer.create({
      data: { code, name: code },
    });
    customerId = customer.id;
    const tech = await prisma.employee.findUniqueOrThrow({
      where: { code: 'QA-TECH-ONE' },
    });
    const workOrder = await prisma.workOrder.create({
      data: {
        code,
        customerId,
        status: 'OPEN',
        formsCompletedAt: new Date(),
        dispatchAssignments: {
          create: {
            employeeId: tech.id,
            scheduledDate: new Date('2026-01-07'),
          },
        },
      },
      include: { dispatchAssignments: true },
    });
    job = {
      workOrderId: workOrder.id,
      assignmentId: workOrder.dispatchAssignments[0].id,
    };
  });

  // The customer takes its work order and dispatch row with it.
  afterEach(async () => {
    if (!customerId) return;
    await prisma.recordEvent.deleteMany({
      where: { recordId: job?.workOrderId ?? '' },
    });
    await prisma.customer.delete({ where: { id: customerId } });
    customerId = undefined;
  });

  afterAll(() => app?.close());

  const history = (token: string) =>
    request(app.getHttpServer())
      .get(`/history/WORK_ORDER/${job.workOrderId}`)
      .set('Authorization', `Bearer ${token}`);

  it.each(EVENT_ROUTES)(
    '$method $route leaves one $action event',
    async ({ method, route, body, action, reason, from }) => {
      if (from)
        await prisma.workOrder.update({
          where: { id: job.workOrderId },
          data: { status: from },
        });
      const path = route.replace(/:(\w+)/, (_, key: keyof Job) => job[key]);
      const answer = await request(app.getHttpServer())
        [method](path)
        .set('Authorization', `Bearer ${supervisor}`)
        .send(body);
      expect(answer.status).toBeLessThan(300);

      const read = await history(await signInAs(app, 'OPERATOR'));
      expect(read.status).toBe(200);
      expect(read.body).toMatchObject({
        data: {
          total: 1,
          items: [{ action, reason, userName: 'Q. QA-SUPERVISOR' }],
        },
      });
    },
  );

  it('is closed to technicians and to people who are not signed in', async () => {
    expect((await history(await signInAs(app, 'TECHNICIAN'))).status).toBe(403);
    expect((await history('')).status).toBe(401);
  });

  it('a rollback leaves no event', async () => {
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: qaEmail('SUPERVISOR') },
    });
    await expect(
      prisma.$transaction(async (tx) => {
        await app.get(RecordEventsService).record(tx, {
          type: 'WORK_ORDER',
          id: job.workOrderId,
          action: 'HOLD',
          user: { ...user, email: user.email ?? '' },
        });
        throw new Error('change failed');
      }),
    ).rejects.toThrow('change failed');
    expect(
      await prisma.recordEvent.count({ where: { recordId: job.workOrderId } }),
    ).toBe(0);
  });
});
