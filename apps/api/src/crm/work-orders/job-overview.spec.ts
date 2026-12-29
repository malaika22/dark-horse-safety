import { workNotes } from './job-overview';

const row = (formId: string, day: string | null, text: string | null) => ({ formId, date: day ? new Date(`${day}T00:00:00.000Z`) : null, text });

describe('workNotes', () => {
  it('keeps each text once, from the newest form that has it', () => {
    expect(workNotes([row('old', '2026-01-02', 'AIR ASSIST'), row('new', '2026-01-05', ' Air  assist. '), row('mid', '2026-01-03', 'Hot work on tank 4')])).toEqual([
      { formId: 'new', date: '2026-01-05T00:00:00.000Z', text: 'Air assist.' },
      { formId: 'mid', date: '2026-01-03T00:00:00.000Z', text: 'Hot work on tank 4' },
    ]);
  });

  it('leaves out what is only there to pass the question', () => {
    expect(workNotes(['.', '-', "'-", 'N/A', 'n/a.', 'none', '', '12', null].map((text, i) => row(String(i), '2026-01-02', text)))).toEqual([]);
  });

  it('keeps a text from a form without a date, last', () => {
    expect(workNotes([row('a', null, 'Drill out'), row('b', '2026-01-02', 'Flow back')]).map((note) => note.formId)).toEqual(['b', 'a']);
  });
});
