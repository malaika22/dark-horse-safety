import { SafetyInputPipe } from './safety-input.pipe';
import { isoDate } from './safety-input';
import { ReportsHubService } from './reports-hub.service';
import { SafetyRecordsService } from './safety-records.service';

const pipe = new SafetyInputPipe();
const body = (value: unknown) => pipe.transform(value, { type: 'body', metatype: Object });
const query = (value: unknown) => pipe.transform(value, { type: 'query', metatype: Object });

describe('untyped Safety input', () => {
  it('reads a missing body and empty fields as left out', () => {
    expect(body(undefined)).toEqual({});
    expect(body({ note: null, reason: 'x', daysAway: '' })).toEqual({ reason: 'x', daysAway: undefined });
  });

  it('refuses a wrong type', () => {
    for (const bad of [[], 'x', { name: 5 }, { name: ['a'] }, { recordable: 'yes' }, { expected: -1 }, { daysAway: 1.5 }, { columns: [5] }, { actions: ['x'] }, { whys: [{ a: {} }] }]) {
      expect(() => body(bad)).toThrow();
    }
    expect(() => query({ q: ['a', 'b'] })).toThrow();
    expect(query({ q: 'a' })).toEqual({ q: 'a' });
  });

  it('keeps what the screens send', () => {
    const sent = { type: 'INJURY', daysAway: 2, recordable: true, employees: ['A'], actions: [{ text: 'x', owner: '', due: '' }] };
    expect(body(sent)).toEqual(sent);
  });

  it('refuses a day that does not exist', () => {
    expect(() => isoDate('2027-02-30')).toThrow();
    expect(isoDate('2028-02-29')).toBe('2028-02-29');
  });
});

describe('reports hub input', () => {
  const hub = new ReportsHubService();
  it('needs a name and known options', () => {
    expect(() => hub.saveCustom({ name: ' ' }, 'A')).toThrow();
    expect(() => hub.saveCustom({ name: 'X', columns: [] }, 'A')).toThrow();
    expect(() => hub.schedule('RPT-01', { cadence: 'HOURLY' })).toThrow();
    expect(hub.saveCustom({ name: 'Crew hours', base: 'RPT-01' }, 'A').name).toBe('Crew hours');
  });
  it('dates a run with its year', () => {
    expect(hub.generate('RPT-01', 'A').run.date).toMatch(/^[A-Z]{3} \d{1,2}, \d{4}$/);
  });
});

describe('incident drafts', () => {
  const service = new SafetyRecordsService();
  const author = { id: 'u1', admin: false };
  const other = { id: 'u2', admin: false };
  it('opens again for its author and admins only, and is gone once reported', () => {
    const form = { type: 'INJURY', description: 'Cut hand', bodyPart: 'LEFT HAND' };
    const { id } = service.saveDraft(form, 'A', author);
    expect(service.draftOf(id, author)).toMatchObject(form);
    expect(service.draftOf(id, other)).toBeNull();
    expect(service.draftOf(id, { id: 'u3', admin: true })).toMatchObject(form);
    expect(JSON.stringify(service.incident(id, true))).not.toContain('bodyPart');
    expect(JSON.stringify(service.incidents({}).items)).not.toContain('bodyPart');
    expect(() => service.saveDraft({ id, ...form }, 'B', other)).toThrow();
    service.reportIncident({ id, ...form }, 'A', author);
    expect(service.draftOf(id, author)).toBeNull();
  });
});
