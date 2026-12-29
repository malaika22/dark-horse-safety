import { ConflictException } from '@nestjs/common';
import { MobileFormsService } from '../../mobile/mobile-forms.service';
import { compareAnswers, correctionHistory } from './correction-history';
import { FormRequestsService } from './form-requests.service';

type Row = Record<string, unknown>;

const employee = {
  id: 'e1',
  firstName: 'Test',
  lastName: 'Tech',
  displayName: 'T. TECH',
};
const submission = {
  id: 's1',
  submittedById: 'e1',
  submittedAt: new Date('2026-12-01T15:00:00Z'),
  values: { hazard: 'None', gloves: true, crew: ['A', 'B'] },
  meta: {
    definition: {
      schemaVersion: 1,
      sections: [
        {
          fields: [
            { key: 'hazard', label: 'Main hazard' },
            { key: 'gloves', label: 'Gloves worn' },
          ],
        },
      ],
    },
  },
  form: { definition: [] },
};

/** One correction row, written by the mobile service and read by the office service. */
function setup(over: Row = {}) {
  let tick = 0;
  let row: Row = {
    id: 'c1',
    code: 'FCR-1',
    status: 'OPEN',
    formLabel: 'JSA',
    formTitle: 'JSA 1',
    version: 'V1',
    submittedBy: 'T. TECH',
    submissionId: 's1',
    requestedBy: 'O. OFFICE',
    issueFlagged: 'Hazard missing',
    correctionInstruction: 'Name the hazard',
    resubmission: null,
    createdAt: new Date('2026-12-01T16:00:00Z'),
    updatedAt: 0,
    ...over,
  };
  const prisma = {
    formCorrectionRequest: {
      findFirst: jest.fn(() => Promise.resolve(row)),
      findMany: jest.fn(() => Promise.resolve([row])),
      updateMany: jest.fn(({ where, data }: { where: Row; data: Row }) => {
        const allowed = (where.status as { in: string[] } | undefined)?.in;
        const hit =
          where.updatedAt === row.updatedAt &&
          (!allowed || allowed.includes(row.status as string));
        if (hit) row = { ...row, ...data, updatedAt: ++tick };
        return Promise.resolve({ count: hit ? 1 : 0 });
      }),
    },
    safetyFormSubmission: {
      findUnique: jest.fn().mockResolvedValue(submission),
      findMany: jest.fn().mockResolvedValue([submission]),
    },
    mobileNotification: { updateMany: jest.fn() },
    // Nobody with a login: the notices are tried in test/notices.spec.ts.
    employee: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: (work: (tx: unknown) => unknown) => work(prisma),
  };
  const ctx = {
    actor: () => Promise.resolve({ employee }),
    idempotent: (_u: string, _k: unknown, fn: () => unknown) => fn(),
    mustFind: (p: unknown) => p,
    fileUrl: () => Promise.resolve('/uploads/mobile/forms/x.png'),
  };
  return {
    prisma,
    row: () => row,
    mobile: new MobileFormsService(ctx as never, prisma as never, {} as never, {} as never, {} as never),
    office: new FormRequestsService(prisma as never),
  };
}

