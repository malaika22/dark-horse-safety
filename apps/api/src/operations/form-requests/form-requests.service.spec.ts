import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  ageLabel,
  fmtDay,
  FormRequestsService,
  historyForDisplay,
  isWorkStopped,
} from './form-requests.service';

describe('form request helpers', () => {
  it('orders history oldest first and leaves the old literal "NOW" rows untimed at the end', () => {
    const out = historyForDisplay([
      { when: 'NOW', text: 'old dashboard row' },
      {
        when: '2026-12-02T15:00:00.000Z',
        text: 'later',
        url: '/uploads/x.jpg',
      },
      { when: '2026-12-01T15:00:00.000Z', text: 'first' },
    ]);
    expect(out.map((h) => h.text)).toEqual([
      'first',
      'later',
      'old dashboard row',
    ]);
    expect(out[1].url).toBe('/uploads/x.jpg');
    expect(out[2].when).toBeNull();
  });

  it('only reports work stopped when the tech picked it', () => {
    expect(
      isWorkStopped([
        { when: 'x', text: 'Requested by A B — WORK STOPPED: gas' },
      ]),
    ).toBe(true);
    expect(
      isWorkStopped([{ when: 'x', text: 'Requested by A B: need a permit' }]),
    ).toBe(false);
  });

  it('stops the age at the resolved time and keeps date-only days', () => {
    const from = new Date('2026-12-01T00:00:00Z');
    expect(ageLabel(from, new Date('2026-12-03T01:00:00Z'))).toBe('2 DAYS');
    expect(fmtDay(new Date('2026-03-24T00:00:00.000Z'))).toBe('MAR 24 2026');
  });
});

describe('FormRequestsService actions', () => {
  const afr = {
    id: 'a1',
    code: 'AFR-M-1',
    status: 'FORM_ADDED',
    workOrderId: 'w1',
    workOrder: { code: 'WO-1' },
    formRequested: 'Hot Work Permit',
    technicianName: 'T. TECH',
    history: [],
  };
  const fcr = {
    id: 'c1',
    code: 'FCR-1',
    status: 'RESUBMITTED',
    formLabel: 'JSA',
    version: 'V1',
    submittedBy: 'T. TECH',
    createdAt: new Date(0),
    resubmission: null,
    workOrder: { code: 'WO-1' },
  };

  function make(updateCount: number) {
    const updates: unknown[] = [];
    const prisma = {
      additionalFormRequest: {
        findFirst: jest.fn().mockResolvedValue(afr),
        updateMany: jest.fn((args: unknown) => {
          updates.push(args);
          return Promise.resolve({ count: updateCount });
        }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      formCorrectionRequest: {
        findFirst: jest.fn().mockResolvedValue(fcr),
        updateMany: jest.fn((args: unknown) => {
          updates.push(args);
          return Promise.resolve({ count: updateCount });
        }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      employee: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: (work: (tx: unknown) => unknown) => work(prisma),
    };
    return { service: new FormRequestsService(prisma as never), updates };
  }

  it('refuses to approve a request that was already decided', async () => {
    const { service, updates } = make(0);
    await expect(
      service.approveAdditional('a1', 'M. GR', 'u1'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(updates[0]).toMatchObject({
      where: { id: 'a1', status: { in: ['PENDING', 'NEEDS_INFO'] } },
      data: { status: 'FORM_ADDED', reviewer: 'M. GR' },
    });
  });

  it('needs a reason to reject a correction, and saves it with the reviewer', async () => {
    const { service, updates } = make(1);
    await expect(
      service.denyCorrection('c1', 'M. GR', 'u1', {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(updates).toHaveLength(0);
    await service
      .denyCorrection('c1', 'M. GR', 'u1', { reason: 'Still unsigned' })
      .catch(() => undefined);
    expect(updates[0]).toMatchObject({
      where: { id: 'c1', status: { in: ['RESUBMITTED'] } },
      data: {
        status: 'REJECTED',
        reviewedBy: 'M. GR',
        rejectReason: 'Still unsigned',
      },
    });
    expect(JSON.stringify(updates[0])).not.toContain('formTitle');
  });
});
