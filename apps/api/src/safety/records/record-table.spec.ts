import { correctiveActions, recordTable, relatedRecords, toolboxTalks } from './safety-live.sync';
import type { AuditRecord } from './safety-ops.data';
import type { IncidentRecord } from './safety-records.data';

describe('recordTable', () => {
  it('keeps every field filled on any row, in first-seen order', () => {
    const table = recordTable('Readings', [
      { reading_kind: 'multi_gas', o2_pct: 20.9, h2s_ppm: null },
      { reading_kind: 'multi_gas', o2_pct: 20.8, h2s_ppm: 0, notes: '' },
    ]);
    expect(table).toEqual({
      title: 'Readings · 2',
      columns: ['READING KIND', 'O2 PCT', 'H2S PPM'],
      rows: [
        ['multi_gas', '20.9', '—'],
        ['multi_gas', '20.8', '0'],
      ],
    });
  });

  it('returns null when there is nothing to show', () => {
    expect(recordTable('Items', [])).toBeNull();
    expect(recordTable('Items', undefined)).toBeNull();
    expect(recordTable('Items', [{ a: null }])).toBeNull();
  });
});

describe('relatedRecords', () => {
  it('lists the forms tied to an incident and skips junk', () => {
    expect(
      relatedRecords([
        { relation: 'probable_same_event', source_form: 'ACCIDENT INVESTIGATION', incident_date: '2023-09-21', submission_number: '2023 10000015-AI' },
        null,
        'x',
      ]),
    ).toEqual([{ name: 'ACCIDENT INVESTIGATION · 2023 10000015-AI', meta: 'PROBABLE SAME EVENT · 2023-09-21' }]);
    expect(relatedRecords(undefined)).toEqual([]);
  });
});

describe('correctiveActions', () => {
  it('takes the action written on each incident and each failed audit answer', () => {
    const incident = {
      id: 'INC-1',
      date: 'MAR 2',
      investigator: 'A. B.',
      detail: { actions: [{ code: 'INC-1', text: 'Replace hose', meta: '', status: 'RECORDED' }], summary: [] },
    } as unknown as IncidentRecord;
    const audit = {
      id: 'AUD-1',
      name: 'YARD AUDIT',
      date: 'MAR 3',
      auditor: 'C. D.',
      status: 'OPEN',
      items: [
        { id: 'Q1', text: 'Extinguisher tagged', status: 'OPEN' },
        { id: 'Q2', text: 'Eyewash ok', status: 'CLOSED' },
      ],
    } as unknown as AuditRecord;
    const rows = correctiveActions([incident], [audit]);
    expect(rows.map((row) => [row.id, row.source, row.open])).toEqual([
      ['CA-INC-1', 'INCIDENT', false],
      ['CA-AUD-1-Q1', 'AUDIT', true],
    ]);
  });
});

describe('toolboxTalks', () => {
  it('groups attendees by meeting, date and instructor, newest first', () => {
    const talks = toolboxTalks([
      { topic: 'Safety meeting', day: '2025-01-14', instructor: 'Kim Bueno', name: 'Ann Lee' },
      { topic: 'Safety meeting', day: '2025-01-14', instructor: 'Kim Bueno', name: 'Bob Ray' },
      { topic: 'Safety meeting', day: '2025-03-18', instructor: null, name: 'Ann Lee' },
    ]);
    expect(talks.map((row) => [row.id, row.dateOn, row.signed])).toEqual([
      ['TT-2025-0002', '2025-03-18', 1],
      ['TT-2025-0001', '2025-01-14', 2],
    ]);
  });
});
