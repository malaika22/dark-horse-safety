import { maskContact } from '../../common/utils/mask-phones';
import { expiryDate, formExpiry } from './safety-live.sync';
import {
  applyLiveSafetyRecords,
  SafetyRecordsService,
} from './safety-records.service';
import type { ComplianceDoc } from './safety-records.data';

describe('expiryDate', () => {
  it('reads a day, or a month with a 4-digit year (as its last day)', () => {
    expect(expiryDate('2026-04-30')).toBe('2026-04-30');
    expect(expiryDate('4/30/2026')).toBe('2026-04-30');
    expect(expiryDate('4/30/26')).toBe('2026-04-30');
    expect(expiryDate('04/2027')).toBe('2027-04-30');
    expect(expiryDate('April 2026')).toBe('2026-04-30');
    expect(expiryDate('Feb-2028')).toBe('2028-02-29');
  });

  it('leaves values that could mean more than one date unread', () => {
    for (const value of [
      '8/24',
      '07/21',
      '2020-2024',
      '10/21 2020',
      'Na',
      'N/a',
      '2020',
      '13/05/2026',
      '2/30/2026',
      '',
      null,
      5,
    ]) {
      expect(expiryDate(value)).toBeNull();
    }
  });

  it('picks the earliest readable date and keeps the value as written', () => {
    expect(
      formExpiry([
        { label: 'ANNUAL DUE DATE', value: 'May 2026' },
        { label: 'EXPIRATION DATE', value: '8/24' },
        { label: 'EXPIRATION DATE', value: '03/2026' },
      ]),
    ).toEqual({ on: '2026-03-31', label: '03/2026 · EXPIRATION DATE' });
    expect(formExpiry([{ label: 'EXPIRATION DATE', value: 'N/A' }])).toBeNull();
  });
});

describe('maskContact', () => {
  it('keeps the last 4 of each phone number and leaves short numbers alone', () => {
    expect(maskContact('J. DOE 432-555-0100')).toBe('J. DOE •••• 0100');
    expect(maskContact('A (903) 555-0199 / B 9185550123')).toBe(
      'A •••• 0199 / B •••• 0123',
    );
    expect(maskContact('RIG 234')).toBe('RIG 234');
  });
});

describe('compliance documents', () => {
  const doc = (
    id: string,
    over: Partial<ComplianceDoc> = {},
  ): ComplianceDoc => ({
    id,
    woNumber: '46000001',
    documentType: 'air_quality_testing',
    customer: 'ACME',
    formNumber: id,
    gps: null,
    source: 'CLIENT FORM',
    technician: 'PAT LEE',
    status: 'SUBMITTED',
    blocksPayroll: false,
    missing: false,
    expiring: false,
    mismatch: false,
    submittedAt: '2024-01-01',
    expiresAt: null,
    expiresOn: null,
    detail: {
      subtitle: '',
      badges: [],
      payrollBanner: null,
      mismatchBanner: null,
      fileName: '',
      preview: [{ label: 'CONTACT', value: 'SAM 432-555-0100' }],
      fields: [],
      versions: [],
      audit: [],
    },
    ...over,
  });
  const service = new SafetyRecordsService();

  beforeEach(() =>
    applyLiveSafetyRecords({
      documents: [
        doc('A', { submittedAt: '2024-01-02' }),
        doc('B', {
          submittedAt: '2024-01-03',
          status: 'ACTION NEEDED',
          mismatch: true,
          woNumber: '—',
        }),
        doc('C', {
          submittedAt: '2024-01-02',
          source: 'INTERNAL',
          mismatch: true,
        }),
      ],
    }),
  );

  it('searches the type as the screen shows it and the technician; sorts both ways with an id tie-break; pages', () => {
    expect(service.documents({ q: 'air quality' }).total).toBe(3);
    expect(service.documents({ q: 'pat lee' }).total).toBe(3);
    expect(service.documents({}).items.map((row) => row.id)).toEqual([
      'B',
      'C',
      'A',
    ]);
    expect(
      service.documents({ direction: 'asc' }).items.map((row) => row.id),
    ).toEqual(['A', 'C', 'B']);
    expect(
      service
        .documents({ pageSize: '1', page: '2' })
        .items.map((row) => row.id),
    ).toEqual(['C']);
    expect(service.documents({ chip: 'action' }).total).toBe(1);
    expect(service.documents({}).items[0].detail).toBeUndefined();
  });

  it('masks contact phones unless revealed, and refuses changes to client forms', () => {
    expect(service.document('A').detail.preview[0].value).toBe('SAM •••• 0100');
    expect(service.document('A', true).detail.preview[0].value).toBe(
      'SAM 432-555-0100',
    );
    expect(() =>
      service.resolveMismatch('B', { reason: 'typo' }, 'R. ROE'),
    ).toThrow(/client's own form/);
    expect(() => service.waiveDocument('C', 'x', 'R. ROE')).toThrow(
      /doesn't block payroll/,
    );
    const resolved = service.resolveMismatch('C', { reason: 'typo' }, 'R. ROE');
    expect(resolved.mismatch).toBe(false);
    expect(resolved.detail.audit[0].meta).toMatch(
      /BY R\. ROE · [A-Z]{3} \d{1,2}, \d{4}, /,
    );
    expect(() =>
      service.resolveMismatch('C', { reason: 'typo' }, 'R. ROE'),
    ).toThrow(/no WO mismatch/);
  });
});

describe('policies', () => {
  const service = new SafetyRecordsService();

  it('a new policy tracks no audience, publishes with its dates, who and when, and refuses wrong transitions', () => {
    const draft = service.createPolicy({ name: 'Spec policy' }, 'R. ROE');
    expect(draft.required).toBe(0);
    expect(
      service
        .policies({ ack: 'complete' })
        .items.some((row) => row.id === draft.id),
    ).toBe(false);
    const published = service.publishPolicy(draft.id, 'R. ROE');
    expect(published.version).toBe('V1.0');
    expect(published.effectiveDate).toMatch(/^[A-Z]{3} \d{1,2}, \d{4}$/);
    expect(published.versions[0]).toMatchObject({
      state: 'PUBLISHED',
      owner: 'R. ROE',
      ack: 'NO ACKNOWLEDGEMENTS TRACKED',
    });
    expect(service.publishPolicy(draft.id, 'R. ROE').version).toBe('V1.1');
    expect(() =>
      service.updatePolicy(
        draft.id,
        { audience: 'ALL EMPLOYEES · 11' },
        'R. ROE',
      ),
    ).toThrow(/Audience must be/);
    expect(
      service.updatePolicy(draft.id, { audience: 'SUPERVISORS' }, 'R. ROE')
        .history?.[0].text,
    ).toBe('SETTINGS · AUDIENCE SUPERVISORS');
    service.archivePolicy(draft.id, 'R. ROE');
    expect(() => service.archivePolicy(draft.id, 'R. ROE')).toThrow(
      /already archived/,
    );
    expect(() => service.publishPolicy(draft.id, 'R. ROE')).toThrow(/archived/);
  });
});
