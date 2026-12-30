import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { filedRows, pickRows } from './filed-forms';
import { FiledFormsQueryDto } from './filed-forms.dto';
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

// Midday in the yard on 2024-02-01.
const NOW = new Date('2024-02-01T18:00:00Z');
const all = filedRows(
  [
    permit('1', { status: 'NOT COMPLETED', reviewer: 'Q. BOSS' }),
    permit('2', { type: 'PTW', form: 'Hot Work Permit', status: 'PENDING', source: 'mobile', dateOn: '2024-01-05', customer: 'BETA' }),
    permit('3', { type: 'OTHER', form: 'Site visit', status: 'APPROVED', source: 'mobile', dateOn: '2024-01-04' }),
  ],
  [
    // The same number as a permit: another record.
    doc('2'),
    doc('5', { kind: 'site', documentType: 'fire_extinguisher', status: 'ACTION NEEDED', expiresOn: '2024-01-31', expiresAt: '01/2024 · DUE' }),
    doc('6', { kind: 'site', documentType: 'fire_extinguisher', woNumber: '—', mismatch: true, expiresOn: '2024-03-02', expiresAt: '3/2/24 · DUE' }),
    doc('7', { kind: 'submittal', documentType: 'paper', woNumber: '9', mismatch: true, expiresOn: '2024-04-15', expiresAt: '4/15/24 · DUE', customer: '—' }),
  ],
  NOW,
);
const ids = (query: Parameters<typeof pickRows>[1]) => pickRows(all, query).rows.map((row) => `${row.kind}${row.number}`);
const counts = (query: Parameters<typeof pickRows>[1], name: 'kind' | 'status' | 'due' | 'problem') => Object.fromEntries(pickRows(all, query).choices[name].map(({ value, n }) => [value, n]));

describe('the Safety Forms list', () => {
  it('holds every kind once, newest first, equal days by number, both ways', () => {
    expect(ids({})).toEqual(['permit2', 'other3', 'submittal7', 'site6', 'site5', 'air2', 'jsa1']);
    expect(ids({ direction: 'asc' })).toEqual(['jsa1', 'air2', 'site5', 'site6', 'submittal7', 'other3', 'permit2']);
  });

  it('filters by kind, form, person, customer, job and day', () => {
    expect(ids({ kind: 'jsa,permit' })).toEqual(['permit2', 'jsa1']);
    // The phone's name of a form and the client's are one; an old link still has the stored one.
    expect(ids({ type: 'HOT_WORK_PERMIT' })).toEqual(['permit2']);
    expect(ids({ type: 'air_quality_testing' })).toEqual(['air2']);
    expect(ids({ person: 'Pat Lee' })).toHaveLength(7);
    expect(ids({ customer: '—' })).toEqual(['submittal7']);
    expect(ids({ wo: '—' })).toEqual(['site6']);
    expect(ids({ reviewer: 'Q. BOSS' })).toEqual(['jsa1']);
    expect(ids({ from: '2024-01-04', to: '2024-01-04' })).toEqual(['other3']);
  });

  it('finds the problems and the dates on the forms', () => {
    expect(ids({ problem: 'waiting' })).toEqual(['permit2']);
    expect(ids({ problem: 'not-completed' })).toEqual(['jsa1']);
    expect(ids({ problem: 'action' })).toEqual(['site5']);
    expect(ids({ problem: 'mismatch' })).toEqual(['submittal7', 'site6']);
    // Expired, or due on the 30th day at the latest.
    expect(ids({ problem: 'expiring' })).toEqual(['site6', 'site5']);
    expect(counts({}, 'due')).toEqual({ expired: 1, '30': 1, '60': 1, '90': 2 });
    // A form without a date stays last either way.
    expect(ids({ sort: 'expiry', direction: 'asc' }).slice(0, 3)).toEqual(['site5', 'site6', 'submittal7']);
    expect(ids({ sort: 'expiry', direction: 'desc' }).slice(0, 3)).toEqual(['submittal7', 'site6', 'site5']);
  });

  it('searches what the row shows and what it was called before', () => {
    expect(ids({ q: 'air quality' })).toEqual(['air2']);
    expect(ids({ q: 'ptw' })).toEqual(['permit2']);
    expect(ids({ q: 'p. lee' })).toEqual(['permit2', 'other3', 'jsa1']);
    expect(ids({ q: ' RIG 4 ' })).toHaveLength(3);
  });

  it('counts a choice with the other filters, not with its own', () => {
    expect(counts({ kind: 'site' }, 'kind')).toEqual({ jsa: 1, permit: 1, other: 1, air: 1, site: 2, submittal: 1 });
    expect(counts({ kind: 'site' }, 'status')).toEqual({ 'ACTION NEEDED': 1, SUBMITTED: 1 });
    expect(counts({ kind: 'site', status: 'SUBMITTED' }, 'kind')).toEqual({ air: 1, site: 1, submittal: 1 });
  });

  it('refuses a filter it does not know', () => {
    const wrong = (query: object) => validateSync(plainToInstance(FiledFormsQueryDto, query)).map((error) => error.property);
    expect(wrong({ kind: 'jsa,permit', problem: 'action', due: '30', from: '2024-01-01' })).toEqual([]);
    expect(wrong({ kind: 'jsa,paper', problem: 'payroll', due: '45', from: 'today' }).sort()).toEqual(['due', 'from', 'kind', 'problem']);
  });
});
