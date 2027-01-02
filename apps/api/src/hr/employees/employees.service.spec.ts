import { BadRequestException } from '@nestjs/common';
import { EmployeesService } from './employees.service';
import { RestrictedService } from './restricted.service';

const actor = { id: 'u1', email: 'admin@example.com', role: 'ADMIN', status: 'ACTIVE' };

function setup(code = 'PAY-0054', displayName = 'Mixed Case, Name') {
  const prisma = {
    employee: {
      findFirst: jest.fn().mockResolvedValue({ id: 'e1', code, displayName, payHistory: [] }),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  const restricted = {
    assertCanEdit: jest.fn().mockResolvedValue(undefined),
    update: jest.fn().mockResolvedValue({}),
  };
  const service = new EmployeesService(
    prisma as never,
    {} as never,
    {} as never,
    restricted as unknown as RestrictedService,
    {} as never,
    {} as never,
  );
  jest.spyOn(service, 'getOne').mockResolvedValue({ data: {} } as never);
  return { prisma, restricted, service };
}

describe('EmployeesService.update (edit form save)', () => {
  it('writes only the fields sent: no made-up certification or role template', async () => {
    const { prisma, service } = setup();
    await service.update('e1', { email: 'x@example.com' }, actor);
    const data = prisma.employee.update.mock.calls[0][0].data;
    expect(data.email).toBe('x@example.com');
    expect(data).not.toHaveProperty('certificationHeld');
    expect(data).not.toHaveProperty('roleTemplate');
    expect(data).not.toHaveProperty('displayName');
  });

  it('never changes the payroll name of a payroll person (the join key to pay checks)', async () => {
    const { prisma, service } = setup();
    await expect(service.update('e1', { displayName: 'MIXED CASE, NAME' }, actor)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.employee.update).not.toHaveBeenCalled();
    // Sending it back unchanged is fine and keeps its case.
    await service.update('e1', { displayName: 'Mixed Case, Name' }, actor);
    expect(prisma.employee.update.mock.calls[0][0].data.displayName).toBe('Mixed Case, Name');
  });

  it('lets an app-made employee change their preferred name', async () => {
    const { prisma, service } = setup('EMP-1001', 'A. Person');
    await service.update('e1', { displayName: 'Al Person' }, actor);
    expect(prisma.employee.update.mock.calls[0][0].data.displayName).toBe('Al Person');
  });

  it('sends restricted fields to the encrypted store only, and logs a pay change without the amount', async () => {
    const { prisma, restricted, service } = setup();
    await service.update('e1', { phone: '(432) 555-0101', payRate: '31.50', cardLast4: '1234', dateOfBirth: null }, actor);
    const data = prisma.employee.update.mock.calls[0][0].data;
    for (const column of ['phone', 'payRate', 'cardLast4', 'dateOfBirth', 'homeAddress', 'emergencyContactPhone'])
      expect(data).not.toHaveProperty(column);
    expect(restricted.assertCanEdit).toHaveBeenCalledWith(actor);
    expect(restricted.update).toHaveBeenCalledWith('e1', actor, {
      personal_phone: '(432) 555-0101',
      pay_rate: '31.50',
      card_last4: '1234',
      birth_date: '',
    });
    expect(JSON.stringify(data.payHistory)).not.toContain('31.5');
  });

  it('rejects a bad card number before saving anything', async () => {
    const { prisma, service } = setup();
    await expect(service.update('e1', { email: 'x@example.com', cardLast4: '12' }, actor)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.employee.update).not.toHaveBeenCalled();
  });

  it('saves one field for a person with almost nothing on file, and leaves every other field alone', async () => {
    const { prisma, restricted, service } = setup('PAY-0099');
    await service.update('e1', { roleTitle: 'Technician' }, actor);
    expect(prisma.employee.update).toHaveBeenLastCalledWith({ where: { id: 'e1' }, data: { roleTitle: 'Technician' } });
    expect(restricted.update).not.toHaveBeenCalled();
    // Many of the client's people have no last name; a first name is the one thing needed.
    await service.update('e1', { lastName: '' }, actor);
    expect(prisma.employee.update).toHaveBeenLastCalledWith({ where: { id: 'e1' }, data: { lastName: '' } });
    await expect(service.update('e1', { firstName: ' ' }, actor)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses to make someone their own supervisor', async () => {
    const { service } = setup();
    await expect(service.update('e1', { supervisorId: 'e1' }, actor)).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('supervisor loops', () => {
    /** who → their supervisor */
    function team(above: Record<string, string | null>) {
      const made = setup();
      const employee = Object.assign(made.prisma.employee, {
        findUnique: jest.fn(({ where: { id } }: { where: { id: string } }) =>
          Promise.resolve(id in above ? { supervisorId: above[id], displayName: id.toUpperCase(), firstName: id, lastName: '' } : null),
        ),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      });
      return { ...made, employee };
    }

    it('refuses a loop of two and of three', async () => {
      const { service, prisma } = team({ b: 'e1', c: 'b', e1: null });
      await expect(service.update('e1', { supervisorId: 'b' }, actor)).rejects.toThrow('E1 is above this supervisor already');
      await expect(service.update('e1', { supervisorId: 'c' }, actor)).rejects.toThrow('reporting to each other');
      expect(prisma.employee.update).not.toHaveBeenCalled();
    });

    it('takes a supervisor who is not below them, also above an old loop, and refuses one who does not exist', async () => {
      const { service, prisma } = team({ b: 'c', c: 'b', d: null });
      await service.update('e1', { supervisorId: 'd' }, actor);
      await service.update('e1', { supervisorId: 'b' }, actor);
      expect(prisma.employee.update).toHaveBeenCalledTimes(2);
      await expect(service.update('e1', { supervisorId: 'nobody' }, actor)).rejects.toThrow('does not exist');
    });

    it('does not stop other edits of someone already in a loop', async () => {
      const { service, prisma, employee } = team({ b: 'e1' });
      prisma.employee.findFirst.mockResolvedValue({ id: 'e1', code: 'PAY-1', displayName: null, payHistory: [], supervisorId: 'b' });
      await service.update('e1', { supervisorId: 'b', crew: 'Alpha' }, actor);
      expect(employee.findUnique).not.toHaveBeenCalled();
      expect(prisma.employee.update).toHaveBeenCalled();
    });

    it('assigns nobody in bulk when one of them is above the supervisor', async () => {
      const { service, employee } = team({ s: 'boss', boss: null });
      await expect(service.bulkAssign({ ids: ['x', 'boss'], supervisorId: 's' })).rejects.toThrow('BOSS is above');
      expect(employee.updateMany).not.toHaveBeenCalled();
      await service.bulkAssign({ ids: ['x', 's'], supervisorId: 's' });
      expect(employee.updateMany).toHaveBeenCalledTimes(2);
    });
  });
});

describe('EmployeesService.exportCsv', () => {
  it('exports every matching row across pages, with formula cells kept as text', async () => {
    const { service } = setup();
    const row = (i: number) => ({ name: i === 0 ? '=HYPERLINK("x")' : `P${i}`, code: `PAY-${i}`, roleTitle: '', status: 'ACTIVE', supervisor: null, assignedTruck: null, hoursThisCycle: 0, certExpiringLabel: 'NONE', bbsThisWeek: 'N/A' });
    const list = jest.spyOn(service, 'list').mockImplementation(async (q) => {
      const page = q.page ?? 1;
      return { data: { items: Array.from({ length: page === 1 ? 200 : 5 }, (_, i) => row((page - 1) * 200 + i)), page, pageSize: 200, total: 205 } } as never;
    });
    const { data } = await service.exportCsv({ status: 'ACTIVE' });
    expect(list).toHaveBeenCalledTimes(2);
    expect(list.mock.calls[1][0]).toMatchObject({ status: 'ACTIVE', page: 2, pageSize: 200 });
    expect(data.count).toBe(205);
    expect(data.csv.split('\n')[1].startsWith(`"'=HYPERLINK(""x"")"`)).toBe(true);
  });
});
