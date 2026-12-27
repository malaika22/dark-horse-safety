// eslint-disable-next-line @typescript-eslint/no-require-imports
const { fromLines, exportedTwice } = require('../scripts/v8-steps/eod.cjs');

describe('v8 eod step', () => {
  it('reads upper-case and title-case form headers alike', () => {
    const upper = fromLines([
      { fields: { 'SUBMISSION TIME': '06:34 PM', 'END OF DAY NOTES / FOLLOW-UP': 'Quote due', 'NEXT ACTION / HANDOFF TO OPERATIONS': 'Send quote', 'ACTIVITY TYPE': 'Visit', 'CUSTOMER / COMPANY': 'Acme', 'OUTCOME / OPPORTUNITY IDENTIFIED': 'Needs H2S' } },
      { fields: { 'ACTIVITY TYPE': 'Office / Admin' } },
    ]);
    expect(upper.time).toBe('18:34');
    expect(upper.next).toBe('Send quote');
    expect(upper.notes).toBe('Quote due');
    expect(upper.summaries).toEqual(['Visit | Acme | Needs H2S', 'Office / Admin']);
    const title = fromLines([{ fields: { 'Submission Time': '12:05 AM', 'Next Action / Handoff to Ops': 'Call back' } }]);
    expect(title.time).toBe('00:05');
    expect(title.next).toBe('Call back');
  });

  it('writes the approval and manager comment the way the detail page reads them', () => {
    const v = fromLines([{ fields: { 'Approval Decision': 'Approved', 'Approved By': 'A. Boss', 'Approval Date': '09/10/2026', 'Manager Comments / Rejection Reason': 'Looks good' } }]);
    const [, comments, , ack] = v.notes.split('\n');
    expect(v.notes.split('\n')[0]).toBe('---COMMENTS---');
    expect(JSON.parse(comments)).toMatchObject({ author: 'A. Boss', at: '2026-09-10T00:00:00.000Z', text: 'Looks good' });
    expect(JSON.parse(ack)).toEqual({ by: 'A. Boss', at: '2026-09-10T00:00:00.000Z', note: null });
    expect(fromLines([{ fields: {} }]).notes).toBeNull();
  });

  it('spots a form exported twice', () => {
    const line = (file: string, summary: string) => ({ file, summary });
    expect(exportedTwice([line('a', 'x'), line('a', 'y'), line('b', 'x'), line('b', 'y')])).toEqual({ files: 2, lines: 2 });
    expect(exportedTwice([line('a', 'x'), line('b', 'y')])).toBeNull();
    expect(exportedTwice([line('a', 'x'), line('a', 'x')])).toBeNull();
  });
});
