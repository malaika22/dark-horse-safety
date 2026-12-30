import { recordFormId } from '../forms/form-records';
import { mapFilings } from './form-handoff.filings';
import { payCycleReadout } from './settings.service';

describe('pay cycle read-outs', () => {
  it('shows "—" when there is no pay cycle', () => {
    expect(payCycleReadout(null)).toEqual({ currentCycleStart: '—', payCycle: '—' });
  });

  it('reads the cycle dates in UTC', () => {
    const cycle = { code: '2027-01', startDate: new Date('2026-12-27T00:00:00Z'), endDate: new Date('2027-01-09T00:00:00Z') };
    expect(payCycleReadout(cycle)).toEqual({
      currentCycleStart: 'DEC 27, 2026',
      payCycle: 'CYCLE 2027-01 · DEC 27, 2026 – JAN 9, 2027',
    });
  });
});

describe('client filings and their form page', () => {
  const filing = { form_number: '2025 1-X', customer: 'Example Oil' } as never;

  it('opens a record by its kind, and a JSA or permit by its submission', () => {
    expect(mapFilings('gas-sampling', [filing], new Map())[0].formId).toBe(recordFormId('air', '2025 1-X'));
    expect(mapFilings('job-safety-analysis', [filing], new Map([['2025 1-X', 'sub-1']]))[0].formId).toBe('sub-1');
  });

  it('has no form page for a kind that has none, or a JSA that is not stored', () => {
    expect(mapFilings('incident-report', [filing], new Map())[0].formId).toBeNull();
    expect(mapFilings('permit-to-work', [filing], new Map())[0].formId).toBeNull();
  });
});
