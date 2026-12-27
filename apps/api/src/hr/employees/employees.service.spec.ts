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

  it('refuses to make someone their own supervisor', async () => {
    const { service } = setup();
    await expect(service.update('e1', { supervisorId: 'e1' }, actor)).rejects.toBeInstanceOf(BadRequestException);
  });
});
