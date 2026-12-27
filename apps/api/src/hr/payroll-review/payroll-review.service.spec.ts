import { csvCell, shortName } from './payroll-review.service';

describe('shortName', () => {
  it('reads payroll names as "LAST, FIRST"', () => {
    expect(shortName('Michael', 'Avery', 'AVERY, MICHAEL')).toBe('M. AVERY');
    expect(shortName('', '', 'De La Cruz, Ana Maria')).toBe('A. DE LA CRUZ');
  });

  it('keeps "First Last" and first/last names as before', () => {
    expect(shortName('', '', 'John Smith')).toBe('J. SMITH');
    expect(shortName('John', 'Smith', null)).toBe('J. SMITH');
  });
});

describe('csvCell', () => {
  it('quotes only when needed and doubles quotes', () => {
    expect(csvCell('PAY-0001')).toBe('PAY-0001');
    expect(csvCell('A. "AJ" SMITH')).toBe('"A. ""AJ"" SMITH"');
    expect(csvCell('X, Y')).toBe('"X, Y"');
    expect(csvCell(null)).toBe('');
  });
});
