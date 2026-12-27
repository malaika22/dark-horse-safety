import { RequirementsService } from './requirements.service';

describe('requirement preview lead-time check', () => {
  const service = new RequirementsService({} as never, {} as never, {} as never, {} as never);
  const leadChecks = async (query: Record<string, unknown>) =>
    (await service.preview(query)).data.checksOnSave.filter((c) => c.message.includes('lead time'));

  it('says nothing when the lead time or validity is blank', async () => {
    expect(await leadChecks({})).toEqual([]);
    expect(await leadChecks({ renewalLeadDays: 30 })).toEqual([]);
    expect(await leadChecks({ validityPeriod: 'ANNUALLY' })).toEqual([]);
    expect(await leadChecks({ renewalLeadDays: 30, validityPeriod: 'NEVER' })).toEqual([]);
  });

  it('compares the entered values', async () => {
    expect(await leadChecks({ renewalLeadDays: 30, validityPeriod: 'ANNUALLY' })).toEqual([
      { ok: true, message: 'Renewal lead time is shorter than the validity period (30 days < Annually — OK).' },
    ]);
    expect((await leadChecks({ renewalLeadDays: 400, validityPeriod: 'ANNUALLY' }))[0].ok).toBe(false);
  });
});
