import { linkedFirst, readCallLog, sameCompany, sameDay, type ActivityLine } from './sales-activity-overview';

const line = (id: string, over: Partial<ActivityLine> = {}): ActivityLine => ({
  id, type: 'VISIT', subject: null, outcome: null, notes: null, activityAt: new Date('2026-05-12T17:00:00Z'), customerId: null,
  company: 'Acme Tools', contact: null, rep: 'PAT EXAMPLE', repName: 'Pat Example', channel: null, nextAction: null, of5: true, ...over,
});
const ids = (lines: ActivityLine[]) => lines.map(({ id }) => id);

describe("the client's call log", () => {
  it('reads where the form was filled in and which scale the score is on', () => {
    const log = readCallLog({ form_name: 'CALL LOG', submission_number: ' 26-1 ', call_type_raw: 'TEXT', location_raw: '31.5, -102.25', fields: { 'POTENTIAL OPPORTUNITY': '3', NOTES: ' ' } });
    expect(log).toEqual({ name: 'CALL LOG', number: '26-1', channel: 'TEXT', potentialOf5: true, sheetNote: null, gps: { lat: 31.5, lng: -102.25 } });
  });

  it('takes a typed place for a place, not for a position', () => {
    expect(readCallLog({ location_raw: 'Main yard' })).toMatchObject({ gps: null, potentialOf5: false });
    expect(readCallLog(null).number).toBeNull();
  });
});

describe('quotes and jobs after', () => {
  it('start with the linked quote and its jobs, whatever their day, and hold each once', () => {
    const rows = (...names: string[]) => names.map((id) => ({ id }));
    expect(linkedFirst(rows('earlier', 'later'), rows('first', 'later', 'last'))).toEqual(rows('earlier', 'later', 'first', 'last'));
    expect(linkedFirst([], rows('first'))).toEqual(rows('first'));
  });
});

describe('other activities', () => {
  const self = line('self');
  const linked = line('linked', { customerId: 'c1', company: 'ACME TOOLS LLC' });
  const typed = line('typed', { company: 'acme tools, llc' });
  const other = line('other', { company: 'Bolt' });

  it('are of the same company by the link, else by the typed name', () => {
    expect(ids(sameCompany(self, 'c1', [self, linked, typed, other]))).toEqual(['linked', 'typed']);
    // Without a customer, an activity that belongs to one is not guessed at.
    expect(ids(sameCompany(self, null, [self, linked, typed, other]))).toEqual(['typed']);
  });

  it('are never matched on a missing company', () => {
    expect(sameCompany(line('self', { company: null }), null, [line('a', { company: null })])).toEqual([]);
  });

  it('of the same rep and Texas day leave out the ones of this company', () => {
    const late = line('late', { company: 'Bolt', activityAt: new Date('2026-05-13T03:00:00Z') });
    const nextDay = line('next', { company: 'Bolt', activityAt: new Date('2026-05-13T06:00:00Z') });
    const someoneElse = line('else', { company: 'Bolt', rep: 'SAM SAMPLE' });
    expect(ids(sameDay(self, [typed], [self, typed, other, late, nextDay, someoneElse]))).toEqual(['other', 'late']);
    expect(sameDay(line('self', { rep: null }), [], [other])).toEqual([]);
  });
});
