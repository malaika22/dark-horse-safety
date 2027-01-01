import {
  checklistResult,
  editedChecklist,
  formPhotos,
  InspectionsService,
  inspectionListWhere,
  inspectionOrder,
} from './inspections.service';
import { clientStatus, type FollowUp } from './inspection-beside';
import { pickSerial } from './serial.util';
import { yardRangeWhere } from './date-range.util';

// A client (handoff) inspection: no checklist, result taken from the client's form.
const handoff = {
  id: 'i1',
  code: 'INS-H-0a1b2c3d4e5f',
  assetCode: 'DHS-2294',
  assetLabel: 'AIR HOSE',
  parentTruck: 'DHS-1015',
  inspectorName: 'J. DOE',
  inspectedAt: new Date('2026-09-24T00:00:00Z'),
  dueAt: null,
  result: 'FAILED',
  status: 'NEEDS_REVIEW',
  type: 'COMPANY ASSET INSPECTION',
  flags: { clientResult: 'OUT OF SERVICE' },
  failedItems: null,
  checklistItems: null,
  findingsSummary: null,
  payrollBlocking: false,
  hasLinkedRepair: false,
  repairCode: null,
  workOrderId: null,
  workOrderCode: null,
  customerName: null,
  locationLabel: null,
  reviewedAt: null,
  reviewedBy: null,
  serial: 'DHS-2294',
  source: 'HANDOFF',
  version: 1,
  originalSnapshot: null,
};

type Sent = {
  result?: string;
  editedBy?: string;
  failedItems?: unknown;
  flags: { clientResult?: string; notes: Array<{ text: string }> };
};
/** The `data` of the first prisma update call. */
const sent = (update: jest.Mock) =>
  (update.mock.calls[0] as [{ data: Sent }])[0].data;

/** The same record made in the app: only those can be edited. */
const appMade = { ...handoff, code: 'INS-0001', source: 'WEB' };

function service(row: Record<string, unknown>) {
  const update = jest
    .fn()
    .mockImplementation(({ data }) => Promise.resolve({ ...row, ...data }));
  const executeRaw = jest.fn().mockResolvedValue(1);
  const prisma = {
    fleetInspection: {
      findFirst: jest.fn().mockResolvedValue(row),
      findMany: jest.fn().mockResolvedValue([]),
      update,
    },
    fleetRepairRequest: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $executeRaw: executeRaw,
  };
  return { svc: new InspectionsService(prisma as never), update, executeRaw };
}

describe('InspectionsService.edit keeps the recorded result', () => {
  it.each(['FAILED', 'PASS_WITH_FINDINGS', 'NOT_DONE'])(
    'a save with no checklist leaves a %s inspection as it was',
    async (result) => {
      const { svc, update } = service({ ...appMade, result });
      // What the edit page sends for a row with no checklist: an empty list and no result pick.
      await svc.edit(
        'i1',
        { reason: 'DATA ENTRY ERROR', details: 'typo', checklistItems: [] },
        'A. ADMIN',
      );
      const data = sent(update);
      expect(data.result).toBe(result);
      expect(data).not.toHaveProperty('failedItems');
      expect(data).not.toHaveProperty('checklistItems');
      expect(data.editedBy).toBe('A. ADMIN');
    },
  );

  it('clears emptied findings on a pass, and not on a failure', async () => {
    const edit = { reason: 'OTHER', details: 'x', findingsSummary: '' };
    const pass = service({ ...appMade, result: 'PASS', findingsSummary: 'OLD' });
    await pass.svc.edit('i1', edit, 'A');
    expect(sent(pass.update)).toMatchObject({ findingsSummary: null });
    const failed = service({ ...appMade, findingsSummary: 'OLD' });
    await expect(failed.svc.edit('i1', edit, 'A')).rejects.toThrow('Describe the findings');
  });

  it('recomputes only when a checklist result changed', async () => {
    const checklistItems = [
      { label: 'HOSE', detail: 'OK', result: 'PASS' },
      { label: 'FITTING', detail: 'OK', result: 'PASS' },
    ];
    const row = { ...appMade, result: 'PASS_WITH_FINDINGS', checklistItems };
    const same = service(row);
    await same.svc.edit(
      'i1',
      {
        reason: 'OTHER',
        details: 'x',
        checklistItems: [{ label: 'HOSE', result: 'PASS' }],
      },
      'A',
    );
    expect(sent(same.update).result).toBe('PASS_WITH_FINDINGS');

    const changed = service(row);
    await changed.svc.edit(
      'i1',
      {
        reason: 'OTHER',
        details: 'x',
        checklistItems: [{ label: 'hose', result: 'FAIL' }],
      },
      'A',
    );
    const data = sent(changed.update);
    expect(data.result).toBe('FAILED');
    expect(data.failedItems).toEqual([
      { label: 'HOSE', detail: 'OK', failed: true },
    ]);
  });

  it('an explicit result pick wins', async () => {
    const { svc, update } = service(appMade);
    await svc.edit(
      'i1',
      { reason: 'RESULT CORRECTION', details: 'x', result: 'PASS' },
      'A',
    );
    expect(sent(update).result).toBe('PASS');
  });
});

