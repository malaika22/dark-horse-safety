import { recordTable, relatedRecords } from './safety-live.sync';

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
