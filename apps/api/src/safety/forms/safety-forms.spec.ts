import { maskPhones } from '../../common/utils/mask-phones';
import {
  formatPreviewDate,
  gridDetail,
  permitDetail,
} from './safety-forms.service';

describe('safety forms preview', () => {
  it('keeps the UTC day of date-only values and shows timestamps on their yard day', () => {
    expect(formatPreviewDate(new Date('2026-09-24T00:00:00.000Z'))).toBe(
      'SEP 24, 2026',
    );
    // 02:00 UTC on Sep 25 is still Sep 24 in Texas.
    expect(formatPreviewDate(new Date('2026-09-25T02:00:00.000Z'))).toBe(
      'SEP 24, 2026',
    );
  });

  it('masks phone numbers to their last 4 and leaves other numbers alone', () => {
    expect(maskPhones('4323542512')).toBe('•••• 2512');
    expect(maskPhones('Joe (432) 354-2512 / 911')).toBe('Joe •••• 2512 / 911');
    expect(maskPhones('Ma218-915860 Bw gas alert')).toBe(
      'Ma218-915860 Bw gas alert',
    );
    expect(maskPhones('08:28 AM')).toBe('08:28 AM');
  });

  it("turns a permit's values into answers, lists, signatures and GPS", () => {
    const detail = permitDetail({
      date: '2022-06-02',
      wo_number: '28000431',
      submission_number: '2022 60000214-CSP',
      submission_location: '31.434921,-101.420647',
      purpose_of_entry: 'Cleaning',
      status: null,
      technician_signature: 'http://www.gocanvas.com/values/13896832007',
      personnel: [
        {
          name: 'A B',
          signature: 'http://www.gocanvas.com/values/13891464869',
          time_stamp: '08:28 AM',
        },
      ],
      atmospheric_readings: [{ o2: '20.9', h2s: '0' }],
    });
    expect(detail.fields).toEqual([
      { label: 'PURPOSE OF ENTRY', value: 'Cleaning' },
    ]);
    expect(detail.gps).toBe('31.434921,-101.420647');
    expect(detail.signoffs.map((s) => s.name)).toEqual(['TECHNICIAN']);
    expect([...detail.mediaIds].sort()).toEqual(['13891464869', '13896832007']);
    expect(detail.tables).toEqual([
      {
        title: 'PERSONNEL',
        columns: ['NAME', 'SIGNATURE', 'TIME STAMP'],
        rows: [['A B', 'SIGNED', '08:28 AM']],
      },
      {
        title: 'ATMOSPHERIC READINGS',
        columns: ['O2', 'H2S'],
        rows: [['20.9', '0']],
      },
    ]);
  });

  it('splits a section-per-row permit into its header and its section lines', () => {
    const head = {
      'COMPANY NAME': 'X CO',
      'DARK HORSE SAFETY TECHNICIAN #1': 'https://www.gocanvas.com/values/111',
    };
    const detail = gridDetail([
      {
        source_row: 2,
        fields: {
          ...head,
          'Section Name': 'ENTRY TIME',
          'ENTRY TIME': '08:19 AM',
        },
      },
      {
        source_row: 1,
        fields: {
          ...head,
          'Section Name': 'DUTIES',
          DUTY: 'RESCUE',
          SIGNATURE: 'https://www.gocanvas.com/values/222',
        },
      },
      {
        source_row: 3,
        fields: {
          ...head,
          'Section Name': 'ENTRY TIME',
          'ENTRY TIME': '09:19 AM',
        },
      },
    ]);
    expect(detail.fields).toEqual([{ label: 'COMPANY NAME', value: 'X CO' }]);
    expect(detail.signoffs.map((s) => s.name)).toEqual([
      'DARK HORSE SAFETY TECHNICIAN #1',
    ]);
    expect(detail.tables).toEqual([
      {
        title: 'DUTIES',
        columns: ['DUTY', 'SIGNATURE'],
        rows: [['RESCUE', 'SIGNED']],
      },
      {
        title: 'ENTRY TIME',
        columns: ['ENTRY TIME'],
        rows: [['08:19 AM'], ['09:19 AM']],
      },
    ]);
    expect([...detail.mediaIds].sort()).toEqual(['111', '222']);
  });
});
