import { ConflictException, NotFoundException } from '@nestjs/common';
import { mapIncident } from './safety-live.sync';
import { applyLiveSafetyRecords, hideInjury, SafetyRecordsService } from './safety-records.service';
import { SafetyOpsService } from './safety-ops.service';
import { ADMIN_ONLY } from './safety-input';

const photo = (kind: string, columnName: string) => ({ url: `https://r2/${columnName}.jpg`, kind, formName: 'INCIDENT REPORT', columnName });

function clientRows() {
  const photos = new Map([['2026 1-IR', [photo('photo/attachment', 'PICTURE #1'), photo('signature', 'INVESTIGATOR SIGNATURE')]]]);
  return [
    mapIncident(
      {
        incident_id: '2026 1-IR',
        incident_date: '2026-01-26',
        reported_date: '2026-01-27',
        incident_type: 'INJURY',
        employee_name: 'Ann Lee',
        description: 'Cut on the left hand',
        body_parts_injured: 'Hand',
        root_cause: 'No gloves',
        corrective_actions: 'Glove policy',
        investigator: 'Bo Ray',
        supervisor: 'Cy Day',
        classification: 'First Aid',
        qa_flags: ['sparse_record_needs_review'],
        source_form: 'INCIDENT REPORT',
      },
      photos,
    ),
    mapIncident({ incident_id: '2025 2-AI', incident_date: '2025-03-01', incident_type: 'VEHICLE', employee_name: 'Di Fox', description: 'Backed into a post' }, new Map()),
  ];
}

describe('incidents', () => {
  const service = new SafetyRecordsService();
  const ops = new SafetyOpsService();
  beforeEach(() => applyLiveSafetyRecords({ incidents: clientRows() }));

  it('maps the client form honestly', () => {
    const [row] = clientRows();
    expect(row.source).toBe('handoff');
    expect(row.date).toBe('JAN 26, 2026');
    expect(row.detail.when).toBe('2026-01-26');
    expect(row.detail.reported).toBe('2026-01-27');
    expect(row.detail.osha.caseNumber).toBe('—');
    expect(row.detail.osha.outcome).toBe('FIRST AID');
    expect(row.detail.immediateAction).toBe('');
    expect(row.detail.actions).toEqual([{ code: 'CA-2026 1-IR', text: 'Glove policy', meta: 'B. RAY', status: 'RECORDED' }]);
    expect(row.detail.photos.map((p) => p.name)).toEqual(['PICTURE #1']);
    expect(row.detail.signatures?.map((p) => p.name)).toEqual(['INVESTIGATOR SIGNATURE']);
    expect(row.detail.summary.map((s) => s.label)).toEqual(['TYPE', 'CUSTOMER', 'INVESTIGATOR', 'SUPERVISOR', 'CLASSIFICATION', 'REPORTED', 'SOURCE', 'QA FLAG']);
  });

  it('lists only list fields, hides injury text from non-admins, and searches employee and (for admins) description', () => {
    const list = service.incidents({});
    expect(JSON.stringify(list.items)).not.toContain('"detail"');
    expect(list.items.find((row) => row.id === '2026 1-IR')?.action).toBe(ADMIN_ONLY);
    expect(service.incidents({}, true).items.find((row) => row.id === '2026 1-IR')?.action).toBe('Glove policy');
    expect(service.incidents({ q: 'di fox' }).items.map((row) => row.id)).toEqual(['2025 2-AI']);
    expect(service.incidents({ q: 'post' }).total).toBe(0);
    expect(service.incidents({ q: 'post' }, true).total).toBe(1);
  });

  it('sorts both ways and does not count form text as an open action', () => {
    expect(service.incidents({ sort: 'date' }).items.map((row) => row.id)).toEqual(['2026 1-IR', '2025 2-AI']);
    expect(service.incidents({ sort: 'date', direction: 'asc' }).items.map((row) => row.id)).toEqual(['2025 2-AI', '2026 1-IR']);
    expect(service.incidents({ openActions: 'yes' }).total).toBe(0);
  });

  it('gives an admin the injury details straight away, and others the words that only admins see them', () => {
    const other = service.incident('2026 1-IR');
    expect(ADMIN_ONLY).toBe('Only admins can see this');
    expect(other.detail.what).toBe(ADMIN_ONLY);
    expect(other.detail.facility[0].value).toBe(ADMIN_ONLY);
    expect(JSON.stringify(other)).not.toContain('left hand');
    expect(service.incident('2026 1-IR', true).detail.what).toBe('Cut on the left hand');
    // Action text is restricted only on injury/illness incidents, as on the Corrective Actions screen.
    expect(hideInjury({ type: 'VEHICLE', action: 'Mirror check' }).action).toBe('Mirror check');
  });

  it('keeps client history read-only', () => {
    expect(() => service.closeIncident('2026 1-IR', 'A. B.')).toThrow(ConflictException);
    expect(() => service.setRecordable('2026 1-IR', true, 'A. B.')).toThrow(ConflictException);
    expect(() => service.addWitness('2026 1-IR', { name: 'X', statement: 'Y' }, 'A. B.')).toThrow(ConflictException);
    expect(() => service.saveDraft({ id: '2026 1-IR', type: 'FIRE' }, 'A. B.')).toThrow(ConflictException);
    expect(() => service.reportIncident({ id: 'NOPE', type: 'FIRE', description: 'x' }, 'A. B.')).toThrow(NotFoundException);
  });

  it('reports a new incident with a real timestamp and the actor, and refuses repeat transitions', () => {
    const row = service.reportIncident({ type: 'fire', description: 'Small fire', when: '2026-12-01T20:30:00.000Z', due: '2026-12-31' }, 'A. B.');
    expect(row.id).toBe('INC-4401');
    expect(row.detail.when).toBe('2026-12-01T20:30:00.000Z');
    expect(row.date).toBe('DEC 1, 2026');
    expect(row.due).toBe('2026-12-31');
    expect(row.detail.audit[0].meta).toMatch(/^A\. B\. · [A-Z]{3} \d+, \d{4}, /);
    expect(() => service.addWitness(row.id, { name: 'X' }, 'A. B.')).toThrow('Statement is required.');
    service.closeIncident(row.id, 'A. B.');
    expect(() => service.closeIncident(row.id, 'A. B.')).toThrow(ConflictException);
    expect(() => service.reportIncident({ type: 'FIRE', description: 'x', when: '2999-01-01T00:00:00Z' }, 'A. B.')).toThrow("can't be in the future");
  });

  it('shows the form root cause and the real investigator on the root-cause page', () => {
    expect(ops.rootCause(service.incident('2026 1-IR'))).toMatchObject({ statement: 'No gloves', investigator: 'B. RAY', source: 'FROM THE CLIENT FORM' });
    expect(ops.rootCause(service.incident('2025 2-AI'))).toMatchObject({ statement: '', investigator: 'NOT RECORDED' });
    expect(() => service.incident('NOPE')).toThrow(NotFoundException);
  });
});
