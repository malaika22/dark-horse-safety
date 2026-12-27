import { ForbiddenException } from '@nestjs/common';
import { SettingsService } from './settings.service';

describe('calendar settings', () => {
  const upsert = jest.fn(async (args: { create: Record<string, unknown> }) => args.create);
  const service = new SettingsService({ calendarSettings: { upsert } } as never);
  const user = (role: string) => ({ id: 'u1', email: 'x', role, status: 'ACTIVE' });
  const dto = {
    outlookConnected: false,
    googleConnected: false,
    twoWaySync: false,
    showSalesActivities: true,
    includeFollowUps: true,
    defaultReminder: '15 min before',
  };

  beforeEach(() => upsert.mockClear());

  it('creates the row as not connected', async () => {
    const res = await service.calendarSettings();
    expect(res.data).toMatchObject({ id: 'default', outlookConnected: false });
  });

  it('refuses writes from roles other than admin or supervisor', async () => {
    await expect(service.saveCalendarSettings(dto, user('TECHNICIAN'))).rejects.toBeInstanceOf(ForbiddenException);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('lets a supervisor save', async () => {
    await service.saveCalendarSettings(dto, user('SUPERVISOR'));
    expect(upsert).toHaveBeenCalledTimes(1);
  });
});
