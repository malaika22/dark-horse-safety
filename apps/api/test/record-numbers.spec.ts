import { randomUUID } from 'crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import {
  nextCode,
  NUMBERED,
  previewCode,
  type NumberedKind,
} from '../src/common/services/next-code';
import { formatEntityCode } from '../src/common/utils/code.util';
import { PrismaService } from '../src/prisma/prisma.service';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs } from './test-users';

/** A new record always gets a free number. Other test files may take numbers at the same time, so none is expected by value. */
describeWithDatabase('record numbers', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let supervisor: string;
  let customerId: string;
  const tag = `QA-NUMBERS-${randomUUID()}`;
  const jobIds: string[] = [];

  const makeJobs = async (count: number) => {
    const answers = await Promise.all(
      Array.from({ length: count }, () =>
        request(app.getHttpServer())
          .post('/crm/work-orders')
          .set('Authorization', `Bearer ${supervisor}`)
          .send({ customerId, status: 'DRAFT' }),
      ),
    );
    const made = answers.map(
      (answer) => (answer.body as { data?: { id: string; code: string } }).data,
    );
    jobIds.push(...made.flatMap((job) => (job ? [job.id] : [])));
    expect(answers.map((answer) => answer.status)).toEqual(
      Array.from({ length: count }, () => 201),
    );
    return made as Array<{ id: string; code: string }>;
  };

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    supervisor = await signInAs(app, 'SUPERVISOR');
    customerId = (
      await prisma.customer.create({ data: { code: tag, name: tag } })
    ).id;
  });

  // The customer takes its jobs with it.
  afterAll(async () => {
    if (prisma && customerId) {
      await prisma.recordEvent.deleteMany({
        where: { recordId: { in: jobIds } },
      });
      await prisma.customer.delete({ where: { id: customerId } });
    }
    await app?.close();
  });

  it('gives 25 jobs saved at the same moment 25 different numbers', async () => {
    const codes = (await makeJobs(25)).map((job) => job.code);
    expect(new Set(codes).size).toBe(25);
    for (const code of codes) expect(code).toMatch(/^WO-\d{6}$/);
  });

  it('still makes jobs after some were removed', async () => {
    const [first, , last] = await makeJobs(3);
    await prisma.workOrder.deleteMany({
      where: { id: { in: [first.id, last.id] } },
    });
    await makeJobs(3);
  });

  it('skips numbers a script already used', async () => {
    const { prefix, pad } = NUMBERED.workOrder;
    const at = Number(
      (await previewCode(prisma, 'workOrder')).slice(prefix.length + 1),
    );
    const taken = Array.from({ length: 40 }, (_, i) =>
      formatEntityCode(prefix, at + i, pad),
    );
    await prisma.workOrder.createMany({
      data: taken.map((code) => ({ code, customerId })),
      skipDuplicates: true,
    });
    const codes = (await makeJobs(5)).map((job) => job.code);
    expect(codes.filter((code) => taken.includes(code))).toEqual([]);
  });

  it.each(Object.keys(NUMBERED) as NumberedKind[])(
    'has free, different numbers for %s',
    async (kind) => {
      const codes = await Promise.all(
        Array.from({ length: 5 }, () => nextCode(prisma, kind)),
      );
      expect(new Set(codes).size).toBe(5);
      for (const code of codes)
        expect(code).toMatch(
          new RegExp(`^${NUMBERED[kind].prefix}-\\d{${NUMBERED[kind].pad},}$`),
        );
    },
  );
});
