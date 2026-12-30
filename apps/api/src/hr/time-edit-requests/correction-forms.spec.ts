import { TimeEditRequestsService } from './time-edit-requests.service';
import { PayrollReviewService } from '../payroll-review/payroll-review.service';
import {
  filterForms,
  formChoices,
  gpsOf,
  peopleByName,
  toForms,
  type FormRow,
} from './correction-forms';

const row = (over: Partial<FormRow>): FormRow => ({
  id: 'f1',
  name: 'Jane Doe',
  day: '2024-03-01',
  clockIn: '07:00 AM',
  clockOut: '05:00 PM',
  reason: 'Phone was dead',
  number: '700001',
  lat: '31.9',
  lon: '-102.1',
  ...over,
});
const matches = [
  { alias: 'jane doe', id: 'e1', name: 'DOE, JANE' },
  { alias: 'Jane D', id: 'e1', name: 'DOE, JANE' },
  { alias: 'j smith', id: 'e2', name: 'SMITH, JOE' },
  { alias: 'j smith', id: 'e3', name: 'SMITH, JAN' },
];

describe('client correction forms', () => {
  it('links a name only when it is exactly one employee', () => {
    const personOf = peopleByName(matches);
    expect(personOf(' JANE DOE ')).toEqual({ id: 'e1', name: 'DOE, JANE' });
    expect(personOf('J Smith')).toBeNull();
    expect(personOf('Nobody')).toBeNull();
  });

  it('shows newest first, a form without a date last, and no made-up reason', () => {
    const forms = toForms(
      [
        row({ id: 'none', day: null, reason: '.' }),
        row({ id: 'old', day: '2021-01-01', reason: 'N/A' }),
        row({ id: 'new' }),
      ],
      matches,
    );
    expect(forms.map((f) => f.id)).toEqual(['new', 'old', 'none']);
    expect(forms.map((f) => f.reason)).toEqual(['Phone was dead', null, null]);
  });

  it('takes 0, 0 and blanks for no position', () => {
    expect(gpsOf('31.9', '-102.1')).toEqual({ lat: 31.9, lon: -102.1 });
    expect(gpsOf('0', '0')).toBeNull();
    expect(gpsOf('', null)).toBeNull();
    expect(gpsOf('x', '1')).toBeNull();
  });

  it('filters by person, year and words; choices leave their own filter out', () => {
    const forms = toForms(
      [
        row({}),
        row({ id: 'f2', name: 'Jane D', day: '2023-05-05', number: '700002' }),
        row({ id: 'f3', name: 'J Smith' }),
      ],
      matches,
    );
    const ids = (filters: object) =>
      filterForms(forms, filters).map((f) => f.id);
    expect(ids({ tech: 'e1' })).toEqual(['f1', 'f2']);
    expect(ids({ tech: 'name:j smith' })).toEqual(['f3']);
    expect(ids({ tech: 'e1', year: '2023' })).toEqual(['f2']);
    expect(ids({ q: 'doe 700002' })).toEqual(['f2']);
    const { tech, year } = formChoices(forms, { tech: 'e1' });
    expect(tech.map((c) => [c.value, c.n])).toEqual([
      ['e1', 2],
      ['name:j smith', 1],
    ]);
    expect(year.map((c) => [c.value, c.n])).toEqual([
      ['2024', 1],
      ['2023', 1],
    ]);
  });
});

describe('other routes that change time', () => {
  const clientRow = {
    id: 't1',
    employeeId: 'e1',
    source: 'IMPORTED',
    importKey: 'x#1',
    clockIn: '07:00',
    employee: {},
  };
  const refused = { status: 409, response: { code: 'CLIENT_RECORD' } };
  const fake = () => ({
    timeEditRequest: {
      findUnique: jest.fn(() =>
        Promise.resolve({ id: 'r1', timeEntryId: 't1', status: 'PENDING' }),
      ),
      findFirst: jest.fn(() =>
        Promise.resolve({ id: 'r1', timeEntryId: 't1', status: 'PENDING' }),
      ),
      update: jest.fn(),
    },
    timeEntry: {
      findUnique: jest.fn(() => Promise.resolve(clientRow)),
      findFirst: jest.fn(() => Promise.resolve(clientRow)),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  });

  it('a time edit request cannot change a client row', async () => {
    const prisma = fake();
    const service = new TimeEditRequestsService(prisma as never);
    await expect(service.approve('r1', 'u1')).rejects.toMatchObject(refused);
    expect(prisma.timeEntry.updateMany).not.toHaveBeenCalled();
    expect(prisma.timeEditRequest.update).not.toHaveBeenCalled();
  });

  it('payroll review cannot fill in a clock-out on a client row', async () => {
    const prisma = fake();
    const service = new PayrollReviewService(prisma as never);
    await expect(service.resolveClockOut('t1', '17:00', { id: 'u1' } as never)).rejects.toMatchObject(
      refused,
    );
    expect(prisma.timeEntry.update).not.toHaveBeenCalled();
  });
});
