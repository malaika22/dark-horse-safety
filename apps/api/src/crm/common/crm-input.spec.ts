import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateContactDto } from '../contacts/dto/contact.dto';
import { BulkUpdateCustomersDto, CustomerListQueryDto } from '../customers/dto/customer.dto';
import { CreateLocationDto, LocationListQueryDto, UpdateLocationDto } from '../locations/dto/location.dto';
import { CreateQuoteDto } from '../quotes/dto/quote.dto';
import { CustomersService } from '../customers/customers.service';
import { SalesActivitiesService } from '../sales-activities/sales-activities.service';

const bad = (type: new () => object, body: object) =>
  validateSync(plainToInstance(type, body), { whitelist: true, forbidNonWhitelisted: true }).map((e) => e.property);

describe('what the CRM accepts', () => {
  it('reads "false" in a query as no', () => {
    for (const type of [CustomerListQueryDto, LocationListQueryDto]) {
      expect(plainToInstance(type, { includeArchived: 'false' }).includeArchived).toBe(false);
      expect(plainToInstance(type, { includeArchived: 'true' }).includeArchived).toBe(true);
    }
  });

  it('refuses a blank name and GPS off the map, and lets an edit clear GPS', () => {
    expect(bad(CreateContactDto, { fullName: '   ' })).toContain('fullName');
    expect(bad(CreateLocationDto, { name: '   ' })).toContain('name');
    expect(bad(UpdateLocationDto, { latitude: 999, longitude: -999 })).toEqual(['latitude', 'longitude']);
    expect(bad(UpdateLocationDto, { latitude: 31.9, longitude: -102.1 })).toEqual([]);
    expect(bad(UpdateLocationDto, { latitude: null, longitude: null })).toEqual([]);
  });

  it('does not archive customers through the bulk status', () => {
    expect(bad(BulkUpdateCustomersDto, { ids: [], status: 'ARCHIVED' })).toEqual(['status']);
    expect(bad(BulkUpdateCustomersDto, { ids: [], status: 'INACTIVE' })).toEqual([]);
  });

  it('takes no status on a new quote: the form must not send one', () => {
    expect(bad(CreateQuoteDto, { customerId: 'a2b9dfd2-7a3b-4f39-9d9f-0d0c2f9c7a11', status: 'DRAFT' })).toContain('status');
  });

  it('refuses a customer as its own parent', async () => {
    const service = Object.create(CustomersService.prototype) as CustomersService;
    Object.assign(service, { prisma: { customer: { findUnique: () => Promise.resolve({ id: 'c1', name: 'A' }) } } });
    await expect(service.update('c1', { parentCompanyId: 'c1' }, { id: 'u', role: 'ADMIN' } as never)).rejects.toThrow(BadRequestException);
  });
});

describe('the follow-up date of an edited activity', () => {
  const saved = new Date('2026-03-04T15:00:00.000Z');
  const edit = async (followUpAt: Date | null, dto: object) => {
    const update = jest.fn().mockResolvedValue({});
    const service = Object.create(SalesActivitiesService.prototype) as SalesActivitiesService;
    Object.assign(service, { prisma: { salesActivity: { findUnique: () => Promise.resolve({ id: 'a', followUpAt }), update } } });
    await service.update('a', dto);
    return (update.mock.calls as { data: { followUpAt?: Date | null } }[][])[0][0].data;
  };

  it('stays when the form only sends the tick', async () => {
    expect(await edit(saved, { createFollowUpTask: true })).not.toHaveProperty('followUpAt');
  });
  it('is tomorrow when there was none, and goes when the tick is removed', async () => {
    expect((await edit(null, { createFollowUpTask: true })).followUpAt).toBeInstanceOf(Date);
    expect((await edit(saved, { createFollowUpTask: false })).followUpAt).toBeNull();
  });
});
