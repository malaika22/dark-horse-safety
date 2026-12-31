import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

/* eslint-disable @typescript-eslint/no-require-imports */
const step = require('../scripts/link-time-jobs.cjs') as {
  run: (db: unknown) => Promise<Record<string, number>>;
};
const { hashTable } = require('../scripts/history-fingerprint.cjs') as {
  hashTable: (
    db: unknown,
    table: string,
  ) => Promise<{ rows: number; checksum: string }>;
};
/* eslint-enable @typescript-eslint/no-require-imports */

type Answer = {
  status: number;
  body: {
    error?: { code?: string; message?: string };
    data?: Record<string, unknown>;
  };
};
class Rollback extends Error {}

/** Time tied to its job and its ticket (P6-S8). Every name and number is invented. */
describeWithDatabase('time tied to the job and the ticket', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let supervisor: string;
  let operator: string;
  let phone: { one: string; two: string };
  let tech: {
    one: { id: string; userId: string | null };
    two: { id: string; userId: string | null };
  };
  const tag = `QA-TIMEJOB-${randomUUID()}`.toUpperCase();
  const today = yardTodayYmd();
  const started = new Date();
  let customerId: string;
  const jobIds: string[] = [];

  const call = async (
    token: string,
    method: 'get' | 'post' | 'patch',
    path: string,
    body?: object,
  ): Promise<Answer> => {
    const sent = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
    const answer = await (body ? sent.send(body) : sent);
    return { status: answer.status, body: answer.body as Answer['body'] };
  };
  const office = (
    method: 'get' | 'post' | 'patch',
    path: string,
    body?: object,
  ) => call(supervisor, method, path, body);
  const ok = (answer: Answer) => {
    if (answer.status >= 300)
      throw new Error(
        `Refused with ${answer.status} ${answer.body.error?.code ?? ''}: ${String(answer.body.error?.message)}`,
      );
    return answer;
  };
  const people = () => [tech.one.id, tech.two.id];
  const entriesOf = (code: string) =>
    prisma.timeEntry.findMany({
      where: { workOrderCode: code },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        employeeId: true,
        workOrderId: true,
        salesTicketId: true,
      },
    });

  /** A job for today with both technicians on it, posted and accepted. */
  const makeJob = async () => {
    await prisma.dispatchAssignment.deleteMany({
      where: { workOrder: { customerId } },
    });
    const made = ok(
      await office('post', '/crm/work-orders', {
        customerId,
        status: 'OPEN',
        serviceDate: today,
        technicianIds: people(),
      }),
    );
    const { id, code } = made.body.data as { id: string; code: string };
    jobIds.push(id);
    const rows = await prisma.dispatchAssignment.findMany({
      where: { workOrderId: id },
    });
    ok(
      await office('post', '/operations/dispatch/post-to-mobile', {
        ids: rows.map((row) => row.id),
        date: today,
      }),
    );
    const of = (employeeId: string) =>
      rows.find((row) => row.employeeId === employeeId)!.id;
    const job = { id, code, one: of(tech.one.id), two: of(tech.two.id) };
    ok(await call(phone.one, 'post', `/mobile/v1/jobs/${job.one}/accept`));
    ok(await call(phone.two, 'post', `/mobile/v1/jobs/${job.two}/accept`));
    return job;
  };
  const ticket = async (token: string, assignmentId: string) =>
    (
      ok(
        await call(
          token,
          'post',
          `/mobile/v1/jobs/${assignmentId}/sales-ticket`,
          { lineItems: [{ item: 'QA LABOR', hours: 2, rate: 10 }] },
        ),
      ).body.data as { id: string }
    ).id;

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    supervisor = await signInAs(app, 'SUPERVISOR');
    operator = await signInAs(app, 'OPERATOR');
    phone = {
      one: await signInAs(app, 'TECHNICIAN'),
      two: await signInAs(app, 'TECHNICIAN_2'),
    };
    const employee = (code: string) =>
      prisma.employee.findUniqueOrThrow({
        where: { code },
        select: { id: true, userId: true },
      });
    tech = {
      one: await employee('QA-TECH-ONE'),
      two: await employee('QA-TECH-TWO'),
    };
    customerId = (
      await prisma.customer.create({ data: { code: tag, name: tag } })
    ).id;
  });

  // Only what this file made. The customer takes its jobs, assignments and tickets with it.
  afterAll(async () => {
    if (prisma && customerId) {
      const codes = (
        await prisma.workOrder.findMany({
          where: { customerId },
          select: { code: true },
        })
      ).map((job) => job.code);
      const users = [tech.one.userId, tech.two.userId].filter(
        (id): id is string => !!id,
      );
      const entries = (
        await prisma.timeEntry.findMany({
          where: { employeeId: { in: people() }, workOrderCode: { in: codes } },
          select: { id: true },
        })
      ).map((row) => row.id);
      const flags = (
        await prisma.hrGpsFlag.findMany({
          where: { timeEntryId: { in: entries } },
          select: { id: true },
        })
      ).map((row) => row.id);
      await prisma.mobileNotification.deleteMany({
        where: { userId: { in: users }, createdAt: { gte: started } },
      });
      await prisma.hrGpsFlag.deleteMany({ where: { id: { in: flags } } });
      await prisma.timeEntry.deleteMany({ where: { id: { in: entries } } });
      await prisma.recordEvent.deleteMany({
        where: { recordType: 'WORK_ORDER', recordId: { in: jobIds } },
      });
      await prisma.salesTicket.deleteMany({ where: { customerId } });
      await prisma.customer.delete({ where: { id: customerId } });
    }
    await app?.close();
  });

  it("ties a clock-in to its job, and to the technician's own ticket or the job's only one", async () => {
    const job = await makeJob();
    // Before any ticket: the job only.
    const first = (
      ok(
        await call(phone.one, 'post', '/mobile/v1/clock/in', {
          workOrderId: job.id,
        }),
      ).body.data as { timeEntryId: string }
    ).timeEntryId;
    ok(await call(phone.one, 'post', '/mobile/v1/clock/out', {}));
    expect(await entriesOf(job.code)).toEqual([
      {
        id: first,
        employeeId: tech.one.id,
        workOrderId: job.id,
        salesTicketId: null,
      },
    ]);

    // The ticket is filed: the job's time is on it.
    const ticketOne = await ticket(phone.one, job.one);
    expect((await entriesOf(job.code)).map((row) => row.salesTicketId)).toEqual(
      [ticketOne],
    );

    // Time made after the ticket, here through the offline replay: on the job and on its only ticket.
    const replay = ok(
      await call(phone.two, 'post', '/mobile/v1/clock/sync', {
        events: [
          {
            clientRequestId: randomUUID(),
            type: 'CLOCK_IN',
            payload: {
              workOrderId: job.id,
              capturedAt: new Date(Date.now() - 60_000).toISOString(),
            },
          },
          { clientRequestId: randomUUID(), type: 'CLOCK_OUT', payload: {} },
        ],
      }),
    );
    expect(JSON.stringify(replay.body.data)).not.toMatch(/"ok":false/);
    const two = await entriesOf(job.code);
    expect(
      two.map((row) => [row.employeeId, row.workOrderId, row.salesTicketId]),
    ).toEqual([
      [tech.one.id, job.id, ticketOne],
      [tech.two.id, job.id, ticketOne],
    ]);

    // The office opens the job and the ticket from the entry, and the ticket lists the same time as the job.
    const shown = ok(await office('get', `/hr/time-entries/${first}`)).body
      .data as {
      workOrderId: string;
      job: { id: string };
      ticket: { id: string };
      jobTickets: number | null;
    };
    expect(shown).toMatchObject({
      workOrderId: job.id,
      job: { id: job.id },
      ticket: { id: ticketOne },
      jobTickets: null,
    });
    const listed = ok(
      await office(
        'get',
        `/hr/time-entries?wo=${job.code}&dateFrom=${today}&dateTo=${today}&pageSize=50`,
      ),
    ).body.data as {
      items: Array<{ id: string; workOrderId: string; salesTicketId: string }>;
    };
    expect(listed.items.filter((row) => row.id === first)).toMatchObject([
      { workOrderId: job.id, salesTicketId: ticketOne },
    ]);
    const ids = (rows: Array<{ id: string }>) =>
      rows.map((row) => row.id).sort();
    const onJob = (
      ok(await office('get', `/crm/work-orders/${job.id}/packet`)).body
        .data as { timeEntries: Array<{ id: string; hours: number }> }
    ).timeEntries;
    const onTicket = (
      ok(await office('get', `/operations/sales-tickets/${ticketOne}`)).body
        .data as { detail: { techTime: Array<{ id: string; hours: number }> } }
    ).detail.techTime;
    expect(ids(onTicket)).toEqual(ids(onJob));
    expect(ids(onJob)).toEqual(ids(two));

    // O-11: the office changes the hours; job, ticket and time entry read the one stored figure.
    ok(
      await office('patch', `/hr/time-entries/${first}`, {
        hours: 3.25,
        correctionReason: 'QA CORRECTION',
      }),
    );
    const hoursOf = (rows: Array<{ id: string; hours: number }>) =>
      rows.find((row) => row.id === first)?.hours;
    const after = {
      entry: (
        ok(await office('get', `/hr/time-entries/${first}`)).body.data as {
          hours: number;
        }
      ).hours,
      job: hoursOf(
        (
          ok(await office('get', `/crm/work-orders/${job.id}/packet`)).body
            .data as { timeEntries: Array<{ id: string; hours: number }> }
        ).timeEntries,
      ),
      ticket: hoursOf(
        (
          ok(await office('get', `/operations/sales-tickets/${ticketOne}`)).body
            .data as {
            detail: { techTime: Array<{ id: string; hours: number }> };
          }
        ).detail.techTime,
      ),
    };
    expect(after).toEqual({ entry: 3.25, job: 3.25, ticket: 3.25 });

    // Pay and time are for managers: an operator opens neither the list nor the entry.
    expect([
      (await call(operator, 'get', `/hr/time-entries/${first}`)).status,
      (await call(operator, 'get', '/hr/time-entries')).status,
    ]).toEqual([403, 403]);

    // The second technician files a ticket too: each one's time is on their own, also time made later.
    const ticketTwo = await ticket(phone.two, job.two);
    expect(
      (await entriesOf(job.code)).map((row) => [
        row.workOrderId,
        row.salesTicketId,
      ]),
    ).toEqual([
      [job.id, ticketOne],
      [job.id, ticketTwo],
    ]);
    ok(
      await call(phone.one, 'post', '/mobile/v1/clock/in', {
        workOrderId: job.id,
      }),
    );
    ok(await call(phone.one, 'post', '/mobile/v1/clock/out', {}));
    expect(
      (await entriesOf(job.code)).map((row) => [
        row.workOrderId,
        row.salesTicketId,
      ]),
    ).toEqual([
      [job.id, ticketOne],
      [job.id, ticketTwo],
      [job.id, ticketOne],
    ]);
  });

  it('keeps imported time read-only with its link beside it (G-14)', async () => {
    const job = await prisma.workOrder.create({
      data: {
        code: `${tag}-G14`,
        customerId,
        recordKind: 'work_order',
        status: 'COMPLETE',
      },
    });
    const entry = await prisma.timeEntry.create({
      data: {
        employeeId: tech.one.id,
        workDate: new Date('2026-03-02'),
        cycleLabel: 'QA',
        workOrderCode: job.code,
        workOrderId: job.id,
        source: 'IMPORTED',
        importKey: `${tag}-G14`,
        hours: 4,
        status: 'PENDING',
      },
    });
    try {
      const before = await prisma.timeEntry.findUniqueOrThrow({
        where: { id: entry.id },
      });
      const tries: Array<['patch' | 'post', string, object]> = [
        ['patch', '', { hours: 5 }],
        ['post', '/approve', {}],
        ['post', '/reject', { reason: 'QA' }],
        ['post', '/admin-note', { adminNote: 'QA' }],
        ['post', '/request-correction', { reason: 'QA' }],
      ];
      for (const [method, path, body] of tries) {
        const answer = await office(
          method,
          `/hr/time-entries/${entry.id}${path}`,
          body,
        );
        expect({
          path,
          status: answer.status,
          code: answer.body.error?.code,
        }).toEqual({ path, status: 409, code: 'CLIENT_RECORD' });
      }
      expect(
        (
          await office('patch', '/hr/time-entries/bulk-approve', {
            ids: [entry.id],
          })
        ).status,
      ).toBe(409);
      expect(
        await prisma.timeEntry.findUniqueOrThrow({ where: { id: entry.id } }),
      ).toEqual(before);
      // It still opens its job.
      expect(
        ok(await office('get', `/hr/time-entries/${entry.id}`)).body.data,
      ).toMatchObject({
        clientRecord: true,
        job: { id: job.id, code: job.code },
        ticket: null,
        jobTickets: 0,
      });
    } finally {
      await prisma.timeEntry.delete({ where: { id: entry.id } });
    }
  });

  it('data step: links by the exact code only, changes nothing else on a row, and writes nothing the second time', async () => {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const job = (code: string) =>
            tx.workOrder.create({
              data: {
                code,
                customerId,
                recordKind: 'work_order',
                status: 'COMPLETE',
              },
            });
          const [plain, oneTicket, twoTickets, noTicket] = [
            await job(`${tag}-A`),
            await job(`${tag}-B`),
            await job(`${tag}-C`),
            await job(`${tag}-D`),
          ];
          const made = (
            workOrderId: string,
            n: number,
            extra: Prisma.SalesTicketUncheckedCreateInput | object = {},
          ) =>
            tx.salesTicket.create({
              data: {
                code: `${tag}-T${n}`,
                workOrderId,
                customerId,
                serviceItem: 'QA',
                submittedRate: 1,
                submittedHours: 1,
                submittedValue: 1,
                ...extra,
              },
            });
          const only = await made(oneTicket.id, 1);
          // A cancelled and an archived ticket are no ticket.
          await made(oneTicket.id, 2, { status: 'CANCELLED' });
          await made(oneTicket.id, 3, { archivedAt: new Date() });
          await made(twoTickets.id, 4);
          await made(twoTickets.id, 5);
          // Two technicians, a ticket each.
          const crew = await job(`${tag}-E`);
          await made(crew.id, 7, { employeeId: tech.one.id });
          const ofTwo = await made(crew.id, 8, { employeeId: tech.two.id });
          const clientTicket = await made(plain.id, 6);

          let n = 0;
          const entry = (
            workOrderCode: string | null,
            extra: Partial<Prisma.TimeEntryUncheckedCreateInput> = {},
            client = true,
          ) => {
            n += 1;
            return tx.timeEntry.create({
              data: {
                employeeId: tech.one.id,
                workDate: new Date('2026-03-02'),
                cycleLabel: 'QA',
                workOrderCode,
                workOrderShort: workOrderCode?.slice(-4),
                hours: n,
                customerName: tag,
                ...(client
                  ? { source: 'IMPORTED' as const, importKey: `${tag}-${n}` }
                  : { source: 'MOBILE' as const }),
                ...extra,
              },
            });
          };
          const rows = {
            exact: await entry(plain.code),
            // The client's own ticket on a client row stays, whatever the job's tickets are.
            clientTicket: await entry(twoTickets.code, {
              salesTicketId: clientTicket.id,
            }),
            clientNoTicket: await entry(oneTicket.code),
            trailingSpace: await entry(`${plain.code} `),
            otherCase: await entry(plain.code.toLowerCase()),
            typedWithYear: await entry(`2026 ${plain.code}-WO`),
            unknown: await entry(`${tag}-NOBODY`),
            words: await entry('OFFICE'),
            empty: await entry(''),
            none: await entry(null),
            // Same customer and day as the linked rows, no code: never linked.
            sameCustomerAndDay: await entry(null, { customerName: tag }),
            appOneTicket: await entry(oneTicket.code, {}, false),
            appTwoTickets: await entry(twoTickets.code, {}, false),
            appNoTicket: await entry(noTicket.code, {}, false),
            appOwnTicket: await entry(
              crew.code,
              { employeeId: tech.two.id },
              false,
            ),
          };
          const ids = Object.values(rows).map((row) => row.id);
          const state = async () => {
            const found = await tx.timeEntry.findMany({
              where: { id: { in: ids } },
            });
            const by = new Map(found.map((row) => [row.id, row]));
            const inOrder = ids.map((id) => by.get(id)!);
            return {
              links: Object.fromEntries(
                Object.keys(rows).map((name, index) => [
                  name,
                  [inOrder[index].workOrderId, inOrder[index].salesTicketId],
                ]),
              ),
              // Every other column, updatedAt included.
              rest: inOrder.map((row) =>
                Object.fromEntries(
                  Object.entries(row).filter(
                    ([column]) =>
                      !['workOrderId', 'salesTicketId'].includes(column),
                  ),
                ),
              ),
              clientTickets: inOrder
                .filter((row) => row.importKey)
                .map((row) => row.salesTicketId),
              // The client columns of every imported entry in this database (history-fingerprint).
              history: await hashTable(tx, 'TimeEntry'),
            };
          };

          const before = await state();
          const first = await step.run(tx);
          const once = await state();
          expect(once.links).toEqual({
            exact: [plain.id, null],
            clientTicket: [twoTickets.id, clientTicket.id],
            clientNoTicket: [oneTicket.id, null],
            trailingSpace: [null, null],
            otherCase: [null, null],
            typedWithYear: [null, null],
            unknown: [null, null],
            words: [null, null],
            empty: [null, null],
            none: [null, null],
            sameCustomerAndDay: [null, null],
            appOneTicket: [oneTicket.id, only.id],
            appTwoTickets: [twoTickets.id, null],
            appNoTicket: [noTicket.id, null],
            appOwnTicket: [crew.id, ofTwo.id],
          });
          expect({
            rest: once.rest,
            clientTickets: once.clientTickets,
            history: once.history,
          }).toEqual({
            rest: before.rest,
            clientTickets: before.clientTickets,
            history: before.history,
          });
          expect(first.linkedNow).toBeGreaterThanOrEqual(6);
          expect(first.ticketsTiedNow).toBeGreaterThanOrEqual(1);
          expect(first.codeNamesNoJob).toBeGreaterThanOrEqual(5);
          expect(first.noCode).toBeGreaterThanOrEqual(3);
          expect(first.entries).toBe(
            first.linked + first.codeNamesNoJob + first.noCode,
          );

          const second = await step.run(tx);
          expect(await state()).toEqual(once);
          expect([second.linkedNow, second.ticketsTiedNow]).toEqual([0, 0]);
          expect({
            ...second,
            linkedNow: first.linkedNow,
            ticketsTiedNow: first.ticketsTiedNow,
          }).toEqual(first);
          throw new Rollback();
        },
        { timeout: 200_000 },
      ),
    ).rejects.toThrow(Rollback);
    // Rolled back: nothing of it is left.
    expect(
      await prisma.timeEntry.count({
        where: { importKey: { startsWith: tag } },
      }),
    ).toBe(0);
  });
});
