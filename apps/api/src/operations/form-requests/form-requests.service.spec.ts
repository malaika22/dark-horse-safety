import { historyForDisplay } from './form-requests.service';
import { isWorkStopped, readHistory } from './request-history';

// The steps themselves run in test/review.spec.ts and test/notices.spec.ts, on a database.
describe('the history of a request for an extra form', () => {
  it('is oldest first, and an old row without a real time stays at the end', () => {
    const out = historyForDisplay([
      { when: 'NOW', text: 'old dashboard row' },
      { when: '2026-12-02T15:00:00.000Z', text: 'later', url: '/uploads/x.jpg' },
      { when: '2026-12-01T15:00:00.000Z', text: 'first' },
    ]);
    expect(out.map((entry) => entry.text)).toEqual(['first', 'later', 'old dashboard row']);
    expect(out[1].url).toBe('/uploads/x.jpg');
    expect(out[2].when).toBeNull();
  });

  it('says that work stopped only when the technician picked it', () => {
    expect(isWorkStopped([{ when: 'x', text: 'Requested by A B — WORK STOPPED: gas' }])).toBe(true);
    expect(isWorkStopped([{ when: 'x', text: 'Requested by A B: need a permit' }])).toBe(false);
  });

  it('gives the phone the files, the questions with their answers, and the decision', () => {
    const line = (when: string, text: string, url?: string) => ({ when, text, ...(url && { url }) });
    const read = readHistory([
      line('1', 'Requested by A B: need a permit'),
      line('1', 'Photo attached', '/x/plan.pdf'),
      line('1', 'Photo attached', '/x/site.jpg'),
      line('2', 'More info requested by L. O: Which one: east or west?'),
      line('3', 'Technician replied: The west one (attachment saved)', '/x/west.jpg'),
      line('4', 'More info requested by L. O: How deep?'),
      line('5', 'Approved by L. O: Hot Work: Permit added to WO-000009. Note: Before entry: now'),
    ]);
    expect(read).toEqual({
      attachments: [{ kind: 'DOCUMENT', url: '/x/plan.pdf', at: '1' }, { kind: 'PHOTO', url: '/x/site.jpg', at: '1' }],
      questions: [
        { text: 'Which one: east or west?', by: 'L. O', at: '2', answer: { text: 'The west one', at: '3', attachmentUrl: '/x/west.jpg' } },
        { text: 'How deep?', by: 'L. O', at: '4', answer: null },
      ],
      decision: { result: 'APPROVED', by: 'L. O', at: '5', note: 'Before entry: now' },
    });
    expect(readHistory([line('1', 'Approved by L. O: Permit added to WO-1')]).decision).toMatchObject({ note: null });
    expect(readHistory([line('1', 'Denied by L. O: The JSA covers it')]).decision).toEqual({ result: 'DENIED', by: 'L. O', at: '1', note: 'The JSA covers it' });
    expect(readHistory(null)).toEqual({ attachments: [], questions: [], decision: null });
  });
});