describe('the review of an inspection made in the app', () => {
  const edit = { reason: 'OTHER', details: 'x' };
  it.each([
    ['REVIEWED', 'FAILED', undefined, 'NEEDS_REVIEW'],
    ['COMPLETE', 'PASS', 'FAILED', 'NEEDS_REVIEW'],
    ['COMPLETE', 'PASS', undefined, undefined],
    ['REPAIR_RAISED', 'FAILED', undefined, undefined],
  ])('an edit of a %s, %s one (result now %s) sets the status to %s', async (status, result, picked, next) => {
    const { svc, update } = service({ ...appMade, status, result });
    await svc.edit('i1', { ...edit, result: picked }, 'A');
    expect((sent(update) as { status?: string }).status).toBe(next);
  });
});

describe('client inspections are read-only', () => {
  const refused = { response: { code: 'CLIENT_RECORD' }, status: 409 };
  it('refuses an edit and writes nothing', async () => {
    const { svc, update } = service(handoff);
    await expect(
      svc.edit('i1', { reason: 'OTHER', details: 'x', result: 'PASS' }, 'A'),
    ).rejects.toMatchObject(refused);
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses a review', async () => {
    await expect(service(handoff).svc.approve('i1', 1, 'A')).rejects.toMatchObject(refused);
  });

  it('refuses mark reviewed when one of the picked rows is a client record', async () => {
    const updateMany = jest.fn();
    const findMany = jest.fn().mockResolvedValue([appMade, handoff]);
    const svc = new InspectionsService({
      fleetInspection: { findMany, updateMany },
    } as never);
    await expect(
      svc.bulkMarkReviewed({ ids: ['i0', 'i1'] }, 'A'),
    ).rejects.toMatchObject(refused);
    expect(updateMany).not.toHaveBeenCalled();

    findMany.mockResolvedValue([appMade]);
    await svc.bulkMarkReviewed({ ids: ['i0'] }, 'A');
    expect(updateMany).toHaveBeenCalledTimes(1);
  });
});

describe('InspectionsService.addNote', () => {
  it('appends a note and touches nothing else', async () => {
    const { svc, update } = service({
      ...appMade,
      flags: {
        clientResult: 'OUT OF SERVICE',
        notes: [{ text: 'first', by: 'B', at: 'x' }],
      },
    });
    await svc.addNote('i1', 'second', 'A. ADMIN');
    const data = sent(update);
    expect(Object.keys(data)).toEqual(['flags']);
    expect(data.flags.clientResult).toBe('OUT OF SERVICE');
    expect(data.flags.notes.map((n) => n.text)).toEqual(['first', 'second']);
  });

  it("keeps a note on a client's inspection beside it", async () => {
    const { svc, update, executeRaw } = service(handoff);
    await svc.addNote('i1', 'second', 'A. ADMIN');
    expect(update).not.toHaveBeenCalled();
    const [sql, ...values] = executeRaw.mock.calls[0] as [
      string[],
      ...string[],
    ];
    expect(sql.join('')).toContain('"FleetAssetProfile"');
    expect(values).toContain('DHS-2294');
    expect(values).toContain('i1');
  });
});

describe('the status words of a client inspection', () => {
  const words = (result: string, followUp?: FollowUp) =>
    clientStatus({ code: 'INS-H-1', result, status: 'NEEDS_REVIEW' }, followUp)
      ?.label;
  it('never asks for a review nobody can give', () => {
    expect(words('PASS')).toBe('COMPLETE');
    expect(words('NOT_DONE')).toBe('NO RESULT');
    expect(words('FAILED')).toBe('NO NEWER PASS');
    expect(words('FAILED', 'PASSED_SINCE')).toBe('PASSED SINCE');
    expect(words('PASS_WITH_FINDINGS', 'REPAIR_RAISED')).toBe('REPAIR RAISED');
  });
  it('leaves one made in the app to its own status', () => {
    expect(
      clientStatus(
        { code: 'INS-0001', result: 'FAILED', status: 'NEEDS_REVIEW' },
        undefined,
      ),
    ).toBeNull();
  });
});

