import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import { mondayOf } from '../src/operations/dispatch/board';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return */

/** The Dispatch page: who has a row, which jobs wait, and numbers that are the cards (P7-S6). Everything here is invented. */
describeWithDatabase('the dispatch board', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let office: string;
  let customerId: string;
  let otherCustomerId: string;
  let who: Record<'busy' | 'free' | 'gone' | 'left', string>;
  const tag = `QA-BOARD-${randomUUID().slice(0, 8)}`.toUpperCase();
  const plus = (ymd: string, days: number) => new Date(Date.parse(`${ymd}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);
  // Far enough away that no other test plans there.
  const monday = mondayOf(plus(yardTodayYmd(), 400));
  const [tuesday, sunday] = [plus(monday, 1), plus(monday, 6)];
  const date = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

  const board = async (query: Record<string, string> = {}) => {
    const { status, body } = await request(app.getHttpServer()).get(`/operations/dispatch/schedule?${new URLSearchParams({ from: monday, ...query }).toString()}`).set('Authorization', `Bearer ${office}`);
    if (status !== 200) throw new Error(`Refused with ${status}: ${String(body.error?.message)}`);
    return body.data;
  };
  const cardsOf = (data: any): any[] => [...data.unassigned, ...data.rows.flatMap((row: any) => row.cells.flatMap((cell: any) => cell.cards))];
  const names = (data: any) => data.rows.map((row: any) => Object.entries(who).find(([, id]) => id === row.employeeId)?.[0]).filter(Boolean).sort();
  const job = (name: string, more: object = {}) =>
    prisma.workOrder.create({ data: { code: `${tag}-${name}`, customerId, status: 'OPEN', serviceDate: date(tuesday), jobType: 'HOT WORK', ...more } as never });
  const put = (workOrderId: string, employeeId: string, status: string, more: object = {}) =>
    prisma.dispatchAssignment.create({ data: { workOrderId, employeeId, scheduledDate: date(tuesday), status, ...more } as never });

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    office = await signInAs(app, 'OPERATOR');
    customerId = (await prisma.customer.create({ data: { code: tag, name: tag } })).id;
    otherCustomerId = (await prisma.customer.create({ data: { code: `${tag}-2`, name: `${tag}-2` } })).id;
    const person = async (name: string, more: object = {}) => (await prisma.employee.create({ data: { code: `${tag}-${name}`, firstName: 'QA', lastName: `${tag}-${name}`, roleTitle: 'QA-Technician', ...more } })).id;
    const away = { status: 'OFFLINE', terminatedAt: new Date() };
    who = { busy: await person('BUSY'), free: await person('FREE'), gone: await person('GONE', away), left: await person('LEFT', away) };

    await put((await job('ACCEPTED')).id, who.busy, 'ACCEPTED', { startTime: '07:00', endTime: '09:00' });
    await put((await job('DECLINED', { customerId: otherCustomerId })).id, who.busy, 'DECLINED');
    await put((await job('LEFT', { highPriority: true })).id, who.left, 'POSTED', { postedAt: new Date() });
    const over = await job('OVER');
    await put(over.id, who.busy, 'REASSIGNED');
    await put(over.id, who.busy, 'TO_DISPATCH', { startTime: '10:00', endTime: '12:00' });
    await job('NOBODY');
    // Starts the week before and ends in this one.
    await job('LONG', { serviceDate: date(plus(monday, -3)), serviceEndDate: date(tuesday) });
    await put((await job('CANCELLED-CARD')).id, who.busy, 'CANCELLED');
    // Not to be planned: held, finished, of the week after.
    await job('HELD', { status: 'ON_HOLD' });
    await job('DONE', { status: 'COMPLETE' });
    await job('LATER', { serviceDate: date(plus(sunday, 1)) });
  });

  afterAll(async () => {
    const mine = { customerId: { in: [customerId, otherCustomerId] } };
    await prisma.dispatchAssignment.deleteMany({ where: { workOrder: mine } });
    await prisma.workOrder.deleteMany({ where: mine });
    await prisma.employee.deleteMany({ where: { id: { in: Object.values(who) } } });
    await prisma.customer.deleteMany({ where: { id: { in: [customerId, otherCustomerId] } } });
    await app.close();
  });

  it('has a row for everybody who works here, and for somebody who left only with a job', async () => {
    const data = await board();
    expect([data.from, data.to, data.opened]).toEqual([monday, sunday, null]);
    expect(names(data)).toEqual(['busy', 'free', 'left']);
    expect(data.rows.find((row: any) => row.employeeId === who.free).cells.map((cell: any) => cell.cards.length)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(names(await board({ from: plus(monday, 7) }))).toEqual(['busy', 'free']);
  });

  it('shows the jobs nobody is on, also one that began before the week', async () => {
    const { unassigned } = await board({ q: tag });
    expect(unassigned.map((card: any) => [card.workOrderCode, card.scheduledDate, card.state, card.assignmentId]).sort()).toEqual([
      [`${tag}-CANCELLED-CARD`, tuesday, 'NO_TECHNICIAN', null],
      [`${tag}-LONG`, monday, 'NO_TECHNICIAN', null],
      [`${tag}-NOBODY`, tuesday, 'NO_TECHNICIAN', null],
    ]);
  });

  it('counts what it shows, with any filter', async () => {
    const data = await board({ q: tag });
    const n = Object.fromEntries(data.choices.state.map((choice: any) => [choice.value, choice.n]));
    expect(n).toEqual({ ACCEPTED: 1, DECLINED: 1, POSTED: 1, TO_DISPATCH: 1, NO_TECHNICIAN: 3, REASSIGNED: 1 });
    // The one that was given to somebody else is there when it is asked for.
    expect([data.all, cardsOf(data).length]).toEqual([7, 7]);
    for (const [filter, choices] of Object.entries<any[]>(data.choices)) {
      for (const choice of choices) expect([filter, choice.value, cardsOf(await board({ q: tag, [filter]: choice.value })).length]).toEqual([filter, choice.value, choice.n]);
    }
    expect(names(await board({ customerId: otherCustomerId }))).toEqual(['busy']);
    expect(names(await board({ tech: who.free }))).toEqual(['free']);
    expect(cardsOf(await board({ only: 'HIGH', q: tag })).map((card) => card.workOrderCode)).toEqual([`${tag}-LEFT`]);
  });

  it('says what stops a job that was planned before it stood in the way', async () => {
    const problems = async () => Object.fromEntries(cardsOf(await board({ q: tag })).filter((card) => card.problems.length).map((card) => [card.workOrderCode, card.problems.length]));
    // Somebody who has left can't go.
    expect(Object.keys(await problems())).toEqual([`${tag}-LEFT`]);
    const off = await prisma.timeOffRequest.create({ data: { employeeId: who.busy, type: 'PTO', status: 'APPROVED', startDate: date(tuesday), endDate: date(tuesday), startLabel: tuesday, endLabel: tuesday, requestedLabel: tuesday, reason: tag } });
    try {
      // A declined job waits for another person, so this one's time off says nothing about it.
      expect(Object.keys(await problems()).sort()).toEqual([`${tag}-ACCEPTED`, `${tag}-LEFT`, `${tag}-OVER`]);
      const data = await board();
      expect(data.rows.find((row: any) => row.employeeId === who.busy).cells.map((cell: any) => cell.off)).toEqual([false, true, false, false, false, false, false]);
      expect(cardsOf(await board({ q: tag, only: 'PROBLEM' }))).toHaveLength(3);
    } finally {
      await prisma.timeOffRequest.delete({ where: { id: off.id } });
    }
  });

  it('opens on a week that has a job, and says which', async () => {
    const data = await board({ from: '' }).catch(() => null);
    // An empty day is no day; without one the page picks.
    expect(data).toBeNull();
    const { status, body } = await request(app.getHttpServer()).get('/operations/dispatch/schedule').set('Authorization', `Bearer ${office}`);
    expect(status).toBe(200);
    expect(['THIS', 'NEXT']).toContain(body.data.opened);
    expect(cardsOf(body.data).length).toBeGreaterThan(0);
  });
});
