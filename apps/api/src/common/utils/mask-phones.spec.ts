import { maskAnswer, maskContact, maskPhones } from './mask-phones';

describe('phone numbers in form answers', () => {
  it('masks every way a phone is typed, keeping the last 4', () => {
    for (const typed of [
      '432-555-0100',
      '(432) 555-0100',
      '(432)-555-0100',
      '+1 (432) 555-0100',
      '1-432-555-0100',
      '432.555.0100',
      '432 555 0100',
      '4325550100',
    ])
      for (const label of ['COMMENTS', 'NEAREST HOSPITAL'])
        expect(maskAnswer(label, `J. DOE ${typed} OR 911`)).toBe(
          'J. DOE •••• 0100 OR 911',
        );
  });

  it('reads 7 digits as a phone only where a contact is asked for', () => {
    expect(maskAnswer('CONTACT', 'J. DOE 555-0100')).toBe('J. DOE •••• 0100');
    expect(maskAnswer('COMMENTS', 'TUBE 555-0100')).toBe('TUBE 555-0100');
    expect(maskContact('432-555-0100 911')).toBe('•••• 0100 911');
    expect(maskAnswer('EMS', '911')).toBe('911');
  });

  it('leaves other numbers alone', () => {
    for (const [label, value] of [
      ['SPACE / TANK', '4325550100'],
      ['MONITOR MAKE / MODEL / SERIAL', 'QUAD 123-4567890'],
      ['FIRE EXTINGUISHERS', '20LB · 4325550100'],
      ['JSA DOCUMENT #', '2099 60000214-JSA'],
      ['SUBMISSION NUMBER', '2099600002'],
      ['GPS', '31.1234567,-101.1234567'],
      ['LOCATION', '31.1234567,-101.1234567'],
      ['VALID UNTIL', '08/11/2023 · 08:30 PM'],
      ['WORK ORDER', '28000431'],
      ['CO', '20.9 · 0 · 35 · 200'],
      ['TECHNICIAN SIGNATURE', 'https://www.gocanvas.com/values/13800000001'],
    ])
      expect(maskAnswer(label, value)).toBe(value);
    expect(maskPhones('Ma218-915860 Bw gas alert')).toBe(
      'Ma218-915860 Bw gas alert',
    );
    // Written the way only a phone is, it is masked even next to a serial number.
    expect(maskAnswer('SPACE / TANK', 'TANK (432) 555-0100')).toBe(
      'TANK •••• 0100',
    );
  });
});