describe('inspection list', () => {
  it('search narrows the asset filter instead of replacing it', () => {
    const where = inspectionListWhere({
      q: 'hewett',
      asset: 'DHS-2056',
    });
    expect(where).not.toHaveProperty('OR');
    expect(where.AND).toHaveLength(2);
  });

  it('every sort ends with an id tie-break', () => {
    for (const sort of ['inspected', 'asset', 'type', 'result'])
      expect(inspectionOrder(sort, 'desc').at(-1)).toEqual({ id: 'asc' });
  });
});

describe('pickSerial', () => {
  it('drops the asset code, falls back to the register, flags phone-shaped values', () => {
    expect(pickSerial('DHS-2294', 'DHS-2294', '680927')).toEqual({
      serial: '680927',
      serialFlag: null,
    });
    expect(pickSerial('DHS-2294', 'dhs-2294')).toEqual({
      serial: null,
      serialFlag: null,
    });
    const phone = pickSerial('DHS-1022', '(432)-555-0100');
    expect(phone.serial).toBe('(432)-555-0100');
    expect(phone.serialFlag).toBeTruthy();
    expect(pickSerial('DHS-1', '1234567890').serial).toBe('1234567890');
  });
});

describe('yard date range', () => {
  it('a "to" day keeps that whole Texas day and refuses bad input', () => {
    const where = yardRangeWhere(
      'inspectedAt',
      undefined,
      '2026-09-24',
    ) as unknown as {
      OR: Array<{ inspectedAt: { lte: Date } }>;
    };
    // 8 PM CT on the 24th is 01:00Z on the 25th; it is still in range.
    expect(where.OR[0].inspectedAt.lte.getTime()).toBeGreaterThan(
      new Date('2026-09-25T01:00:00Z').getTime(),
    );
    expect(yardRangeWhere('inspectedAt')).toBeNull();
    expect(() => yardRangeWhere('inspectedAt', 'yesterday')).toThrow();
  });
});

describe('formPhotos', () => {
  const v = (id: number) => `https://www.gocanvas.com/values/${id}`;
  const media = (
    id: number,
    columnName: string,
    kind = 'photo/attachment',
  ) => ({
    url: `https://r2.example/media/${id}.jpg`,
    kind,
    formName: 'PRE-JOB ASSET INSPECTION',
    columnName,
  });
  it("captions shared pictures by question and a line's own by its item, without signatures", () => {
    const lines = [
      {
        'ASSET DESCRIPTION': 'SCOTT MASK - MEDIUM',
        'CYLINDER #1 PSI': v(1),
        'PICTURE OF EQUIPMENT': v(10),
        'EMPLOYEE SIGNATURE': v(99),
      },
      {
        'ASSET DESCRIPTION': '100 FT HOSE',
        'CYLINDER #1 PSI': v(1),
        'PICTURE OF EQUIPMENT': v(11),
      },
    ];
    const photos = formPhotos(lines, [
      media(1, 'CYLINDER #1 PSI'),
      media(10, 'PICTURE OF EQUIPMENT'),
      media(11, 'PICTURE OF EQUIPMENT'),
      media(99, 'EMPLOYEE SIGNATURE', 'signature'),
    ]);
    expect(photos.map((p) => p.caption)).toEqual([
      'CYLINDER #1 PSI',
      'PICTURE OF EQUIPMENT · SCOTT MASK - MEDIUM',
      'PICTURE OF EQUIPMENT · 100 FT HOSE',
    ]);
  });
  it('skips pictures the photo index has no file for', () => {
    expect(formPhotos([{ 'PICTURE OF EQUIPMENT': v(5) }], [])).toEqual([]);
  });
});

describe('checklist answers', () => {
  it('never reads a blank or unknown answer as PASS', () => {
    expect(checklistResult('pass')).toBe('PASS');
    expect(checklistResult('NA')).toBe('N/A');
    expect(checklistResult(undefined)).toBeNull();
    expect(checklistResult('')).toBeNull();
    expect(checklistResult('MAYBE')).toBeNull();
  });
  it('keeps the recorded answer when an edit sends an unknown one', () => {
    const before = [{ label: 'TIRES', detail: '', result: 'FAIL' as const }];
    const next = editedChecklist(before, [{ label: 'tires', result: 'X' }]);
    expect(next.items[0].result).toBe('FAIL');
    expect(next.resultChanged).toBe(false);
  });
});
