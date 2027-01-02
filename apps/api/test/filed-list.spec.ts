import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { ADMIN_ONLY } from '../src/safety/records/safety-input';
import { createDatabaseTestApp, describeWithDatabase } from './test-app';
import { signInAs, type QaName } from './test-users';

type Choice = { value: string; label: string; n: number };
type Filed = {
  items: Array<{
    number: string;
    title: string;
    name: string;
    day: string | null;
    result: string | null;
    client: boolean;
    workOrder: { id: string | null; code: string } | null;
    customer: string | null;
    href: string;
  }>;
  total: number;
  choices: { kinds: Choice[]; names: Choice[]; results: Choice[] };
};
type Client = {
  filed: number;
  items: Array<{
    name: string;
    count: number;
    kind: string | null;
    filed: number | null;
  }>;
};

/** Safety → Form templates: the filed forms and the client's old forms, read from four places as one list. Every name is invented. */
describeWithDatabase('filed forms', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens: Partial<Record<QaName, string>> = {};
  const tag = `QA-FL-${randomUUID().slice(0, 8)}`.toUpperCase();
  const formName = `${tag}_RIG_CHECK`;
  let formId = '';

  const read = async <T>(path: string, name: QaName) => {
    const { status, body } = (await request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${tokens[name]}`)) as {
      status: number;
      body: unknown;
    };
    if (status !== 200) throw new Error(`${status} ${JSON.stringify(body)}`);
    return (body as { data: T }).data;
  };
  const get = <T>(path: string, name: QaName = 'OPERATOR') =>
    read<T>(`/safety/forms${path}`, name);
  const list = (query = '') => get<Filed>(`/filed?q=${tag}${query}`);

  beforeAll(async () => {
    app = await createDatabaseTestApp();
    prisma = app.get(PrismaService);
    for (const name of [
      'ADMIN',
      'SUPERVISOR',
      'OPERATOR',
      'TECHNICIAN',
    ] as const)
      tokens[name] = await signInAs(app, name);
    const customer_name = `${tag} OIL`;
    const records: Array<[string, { [key: string]: unknown }]> = [
      [
        'equipment_inspection',
        {
          inspection_category: 'rig_inspection',
          source_form: formName,
          inspection_id: `${tag}-RIG`,
          date: '2025-03-02',
          customer: customer_name,
          approved_by: 'QA',
        },
      ],
      [
        'air_report',
        {
          monitoring_type: 'air_quality_testing',
          source_form: 'AIR',
          report_id: `${tag}-AIR`,
          date: '2025-03-01',
          company: customer_name,
        },
      ],
      [
        'bbs',
        {
          observation_id: `${tag}-BBS`,
          date: '',
          customer_name,
          classification: 'AT-RISK',
          observer: 'QA PAT EXAMPLE',
          employee_name: 'QA PAT EXAMPLE',
          at_risk_items: ['PROPER PPE'],
          safe_item_count: 20,
          comments: 'QA COMMENT',
        },
      ],
      [
        'incident',
        {
          source_form: 'ACCIDENT INVESTIGATION',
          incident_id: `${tag}-INC`,
          incident_date: '2025-02-01',
          reported_date: '2025-02-03',
          incident_type: 'EMPLOYEE INJURY / ILLNESS',
          employee_name: 'QA PAT EXAMPLE',
          description: 'QA PAT EXAMPLE FELL',
          body_parts_injured: 'HAND',
          employee_hospitalized: false,
          root_cause: 'QA ICE',
          corrective_actions: 'QA SALT',
          customer_name,
        },
      ],
      // Not an investigation: it is on Incidents only.
      [
        'incident',
        {
          source_form: 'INCIDENT REPORT',
          incident_id: `${tag}-INC2`,
          incident_date: '2025-02-01',
          customer_name,
        },
      ],
      // One report on two assets counts for each; other kinds of history on the asset do not.
      ...['A', 'B'].map((asset): [string, { [key: string]: unknown }] => [
        'fleet_asset',
        {
          asset_number: `${tag}-${asset}`,
          calibration_history: [
            {
              source_form: 'CALIBATION REPORT',
              submission_number: `${tag}-CAL`,
              date: '2025-01-05',
              customer_name,
              result: asset === 'A' ? 'FAIL' : 'PASS',
            },
            { source_form: 'OTHER', submission_number: `${tag}-NO` },
          ],
          rental_usage: null,
        },
      ]),
      [
        'work_order',
        {
          wo_number: tag,
          submission_number: `${tag} 1`,
          job_date: '2025-04-01',
          customer_name,
          sales_ticket_numbers: [`${tag}-ST1`, `${tag}-ST2`],
        },
      ],
      [
        'work_order',
        {
          wo_number: '',
          submission_number: `${tag} 2`,
          customer_name,
          sales_ticket_numbers: 'none',
        },
      ],
    ];
    await prisma.handoffRecord.createMany({
      data: records.map(([dataset, payload], index) => ({
        dataset,
        // The client's stop cards and incidents are kept under their number.
        recordKey: String(
          payload.observation_id ?? payload.incident_id ?? `${tag}-${index}`,
        ),
        payload: payload as Prisma.InputJsonObject,
      })),
    });
    await prisma.archivedCanvas.createMany({
      data: [formName, `${tag} ROSTER`].map((name, index) => ({
        name,
        category: 'TRAINING',
        version: 'QA',
        subs: index + 5,
        lastLabel: '2025-01-01',
        reason: 'QA',
        window: 'CURRENT',
      })),
    });
    formId = (
      await prisma.safetyForm.create({
        data: {
          code: `SF-${tag}`,
          title: `${tag} daily check`,
          definition: [],
        },
      })
    ).id;
    const sent = {
      formId,
      values: {},
      customerName: customer_name,
      status: 'SUBMITTED' as const,
    };
    // 11:30 PM of 9 May in Texas.
    await prisma.safetyFormSubmission.create({
      data: {
        ...sent,
        code: `${tag}-S1`,
        submittedAt: new Date('2025-05-10T04:30:00.000Z'),
      },
    });
    await prisma.safetyFormSubmission.create({
      data: {
        ...sent,
        code: `${tag}-S2`,
        submittedAt: new Date('2025-05-11T15:00:00.000Z'),
        reviews: {
          create: [
            {
              round: 1,
              decision: 'RETURNED',
              values: {},
              decidedByName: 'QA',
              endedAt: new Date(),
            },
            { round: 2, decision: 'APPROVED', values: {}, decidedByName: 'QA' },
          ],
        },
      },
    });
  });

  // Only what this file made.
  afterAll(async () => {
    if (prisma) {
      await prisma.handoffRecord.deleteMany({
        where: { recordKey: { startsWith: tag } },
      });
      await prisma.archivedCanvas.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.safetyRecord.deleteMany({
        where: { recordKey: { startsWith: tag } },
      });
      if (formId) await prisma.safetyForm.delete({ where: { id: formId } });
    }
    await app?.close();
  });

  it('lists every filed form once per record, newest first, whatever it was filed on', async () => {
    const { items, total, choices } = await list();
    expect(items.map(({ number }) => number.slice(tag.length + 1))).toEqual([
      'S2',
      'S1',
      'ST2',
      'ST1',
      'RIG',
      'AIR',
      'INC',
      'CAL',
      'CAL',
      'BBS',
    ]);
    expect(total).toBe(10);
    expect(
      Object.fromEntries(choices.kinds.map(({ value, n }) => [value, n])),
    ).toEqual({
      [`SF-${tag}`]: 2,
      'sales-ticket': 2,
      'rig-inspection': 1,
      'gas-sampling': 1,
      'incident-investigation': 1,
      'calibration-report': 2,
      'bbs-stop-card': 1,
    });
    // The yard's day, and what the office decided last. An app form is not client history.
    expect(items[1]).toMatchObject({
      day: '2025-05-09',
      result: 'WAITING FOR REVIEW',
      client: false,
      title: `${tag} daily check`,
    });
    expect(items[0]).toMatchObject({ result: 'APPROVED', client: false });
    expect(items[9]).toMatchObject({
      day: null,
      result: 'AT-RISK',
      client: true,
      href: `/forms/bbs~${tag}-BBS`,
    });
    expect(items[6].href).toBe(`/forms/incident~${tag}-INC`);
  });

  type Form = {
    name: string;
    status: string | null;
    filedAt: string | null;
    filedBy: { name: string } | null;
    pageHref: string;
    links: { customer: { name: string } };
    problems: Array<{ text: string }>;
    sections: Array<{ items: Array<{ question: string; text: string }> }>;
  };
  const open = (id: string, name: QaName = 'OPERATOR') =>
    read<Form>(`/forms/${encodeURIComponent(id)}`, name);
  const answer = ({ sections }: Form, question: string) =>
    sections
      .flatMap(({ items }) => items)
      .find((item) => item.question.includes(question))?.text;

  it("opens the client's stop card as a form, with its points at risk", async () => {
    const card = await open(`bbs~${tag}-BBS`);
    expect(card).toMatchObject({
      status: 'AT RISK',
      filedBy: { name: 'QA PAT EXAMPLE' },
      pageHref: `/safety/bbs/${tag}-BBS`,
      links: { customer: { name: `${tag} OIL` } },
      problems: [{ text: '1 point marked At risk' }],
    });
    expect(answer(card, 'COMMENTS')).toBe('QA COMMENT');
    await expect(open(`bbs~${tag}-NONE`)).rejects.toThrow(/^404/);
  });

  it('opens an incident with what this role may read on its own page', async () => {
    const id = `incident~${tag}-INC`;
    const read = async (name: QaName) => {
      const form = await open(id, name);
      return ['DESCRIPTION', 'BODY PARTS', 'ROOT CAUSE', 'ACTIONS'].map(
        (question) => answer(form, question),
      );
    };
    expect(await read('ADMIN')).toEqual([
      'QA PAT EXAMPLE FELL',
      'HAND',
      'QA ICE',
      'QA SALT',
    ]);
    for (const name of ['SUPERVISOR', 'OPERATOR'] as const)
      expect(await read(name)).toEqual([
        ADMIN_ONLY,
        ADMIN_ONLY,
        'QA ICE',
        ADMIN_ONLY,
      ]);
    await expect(open(id, 'TECHNICIAN')).rejects.toThrow(/^403/);
    expect(await open(id)).toMatchObject({
      name: 'ACCIDENT INVESTIGATION',
      filedAt: '2025-02-03T00:00:00.000Z',
      filedBy: { name: 'QA PAT EXAMPLE' },
      pageHref: `/safety/incidents/${tag}-INC`,
    });
    // Once its OSHA case is a privacy case, the name is for nobody.
    const osha = { kind: 'osha-case', recordKey: `${tag}-OSHA` };
    const payload = { id: osha.recordKey, incidentId: `${tag}-INC` };
    await prisma.safetyRecord.create({
      data: { ...osha, payload: { ...payload, privacy: false } },
    });
    expect(JSON.stringify(await open(id, 'ADMIN'))).toMatch(/PAT EXAMPLE/);
    await prisma.safetyRecord.update({
      where: { kind_recordKey: osha },
      data: { payload: { ...payload, privacy: true } },
    });
    for (const name of ['ADMIN', 'OPERATOR'] as const) {
      const form = await open(id, name);
      expect(form.filedBy?.name).toBe('PRIVACY CASE');
      expect(JSON.stringify(form)).not.toMatch(/PAT EXAMPLE/);
    }
  });

  it('filters by kind, form name, result and dates, and pages', async () => {
    const rig = await list('&kind=rig-inspection');
    expect(rig.choices.names).toEqual([
      { value: formName, label: formName, n: 1 },
    ]);
    expect((await list(`&kind=rig-inspection&form=${formName}`)).total).toBe(1);
    expect((await list('&kind=rig-inspection&form=OTHER')).total).toBe(0);
    expect(
      (await list('&result=FAIL')).items.map(({ title }) => title),
    ).toEqual(['Calibration Report']);
    // A form without a date is in no range.
    expect(
      (await list('&from=2025-01-01&to=2025-03-01')).items.map(({ number }) =>
        number.slice(tag.length + 1),
      ),
    ).toEqual(['AIR', 'INC', 'CAL', 'CAL']);
    const second = await list('&page=2&pageSize=4');
    expect([second.total, second.items.length, second.items[0].number]).toEqual(
      [10, 4, `${tag}-RIG`],
    );
    expect((await list('&dir=asc')).items[0].number).toBe(`${tag}-CAL`);
  });

  it('exports what is filtered, not only the page', async () => {
    const { count, csv } = await get<{ count: number; csv: string }>(
      `/filed/export?q=${tag}&page=2&pageSize=1`,
    );
    expect([count, csv.trim().split('\n').length]).toEqual([10, 11]);
  });

  it("lists the client's old forms, with the filed ones they lead to", async () => {
    const { items, filed } = await get<Client>('/client');
    expect(items.find(({ name }) => name === formName)).toMatchObject({
      count: 5,
      kind: 'rig-inspection',
      filed: 1,
    });
    expect(items.find(({ name }) => name === `${tag} ROSTER`)).toMatchObject({
      count: 6,
      kind: null,
      filed: null,
    });
    // Not among the archived names, but filed.
    expect(
      items.find(({ name }) => name === 'SALES TICKET')?.filed,
    ).toBeGreaterThanOrEqual(2);
    expect(filed).toBe((await get<Filed>('/filed')).total);
  });

  it('is open to every office role, and to no technician', async () => {
    for (const path of ['/filed', '/filed/export', '/client']) {
      for (const name of ['ADMIN', 'SUPERVISOR', 'OPERATOR'] as const)
        await get(path, name);
      await expect(get(path, 'TECHNICIAN')).rejects.toThrow(/^403/);
    }
  });
});