describe('form correction round trip', () => {
  it('keeps both resubmissions and every decision, and shows original next to corrected', async () => {
    const { mobile, office, row } = setup();
    await mobile.resubmit('u1', 'c1', { values: { hazard: 'Gas', gloves: true } });
    await office.moreInfoCorrection('c1', 'O. OFFICE', 'u1', { instructions: 'Say which gas' });
    await mobile.resubmit('u1', 'c1', { values: { hazard: 'H2S', gloves: false }, note: 'Done' });
    await office.approveCorrection('c1', 'M. MANAGER', 'u1');

    const { data } = await office.getCorrection('c1');
    expect(data.history.map((h) => [h.type, h.by, h.version, h.note])).toEqual([
      ['REQUESTED', 'O. OFFICE', null, 'Hazard missing - Name the hazard'],
      ['RESUBMITTED', 'T. TECH', 'V2', null],
      ['NEEDS_INFO', 'O. OFFICE', null, 'Say which gas'],
      ['RESUBMITTED', 'T. TECH', 'V3', 'Done'],
      ['APPROVED', 'M. MANAGER', null, null],
    ]);
    expect(data.history.every((h) => !Number.isNaN(Date.parse(h.when)))).toBe(true);
    expect(data.history[1].answers![0]).toMatchObject({ original: 'None', corrected: 'Gas' });
    expect(data.answers).toEqual([
      { key: 'hazard', question: 'Main hazard', original: 'None', corrected: 'H2S', changed: true },
      { key: 'gloves', question: 'Gloves worn', original: 'YES', corrected: 'NO', changed: true },
      // not sent again: unchanged, not cleared
      { key: 'crew', question: 'crew', original: 'A, B', corrected: null, changed: false },
    ]);
    expect(data.resubmission).toMatchObject({ version: 'V3', resubmittedBy: 'T. TECH' });
    expect(row().status).toBe('APPROVED');
  });

  it('shows the original answers before anything is resubmitted', async () => {
    const { data } = await setup().office.getCorrection('c1');
    expect(data.resubmission).toBeNull();
    expect(data.answers[0]).toMatchObject({ original: 'None', corrected: null, changed: false });
  });

  it('does not lose a resubmission that arrives while the office sends it back', async () => {
    const { mobile, office, prisma, row } = setup();
    const stale = row();
    await mobile.resubmit('u1', 'c1', { values: { hazard: 'Gas' } });
    prisma.formCorrectionRequest.findFirst.mockResolvedValueOnce(stale);
    await expect(
      office.moreInfoCorrection('c1', 'O. OFFICE', 'u1', { instructions: 'Again' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(correctionHistory(row() as never)).toHaveLength(2);
  });

  it('stores an inline file instead of keeping its bytes in the history', async () => {
    const { mobile, row } = setup();
    await mobile.resubmit('u1', 'c1', { values: { photo: { contentBase64: 'AAAA' } } });
    expect(JSON.stringify(row().resubmission)).not.toContain('AAAA');
    expect(row().resubmission).toMatchObject({ values: { photo: '/uploads/mobile/forms/x.png' } });
  });

  it('starts from the one resubmission saved before history was kept', () => {
    const events = correctionHistory({
      requestedBy: 'O. OFFICE',
      createdAt: new Date(0),
      issueFlagged: 'x',
      correctionInstruction: 'y',
      resubmission: { version: 'V1', resubmittedBy: 'T. TECH', submitted: '2026-12-02T00:00:00.000Z', values: { a: 1 } },
    });
    expect(events.map((e) => e.type)).toEqual(['REQUESTED', 'RESUBMITTED']);
    expect(events[1]).toMatchObject({ version: 'V1', values: { a: 1 } });
  });

  it('finds corrections by the form employee id, and by name only when the form has none', async () => {
    const { mobile, prisma } = setup();
    prisma.safetyFormSubmission.findMany.mockResolvedValue([submission, { id: 's2', submittedById: 'other' }]);
    await mobile.corrections('u1');
    const calls = prisma.formCorrectionRequest.findMany.mock.calls as unknown as Array<[{ where: Row }]>;
    expect(calls.at(-1)![0].where.AND).toEqual([
      {
        OR: [
          { submissionId: { in: ['s1'] } },
          {
            submittedBy: { equals: 'T. TECH', mode: 'insensitive' },
            OR: [{ submissionId: null }, { submissionId: { notIn: ['s2'] } }],
          },
        ],
      },
    ]);
  });
});

describe('compareAnswers', () => {
  it('tells a cleared answer from one that was not sent, and flags nothing without an original', () => {
    const q = new Map([['a', 'A?']]);
    expect(compareAnswers(q, { a: 'x' }, { a: '' })[0]).toMatchObject({ corrected: null, changed: true });
    expect(compareAnswers(q, { a: 'x' }, {})[0]).toMatchObject({ corrected: null, changed: false });
    expect(compareAnswers(q, null, { a: 'x' })[0]).toMatchObject({ original: null, changed: false });
  });
});
