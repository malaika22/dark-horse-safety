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

function service(row = base) {
  const prisma = {
    timeEntry: { findFirst: jest.fn(async () => row) },
    salesTicket: { findUnique: jest.fn() },
    workOrder: { findMany: jest.fn(async ({ where }: { where: { code: { in: string[] } } }) => where.code.in.includes('46006514') ? [{ id: 'wo1', code: '46006514' }] : []) },
  };
  return { svc: new TimeEntriesService(prisma as never), prisma };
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

describe('v8 time entries workDay', () => {
  it('puts a weekday-only row on that day of its pay week', () => {
    expect(workDay({ work_date: '2026-01-05', pay_week_start: '2026-01-04' })).toBe('2026-01-05');
    expect(workDay({ work_date: '', pay_week_start: '2026-01-04', day_slot: 'TUESDAY' })).toBe('2026-01-06'); // Sunday start
    expect(workDay({ work_date: '', pay_week_start: '2026-01-08', day_slot: 'MONDAY' })).toBe('2026-01-12'); // Thursday start
    expect(workDay({ work_date: '', pay_week_start: '2026-01-08', day_slot: 'THURSDAY' })).toBe('2026-01-08');
    expect(workDay({ work_date: '', pay_week_start: '2026-01-04', day_slot: '' })).toBe('2026-01-04');
  });
});
