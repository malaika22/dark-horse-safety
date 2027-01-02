import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { FiledFormsQueryDto } from './filed-forms.dto';
import { documentFiling, permitFiling } from './form-filings';
import type { PermitRecord } from './permits.data';
import type { ComplianceDoc } from './safety-records.data';

const permit = (id: string, over: Partial<PermitRecord> = {}) =>
  ({
    id,
    type: 'JSA',
    wo: '46000001',
    customer: 'ACME',
    location: 'RIG 4',
    job: 'CHANGE A VALVE',
    form: 'JOB SAFETY ANALYSIS',
    person: 'Pat Lee',
    submittedBy: 'P. LEE',
    submittedMeta: '',
    technician: '—',
    status: 'COMPLETED',
    date: '',
    dateOn: '2024-01-02',
    expiry: '',
    expiresAt: null,
    hazards: 2,
    reviewer: '—',
    reviewerMeta: '',
    source: 'handoff',
    ...over,
  }) as unknown as PermitRecord;
const doc = (id: string, over: Partial<ComplianceDoc> = {}) =>
  ({
    id,
    kind: 'air',
    woNumber: '46000001',
    documentType: 'air_quality_testing',
    customer: 'ACME',
    gps: null,
    source: 'CLIENT FORM',
    technician: 'PAT LEE',
    status: 'SUBMITTED',
    mismatch: false,
    submittedAt: '2024-01-03',
    expiresAt: null,
    expiresOn: null,
    ...over,
  }) as unknown as ComplianceDoc;

describe('a line of the Safety Forms list', () => {
  it('says what a JSA, a permit and an app form is, with blanks where the form has none', () => {
    expect(permitFiling(permit('1', { reviewer: 'Q. BOSS' }))).toMatchObject({ kind: 'jsa', type: 'JOB SAFETY ANALYSIS', person: 'Pat Lee', reviewer: 'Q. BOSS', source: 'CLIENT FORM', words: 'JSA P. LEE', expiryAt: '' });
    expect(permitFiling(permit('2', { type: 'PTW', form: 'hot_work_permit', wo: '—', customer: '—', source: 'mobile' }))).toMatchObject({ kind: 'permit', type: 'HOT WORK PERMIT', wo: '', customer: '', source: 'PHONE APP' });
    expect(permitFiling(permit('3', { type: 'OTHER', form: 'Site visit' })).kind).toBe('other');
    expect(permitFiling(permit('4', { type: 'OTHER', kind: 'rental', form: 'Rental' })).kind).toBe('rental');
    expect(permitFiling(permit('5', { type: 'PTW', form: undefined, person: undefined, source: 'app' }))).toMatchObject({ type: 'PERMIT TO WORK', person: '', source: 'STARTED IN THE OFFICE' });
  });

  it('says what a compliance document is', () => {
    expect(documentFiling(doc('6', { kind: 'site', documentType: 'fire_extinguisher', woNumber: '—', mismatch: true, expiresOn: '2024-03-02', expiresAt: '3/2/24 · DUE' }))).toMatchObject({
      kind: 'site', type: 'FIRE EXTINGUISHER', wo: '', mismatch: true, expiry: '3/2/24 · DUE', expiryAt: '2024-03-02', words: 'fire_extinguisher',
    });
  });

  it('refuses a filter it does not know', () => {
    const wrong = (query: object) => validateSync(plainToInstance(FiledFormsQueryDto, query)).map((error) => error.property);
    expect(wrong({ kind: 'jsa,permit', problem: 'action', due: '30', from: '2024-01-01' })).toEqual([]);
    expect(wrong({ kind: 'jsa,paper', problem: 'payroll', due: '45', from: 'today' }).sort()).toEqual(['due', 'from', 'kind', 'problem']);
  });
});
