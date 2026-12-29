import { checkInPlace, kindWords, yourWords } from './sent';

describe('what technicians send, in plain words', () => {
  it('names each kind', () => {
    expect(kindWords('HELP', 'SAFETY_ISSUE')).toBe('Call for help: safety issue');
    expect(kindWords('HELP', 'OTHER')).toBe('Call for help');
    expect(kindWords('MESSAGE')).toBe('Message');
    expect(kindWords('CHECK_IN')).toBe('On-call check-in');
    expect(kindWords('HOME_ADDRESS')).toBe('New home address');
    expect(kindWords('LOCATION_ACCESS')).toBe('Location access');
  });

  it('reads the place out of a check-in', () => {
    expect(checkInPlace('On-call check-in at 32.78,-96.8 (inside the area)')).toEqual({ text: 'Checked in, inside the area of the shift', lat: 32.78, lng: -96.8 });
    expect(checkInPlace('On-call check-in at 32,-96 (outside the area)')).toEqual({ text: 'Checked in, outside the area of the shift', lat: 32, lng: -96 });
    expect(checkInPlace('On-call check-in at 32.78,-96.8')).toEqual({ text: 'Checked in', lat: 32.78, lng: -96.8 });
    expect(checkInPlace('On-call check-in at ?,?')).toEqual({ text: 'Checked in, without a location', lat: null, lng: null });
  });

  it('says to the technician which message an answer is about', () => {
    expect(yourWords({ kind: 'HELP', subject: null, jobCode: 'WO-100' })).toBe('your call for help on WO-100');
    expect(yourWords({ kind: 'MESSAGE', subject: 'Gate code', jobCode: 'WO-100' })).toBe('your message "Gate code" about WO-100');
    expect(yourWords({ kind: 'MESSAGE', subject: null, jobCode: null })).toBe('your message');
    expect(yourWords({ kind: 'CHECK_IN', subject: null, jobCode: null })).toBe('your on-call check-in');
  });
});
