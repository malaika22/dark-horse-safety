import { clientLastJobByCode, siteCodes } from './locations.service';

// The v8 step that splits sites must give them the code the API looks up.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const step = require('../../../scripts/v8-steps/people-places.cjs') as {
  siteKey(name: string, customer: string): string;
  foldedRows(rows: object[]): { row: { customer_name: string }; key: string }[];
  splitCode(key: string, customerName: string): string;
};

describe('client last job date per site', () => {
  const a = { location_name: 'Coldblood Battery', customer_name: 'Alpha', last_job_date: '2024-03-08' };
  const b = { location_name: 'COLDBLOOD  BATTERY', customer_name: 'Beta ', last_job_date: '2025-01-02' };

  it('goes to the shared site, latest date, while the second customer has no site of its own', () => {
    const byCode = clientLastJobByCode([a, b], new Set());
    expect([...byCode.entries()]).toEqual([[siteCodes(a)!.code, '2025-01-02']]);
  });

  it('a site split off for the second customer gets only its own date', () => {
    const byCode = clientLastJobByCode([a, b], new Set([siteCodes(b)!.split]));
    expect(byCode.get(siteCodes(a)!.code)).toBe('2024-03-08');
    expect(byCode.get(siteCodes(b)!.split)).toBe('2025-01-02');
  });

  it('rows without a date or a name are left out', () => {
    expect(clientLastJobByCode([{ location_name: 'X', last_job_date: null }, { location_name: '', last_job_date: '2024-01-01' }], new Set()).size).toBe(0);
  });

  it('the step folds the second customer\'s row and keys it like the API', () => {
    const [folded] = step.foldedRows([a, b]);
    expect(folded.key).toBe(step.siteKey(b.location_name, b.customer_name));
    expect(step.splitCode(folded.key, folded.row.customer_name)).toBe(siteCodes(b)!.split);
  });
});
