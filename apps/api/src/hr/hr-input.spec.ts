import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { EmployeeStatus } from '@prisma/client';
import { isRealDay } from '../common/validators/day.decorator';
import { knownValue } from '../common/utils/known-value.util';
import { CreateEmployeeDto, UpdateEmployeeDto } from './employees/dto/employee.dto';
import { EmployeesService } from './employees/employees.service';
import { cleanEdits } from './employees/restricted.service';
import { CreateTimeOffDto } from './time-off/dto/time-off.dto';
import { AddHolidayDto, UpdateHolidayDto, UpdateOvertimeRulesDto } from './pay-cycle/dto/pay-cycle.dto';

const wrong = <T extends object>(type: new () => T, body: object) => validateSync(plainToInstance(type, body)).map((e) => e.property);
const actor = { id: 'u1', email: 'admin@example.com', role: 'ADMIN', status: 'ACTIVE' };

describe('HR input', () => {
  it('takes only days that exist', () => {
    expect(['2027-02-28', '2028-02-29'].every(isRealDay)).toBe(true);
    expect(['2027-02-30', '2027-13-01', '31/12/2026', 'x', '', null].some(isRealDay)).toBe(false);
    const off = { employeeId: 'e', type: 'PTO', startDate: '2027-02-30', endDate: '2027-03-05' };
    expect(wrong(CreateTimeOffDto, off)).toEqual(['startDate']);
    expect(wrong(AddHolidayDto, { name: 'x', observedOn: '2027-13-01', hoursCredited: 8 })).toEqual(['observedOn']);
    expect(wrong(UpdateHolidayDto, { observedOn: 'zzz' })).toEqual(['observedOn']);
  });

  it('refuses blank names, a bad email and a bad date for an employee, and still lets a field be cleared', () => {
    expect(wrong(CreateEmployeeDto, { firstName: ' ', lastName: ' ', roleTitle: ' ' })).toEqual(['firstName', 'lastName', 'roleTitle']);
    expect(wrong(UpdateEmployeeDto, { email: 'nope', hireDate: 'bad', status: null }).sort()).toEqual(['email', 'hireDate', 'status']);
    expect(wrong(UpdateEmployeeDto, { email: null, hireDate: null, certExpiryDate: '', crew: null })).toEqual([]);
  });

  it('refuses an empty or impossible overtime rule', () => {
    expect(wrong(UpdateOvertimeRulesDto, { weeklyOtThresholdHrs: null, otMultiplier: 1000 }).sort()).toEqual(['otMultiplier', 'weeklyOtThresholdHrs']);
    expect(wrong(UpdateOvertimeRulesDto, { weeklyOtThresholdHrs: 40 })).toEqual([]);
  });

  it('answers 400 for an unknown filter value', () => {
    expect(knownValue('active', EmployeeStatus, 'status')).toBe('ACTIVE');
    expect(() => knownValue('BOGUS', EmployeeStatus, 'status')).toThrow('Unknown status: BOGUS');
  });

  it('keeps a pay rate payroll can read', () => {
    expect(cleanEdits({ pay_rate: '$28.50 / HR' })).toEqual({ pay_rate: '$28.50' });
    expect(cleanEdits({ pay_rate: '1,250' })).toEqual({ pay_rate: '1,250' });
    expect(cleanEdits({ pay_rate: '' })).toEqual({ pay_rate: '' });
    expect(() => cleanEdits({ pay_rate: 'abc' })).toThrow('Pay rate takes an amount');
  });
});

describe('Offboarding', () => {
  function setup(row: object) {
    const saved: Array<Record<string, unknown>> = [];
    const person = { id: 'e1', code: 'EMP-1', firstName: 'A', lastName: 'B', roleTitle: 'Tech', auditHistory: [], offboardingTasks: [], offboardingStartedAt: null, lastDay: null, terminatedAt: null, status: 'ACTIVE', ...row };
    const update = jest.fn(({ data }: { data: Record<string, unknown> }) => {
      saved.push(data);
      return Promise.resolve({ ...person, ...data });
    });
    const prisma = {
      employee: { findFirst: jest.fn().mockResolvedValue(person), update },
      expense: { aggregate: jest.fn().mockResolvedValue({ _count: { _all: 0 }, _sum: { amount: null } }) },
    };
    const access = { endEmployment: jest.fn((_id: string, _actor: unknown, save: (tx: unknown) => Promise<unknown>) => save(prisma)) };
    const service = new EmployeesService(prisma as never, {} as never, { catalog: () => Promise.resolve([]) } as never, {} as never, {} as never, access as never);
    jest.spyOn(service, 'getOne').mockResolvedValue({ data: {} } as never);
    return { service, saved, access };
  }

  it('starts with nothing ticked off, and starting again keeps what is done', async () => {
    const first = await setup({}).service.startOffboarding('e1', { lastDay: '2027-01-10' });
    expect(first.data.progress).toEqual({ complete: 0, total: 19 });
    const tasks = first.data.tasks.map((t, i) => (i ? t : { ...t, status: 'COMPLETE' }));
    const again = setup({ offboardingStartedAt: new Date(), offboardingTasks: tasks, lastDay: new Date('2027-01-10T12:00:00Z') });
    expect((await again.service.startOffboarding('e1', {})).data.progress.complete).toBe(1);
    expect(again.saved).toEqual([]);
  });

  it('moves the due dates with the last day', async () => {
    const first = await setup({}).service.startOffboarding('e1', { lastDay: '2027-01-10' });
    const { service } = setup({ offboardingStartedAt: new Date(), offboardingTasks: first.data.tasks, lastDay: new Date('2027-01-10T12:00:00Z') });
    const moved = await service.updateOffboarding('e1', { lastDay: '2027-01-20' });
    expect(moved.data.tasks.find((t) => t.id === 'access-revoke')?.dueDate).toBe('2027-01-20');
  });

  it('turns off the login when employment ends, and ends it only once', async () => {
    const { service, access, saved } = setup({});
    await service.terminate('e1', actor);
    expect(access.endEmployment).toHaveBeenCalledWith('e1', actor, expect.any(Function));
    expect(saved[0]).toMatchObject({ status: 'OFFLINE', assignedTruck: null });
    await expect(setup({ terminatedAt: new Date(), status: 'OFFLINE' }).service.terminate('e1', actor)).rejects.toThrow('already ended');
  });
});
