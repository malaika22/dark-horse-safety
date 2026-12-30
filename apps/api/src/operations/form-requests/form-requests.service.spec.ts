import { historyForDisplay, isWorkStopped } from './form-requests.service';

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
});
