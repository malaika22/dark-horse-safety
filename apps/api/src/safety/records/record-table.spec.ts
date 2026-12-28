import { correctiveActions, mapObservation, ptwDetail, ptwFromSheet, recordTable, relatedRecords, shortName, toolboxTalks } from './safety-live.sync';
import { weekStart } from './safety-input';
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
      dateOn: '2025-03-03',
      auditor: 'C. D.',
      status: 'OPEN',
      items: [
        { id: 'Q1', text: 'Extinguisher tagged', answer: 'NO', status: 'OPEN' },
        { id: 'Q2', text: 'Eyewash ok', answer: 'YES', status: 'PASS' },
      ],
    } as unknown as AuditRecord;
    const rows = correctiveActions([incident], [audit], new Map([['INC-1', '2025-03-02']]));
    // Incident actions are only "recorded" (never verified); audit failures have no owner in the data.
    expect(rows.map((row) => [row.id, row.source, row.open, row.status, row.owner, row.assignedOn, row.client])).toEqual([
      ['CA-INC-1', 'INCIDENT', false, 'RECORDED', 'A. B.', '2025-03-02', true],
      ['CA-AUD-1-Q1', 'AUDIT', true, 'OPEN', '—', '2025-03-03', true],
    ]);
  });
});

describe('toolboxTalks', () => {
  it('groups attendees by meeting, date and instructor, newest first', () => {
    const roster = { roster: '1/14/2025 42002904-TR', source: 'Training roster', company: 'Hunt Energy' };
    const talks = toolboxTalks([
      { id: 'r1', topic: 'Safety meeting', day: '2025-01-14', instructor: 'Kim Bueno', name: 'Ann Lee', ...roster },
      { id: 'r2', topic: 'Safety meeting', day: '2025-01-14', instructor: 'Kim Bueno', name: 'RAY, BOB', ...roster },
      { id: 'r3', topic: 'Safety meeting', day: '2025-03-18', instructor: null, name: 'Ann Lee', roster: null, source: null, company: null },
    ]);
    expect(talks.map((row) => [row.id, row.dateOn, row.date, row.signed, row.expected])).toEqual([
      ['TT-2025-0002', '2025-03-18', 'MAR 18, 2025', 1, 0],
      ['TT-2025-0001', '2025-01-14', 'JAN 14, 2025', 2, 0],
    ]);
    expect(talks[1]).toMatchObject({ rosterNumber: roster.roster, source: 'TRAINING ROSTER' });
    expect(talks[1].readOnlyReason).toMatch(/read-only/);
    expect(talks[1].attendance.map((row) => [row.id, row.name, row.company])).toEqual([
      ['r1', 'A. LEE', 'HUNT ENERGY'],
      ['r2', 'B. RAY', 'HUNT ENERGY'],
    ]);
  });
});

describe('shortName', () => {
  it('reads "Last, First" and keeps a suffix after the surname', () => {
    expect(shortName('RODRIGUEZ, JOSE')).toBe('J. RODRIGUEZ');
    expect(shortName('victor balderas jr')).toBe('V. BALDERAS JR');
    expect(shortName('Ann Lee')).toBe('A. LEE');
    expect(shortName('')).toBe('UNASSIGNED');
  });
});

describe('mapObservation', () => {
  const card = {
    observation_id: '2026 51000419-BBS',
    date: '2023-09-27',
    observer: 'Ann Lee',
    employee_name: 'Ann Lee',
    classification: 'AT-RISK',
    at_risk_items: ['Line of fire'],
    safe_item_count: 20,
    observation_type: 'OBSERVATION',
    job_type: 'Flowback',
  };

  it('counts safe items from safe_item_count and invents no observed worker or follow-up', () => {
    const row = mapObservation(card, new Map());
    expect([row.date, row.dateOn, row.items, row.pass, row.atRiskCount]).toEqual(['SEP 27, 2023', '2023-09-27', 21, 20, 1]);
    expect(row.technician).toBe('');
    expect(row.follow).toEqual({ type: 'NONE', assignedTo: '', dueDate: '', note: '' });
    expect(row.followUp).toBe('NOT RECORDED');
    expect(row.readOnlyReason).toMatch(/read-only/);
  });
});

describe('ptwDetail', () => {
  it('maps checks, gas readings, entry log and crew sign-offs from a permit form', () => {
    const { sections, signoffs } = ptwDetail({
      have_you_installed_adequate_signage: 'YES',
      scba_s: 'NOTREQUIRED',
      fire_watch_required: 'NO',
      purpose_of_entry: 'TANK CLEANING',
      atmospheric_readings: [{ o2: '20.9', lel: '0', h2s: '0', co: '0', testing_time: '03:30 PM' }],
      entry_log: [{ name: 'Ann Lee', entry_time: '08:00 AM', exit_time: '' }],
      personnel: [{ name: 'Ann Lee', signature: 'x', time_stamp: '08:28 AM' }, { name: 'Bo Ray', time_stamp: '' }],
    });
    expect(sections.map((s) => s.title)).toEqual(['PERMIT CONDITIONS · 3', 'GAS READINGS · 1', 'ENTRY LOG · 1']);
    // The form's own answers, not turned into "complete".
    expect(sections[0].items.map((i) => i.status)).toEqual(['YES', 'NOT REQUIRED', 'NO']);
    expect(sections[1].items[0]).toEqual({ title: '03:30 PM', note: 'O2 20.9 · LEL 0 · H2S 0 · CO 0', status: 'RECORDED' });
    expect(sections[2].items[0].note).toBe('IN 08:00 AM · OUT —');
    expect(signoffs).toEqual([
      { name: 'A. LEE', role: 'CREW', meta: '08:28 AM', status: 'SIGNED' },
      { name: 'B. RAY', role: 'CREW', meta: '—', status: 'NOT SIGNED' },
    ]);
  });
});

describe('weekStart', () => {
  it('is the Monday on or before the day', () => {
    expect(weekStart('2026-12-25')).toBe('2026-12-21'); // Friday
    expect(weekStart('2026-12-21')).toBe('2026-12-21'); // Monday
    expect(weekStart('2026-12-27')).toBe('2026-12-21'); // Sunday
  });
});

describe('ptwFromSheet', () => {
  it('rebuilds a permit from the supplement sheet rows', () => {
    const form = { 'EXPIRATION TIME': '11:00 AM', 'SECURED AREA': 'COMPLETED', 'Section Name': 'a' };
    const permit = ptwFromSheet([
      { ...form, DUTY: 'RESCUE', 'NAME & COMPANY': 'Ann Lee', SIGNATURE: 'url', 'TIME STAMP': '07:48 AM' },
      { ...form, 'O2 (19.5% - 23.5%)': '20.9', 'LEL (10%-20%)': '0', 'CO (35PPM - 200PPM)': 'NA', 'TESTING TIME': '09:14 AM' },
      { ...form, 'NAME OF ENTRANT': 'Bo Ray', 'ENTRY TIME': '09:19 AM', 'EXIT TIME': '10:01 AM' },
    ]);
    const { sections, signoffs } = ptwDetail(permit);
    expect(permit.expiration_time).toBe('11:00 AM');
    expect(sections.map((s) => s.title)).toEqual(['PERMIT CONDITIONS · 1', 'GAS READINGS · 1', 'ENTRY LOG · 1']);
    expect(sections[1].items[0].note).toBe('O2 20.9 · LEL 0 · CO NA');
    expect(signoffs).toEqual([{ name: 'A. LEE', role: 'RESCUE', meta: '07:48 AM', status: 'SIGNED' }]);
  });
});
