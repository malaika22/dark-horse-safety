import { TimeEntriesService } from './time-entries.service';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { workDay } = require('../../../scripts/v8-steps/time-entries.cjs') as { workDay: (row: object) => string | null };

const employee = { id: 'e1', code: 'PAY-1', firstName: 'A', lastName: 'B', displayName: null };
const base = {
  id: 't1', employeeId: 'e1', employee, workDate: new Date('2026-01-07T00:00:00Z'), cycleLabel: '2026-01', workOrderShort: null,
  workOrderCode: '202646006514-WO', category: 'REGULAR', clockIn: '08:00', clockOut: '16:30', source: 'IMPORTED', hours: 8.5,
  workHours: null, travelHours: null, billable: true, gpsFlagged: false, gpsLabel: 'CLEAR', status: 'APPROVED', locked: false,
  correctionRequested: false, systemSuggestedHours: null, correctionApplied: false, correctionReason: null, jobLocation: null,
  jobType: null, salesTicketId: null, customerName: null, missingDocs: false, docsSubmitted: 0, docsRequired: 0, payrollBlockCount: 0,
  gpsStatusLabel: null, clockInLat: null, clockInLng: null, clockInDistanceMi: null, clockOutLat: null, clockOutLng: null,
  clockOutDistanceMi: null, jobLat: null, jobLng: null, jobSiteLabel: 'HANDOFF', payrollHours: null, billableHours: null,
  nonBillableReason: null, nonBillableHours: null, nonBillableContext: null, adminNote: null, requiredDocuments: null,
  editHistory: [{ at: '2026-12-22T14:07:00.000Z', what: 'Clocked in (mobile)' }], notes: null, gpsTrail: null,
  importKey: 'x.csv#1', importFlags: ['WO field holds no WO number'], duplicateOfId: null, archivedAt: null,
  createdAt: new Date(), updatedAt: new Date(),
};

const gives = <T>(value: T) => jest.fn(() => Promise.resolve(value));
function service(row: Omit<typeof base, 'importKey'> & { importKey: string | null } = base) {
  const known = [{ id: 'wo1', code: '46006514' }];
  const prisma = {
    timeEntry: {
      findFirst: gives(row),
      findMany: gives([row]),
      count: jest.fn((args: { where: { AND: object[] } }) => Promise.resolve(args.where.AND.length)),
      update: gives(row),
      updateMany: gives({ count: 0 }),
    },
    timeEntryPause: { findMany: gives([]) },
    payCycle: { findFirst: gives(null) },
    timeEditRequest: { findFirst: gives(null) },
    hrGpsFlag: { findMany: gives([]) },
    employee: { findMany: gives([]) },
    user: { findUnique: gives({ firstName: 'Office', lastName: 'Person', email: 'o@example.test' }) },
    salesTicket: { findUnique: jest.fn(), findMany: gives([]), count: gives(0) },
    workOrder: {
      findMany: jest.fn(({ where }: { where: { code: { in: string[] } } }) => Promise.resolve(known.filter((job) => where.code.in.includes(job.code)))),
      findUnique: gives({ ...known[0], jobType: null, customer: null, location: null }),
    },
    $queryRaw: gives([]),
    $executeRaw: gives(1),
  };
  const $transaction = (work: Promise<unknown>[] | ((tx: typeof prisma) => unknown)) => (Array.isArray(work) ? Promise.all(work) : work(prisma));
  return { svc: new TimeEntriesService({ ...prisma, $transaction } as never), prisma };
}

describe('TimeEntriesService.getOne', () => {
  it('shows no made-up values: GPS N/A without a clock-in position, no suggested hours, the mobile history text', async () => {
    const { data } = await service().svc.getOne('t1');
    expect(data.gpsLabel).toBe('N/A');
    expect(data.systemSuggestedHours).toBeNull();
    expect(data.editHistory).toEqual([{ id: 'h-0-2026-12-22T14:07:00.000Z', at: '2026-12-22T14:07:00.000Z', label: 'Clocked in (mobile)' }]);
    expect(data.dateLabel).toBe('JAN 7, 2026');
    expect(data.importFlags).toEqual(['WO field holds no WO number']);
  });

  it('links a typed "2026…-WO" value to its work order', async () => {
    const { data } = await service().svc.getOne('t1');
    expect(data.workOrderId).toBe('wo1');
  });

  it('keeps a flagged label', async () => {
    const { data } = await service({ ...base, gpsFlagged: true, gpsLabel: 'FLAGGED' }).svc.getOne('t1');
    expect(data.gpsLabel).toBe('FLAGGED');
  });
});

