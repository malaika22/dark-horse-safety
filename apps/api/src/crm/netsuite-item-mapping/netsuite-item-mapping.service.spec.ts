import { NetSuiteCustomerMappingService } from '../netsuite-customer-mapping/netsuite-customer-mapping.service';
import { NetSuiteItemMappingService, sameItemIgnoringCode } from './netsuite-item-mapping.service';

describe('sameItemIgnoringCode', () => {
  it('treats the coded Items_RD name and the bare Items918 name as one item', () => {
    expect(sameItemIgnoringCode('200-0001 ADVERSE WEATHER TRAINING', 'ADVERSE WEATHER TRAINING')).toBe(true);
    expect(sameItemIgnoringCode('DHS-1015 AIR TRUCK', 'air truck ')).toBe(true);
  });

  it('keeps different items apart', () => {
    expect(sameItemIgnoringCode('200-0001 ADVERSE WEATHER TRAINING', 'FIRST AID TRAINING')).toBe(false);
  });
});

describe('NetSuite sync without a connection', () => {
  it('changes nothing and says NetSuite is not set up', async () => {
    const prisma = new Proxy({}, { get: () => { throw new Error('sync must not touch the database'); } });
    for (const service of [new NetSuiteCustomerMappingService(prisma as never), new NetSuiteItemMappingService(prisma as never)]) {
      const { data } = await service.syncNow();
      expect(data).toMatchObject({ connected: false, attempted: 0, synced: 0, failed: 0 });
      expect(data.message).toMatch(/not set up/);
    }
  });
});
