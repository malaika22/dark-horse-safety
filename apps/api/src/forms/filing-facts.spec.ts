import type { PrismaService } from '../prisma/prisma.service';
import { filingIn, filingOnRecord, isFilingFact, isFilingName, isNeverShown, placeOf, type Filing } from './filing-facts';

const filing: Filing = { by: 'Alex Example', day: '2026-02-03', time: '07:06 AM', place: { lat: 31.5, lng: -102.25 } };
const fact = (question: string, value: string) => isFilingFact(question, value, filing);

describe('what the form system wrote by itself', () => {
  it('is no answer when it says what the top of the form says', () => {
    expect(fact('EMPLOYEE NAME', 'ALEX  EXAMPLE')).toBe(true);
    expect(fact('SUBMITTER NAME', 'Alex Example')).toBe(true);
    expect(fact('DATE', '02/03/2026')).toBe(true);
    expect(fact('SUBMISSION DATE', '2026-02-03T00:00:00')).toBe(true);
    expect(fact('TIME', '7:06 AM')).toBe(true);
    expect(fact('SUBMITTION LOCATION', '31.500001,-102.25')).toBe(true);
    expect(fact('COORDINATES', '31.5, -102.25')).toBe(true);
    expect(fact('LOCATION', 'Location Not Found')).toBe(true);
  });

  it('stays an answer when it says something else', () => {
    expect(fact('EMPLOYEE NAME', 'Sam Example')).toBe(false);
    expect(fact('DATE', '02/01/2026')).toBe(false);
    expect(fact('TIME', '09:00 AM')).toBe(false);
    expect(fact('LOCATION', 'Example yard')).toBe(false);
    expect(fact('LOCATION', '32.5, -102.25')).toBe(false);
    // With nothing at the top to say it, it is kept too.
    expect(isFilingFact('EMPLOYEE NAME', 'Alex Example', {})).toBe(false);
  });

  it('never takes the questions people answer', () => {
    for (const question of ['INSPECTION DATE', 'DATE OF SERVICE - START', 'COMPANY NAME', 'WORK NUMBER', 'TESTING TIME', 'EMPLOYEE AUDITED', 'constructor'])
      expect(fact(question, 'Alex Example')).toBe(false);
    // Typed on a form that asks them, for a filing without a job.
    expect([fact('COMPANY NAME', 'Example Energy'), fact('WORK NUMBER', '12345'), fact('CLIENT NAME (IF APPLICABLE)', 'Example Energy')]).toEqual([false, false, false]);
    // A blank DATE was left blank; a blank SUBMISSION DATE was nobody's to fill in.
    expect(fact('DATE', '')).toBe(false);
    expect(fact('SUBMISSION DATE', '')).toBe(true);
  });

  it('shows the logo, the number, the page and the hidden ids nowhere', () => {
    for (const question of ['Logo', 'SUBMISSION ID', 'Page', 'Company ID [hidden]', 'Item ID [hidden]', 'Section Name']) {
      expect(fact(question, 'anything')).toBe(true);
      expect(isNeverShown(question)).toBe(true);
    }
    expect(isNeverShown('EMPLOYEE NAME')).toBe(false);
    expect([isFilingName('EMPLOYEE NAME'), isFilingName('DATE')]).toEqual([true, false]);
  });
});

describe('when and where a form was sent', () => {
  it('reads it from the form', () => {
    expect(filingIn([null, { DATE: '02/03/2026', TIME: '07:06 AM', LOCATION: '31.5,-102.25' }])).toEqual({ time: '07:06 AM', place: { lat: 31.5, lng: -102.25 } });
    expect(filingIn([{ TIME: '07:06 AM', LOCATION: 'Example yard' }])).toEqual({ time: null, place: null });
    expect(filingIn([{ COORDINATES: '31.5, -102.25', 'SUBMISSION TIME': '07:06 AM' }])).toEqual({ time: '07:06 AM', place: { lat: 31.5, lng: -102.25 } });
  });

  it('reads it from the list of filings, and says nothing when a short number is on two forms of that day', async () => {
    const row = { day: '2026-02-03', time: '07:06 AM', lat: '31.5', lng: '-102.25' };
    const read = (number: string, rows: object[]) => filingOnRecord({ $queryRaw: () => Promise.resolve(rows) } as unknown as PrismaService, number, '2026-02-03');
    const found = { day: '2026-02-03', time: '07:06 AM', place: { lat: 31.5, lng: -102.25 } };
    expect(await read('2099 1-JSA', [row])).toEqual(found);
    expect(await read('00013', [row, { ...row, day: '2025-01-01', time: '09:00 AM' }])).toEqual(found);
    expect(await read('00013', [row, { ...row, time: '09:00 AM' }])).toEqual({ time: null, place: null });
    expect(await read('2099 2-JSA', [])).toEqual({ time: null, place: null });
  });
});

describe('placeOf', () => {
  it('reads a point, and says none for an empty or zero one', () => {
    expect(placeOf('31.434921', '-101.420647')).toEqual({ lat: 31.434921, lng: -101.420647 });
    expect(placeOf('', undefined)).toBeNull();
    expect(placeOf(0, 0)).toBeNull();
    expect(placeOf('north', '-101.4')).toBeNull();
  });
});
