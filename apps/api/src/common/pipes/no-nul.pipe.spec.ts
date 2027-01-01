import { BadRequestException } from '@nestjs/common';
import { NoNulPipe } from './no-nul.pipe';

describe('NoNulPipe', () => {
  const pipe = new NoNulPipe();
  it('refuses a null character anywhere in what was sent', () => {
    for (const value of ['a\u0000b', { name: 'a\u0000' }, { rows: [{ note: '\u0000' }] }]) {
      expect(() => pipe.transform(value, { type: 'body' })).toThrow(BadRequestException);
    }
  });
  it('refuses a list where fields belong', () => {
    expect(() => pipe.transform([], { type: 'body', metatype: Object })).toThrow(BadRequestException);
  });
  it('passes everything else on as it came', () => {
    const body = { name: 'O2 meter', rows: [1, null, { note: '' }] };
    expect(pipe.transform(body, { type: 'body' })).toBe(body);
  });
});