describe('TimeEntriesService on client rows', () => {
  const writes: Array<[string, (svc: TimeEntriesService) => Promise<unknown>]> = [
    ['approve', (svc) => svc.approve('t1', 'u1')],
    ['bulk approve', (svc) => svc.bulkApprove({ ids: ['t1'] }, 'u1')],
    ['reject', (svc) => svc.reject('t1', { reason: 'x' }, 'u1')],
    ['edit', (svc) => svc.updateAdmin('t1', { hours: 1, correctionReason: 'x' }, 'u1')],
    ['note', (svc) => svc.saveAdminNote('t1', { adminNote: 'x' }, 'u1')],
    ['correction', (svc) => svc.requestCorrection('t1', { reason: 'x' }, 'u1')],
    ['add note', (svc) => svc.addNote('t1', { text: 'x' }, 'u1')],
  ];
  it.each(writes)('refuses to %s with a 409 and writes nothing', async (_name, write) => {
    const { svc, prisma } = service();
    await expect(write(svc)).rejects.toMatchObject({ status: 409, response: { code: 'CLIENT_RECORD' } });
    expect(prisma.timeEntry.update).not.toHaveBeenCalled();
    expect(prisma.timeEntry.updateMany).not.toHaveBeenCalled();
  });

  it('leaves them out of "approve all clean"', async () => {
    const { svc, prisma } = service();
    await svc.approveAllClean('u1');
    const [[{ where }]] = prisma.timeEntry.findMany.mock.calls as unknown as [[{ where: object }]];
    expect(where).toMatchObject({ importKey: null, source: { not: 'IMPORTED' } });
  });

  it('still changes an entry made in the app, with a reason and who did it', async () => {
    const { svc, prisma } = service({ ...base, source: 'MOBILE', importKey: null });
    await expect(svc.updateAdmin('t1', { hours: 7 }, 'u1')).rejects.toMatchObject({ status: 400 });
    await expect(svc.reject('t1', {}, 'u1')).rejects.toMatchObject({ status: 400 });
    await svc.updateAdmin('t1', { hours: 7, correctionReason: 'Left early' }, 'u1');
    const [[{ data }]] = prisma.timeEntry.update.mock.calls as unknown as [[{ data: { editHistory: object[] } }]];
    expect(data.editHistory[0]).toMatchObject({ detail: '8.5 to 7 hours: Left early', actor: 'Office Person' });
  });
});

describe('TimeEntriesService.list filters', () => {
  /** The conditions the list asks the database for. */
  const asked = async (query: object) => {
    const { svc, prisma } = service();
    await svc.list({ cycle: 'all', ...query });
    return prisma.timeEntry.count.mock.calls[0][0].where.AND;
  };

  it('takes dates over the pay cycle, and "all" for every day', async () => {
    expect(await asked({ dateFrom: '2026-01-02', dateTo: '2026-01-03' })).toEqual([
      { archivedAt: null },
      { workDate: { gte: new Date('2026-01-02T00:00:00.000Z'), lte: new Date('2026-01-03T00:00:00.000Z') } },
    ]);
    expect(await asked({})).toEqual([{ archivedAt: null }]);
  });

  it('filters by person, customer, job type and check together', async () => {
    expect(await asked({ technicianId: 'e1', customer: 'TESTER OIL', jobType: 'SWAB', flag: 'repeated' })).toEqual([
      { archivedAt: null },
      { employeeId: 'e1' },
      { customerName: 'TESTER OIL' },
      { jobType: 'SWAB' },
      { duplicateOfId: { not: null } },
    ]);
  });

  it('asks for regular time only when the job is missing', async () => {
    const [, missing] = await asked({ wo: 'missing' });
    expect(missing).toMatchObject({ AND: [{ category: { in: ['REGULAR', 'OVERTIME'] } }, { OR: [{ workOrderCode: null }, { workOrderCode: '' }, {}] }] });
  });

  it('ignores a value it does not know', async () => {
    expect(await asked({ status: 'ANY', category: 'nothing', flag: 'constructor', wo: 'x' })).toEqual([{ archivedAt: null }]);
  });
});

describe('v8 time entries workDay', () => {
  it('puts a weekday-only row on that day of its pay week', () => {
    expect(workDay({ work_date: '2026-01-05', pay_week_start: '2026-01-04' })).toBe('2026-01-05');
    expect(workDay({ work_date: '', pay_week_start: '2026-01-04', day_slot: 'TUESDAY' })).toBe('2026-01-06'); // Sunday start
    expect(workDay({ work_date: '', pay_week_start: '2026-01-08', day_slot: 'MONDAY' })).toBe('2026-01-12'); // Thursday start
    expect(workDay({ work_date: '', pay_week_start: '2026-01-08', day_slot: 'THURSDAY' })).toBe('2026-01-08');
    expect(workDay({ work_date: '', pay_week_start: '2026-01-04', day_slot: '' })).toBe('2026-01-04');
  });
});
