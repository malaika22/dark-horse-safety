import { countChoices } from './list-choices.util';

describe('the numbers next to the filter choices of a list', () => {
  const rows = [
    { main: true, phone: true, customers: ['Acme', 'Beta'] },
    { main: true, phone: false, customers: ['Acme', 'acme'] },
    { main: false, phone: false, customers: ['Beta'] },
  ];
  const count = (asked: Partial<Record<'main' | 'phone' | 'customer', string>>) => {
    const { all, choices } = countChoices(rows, asked, {
      main: (row) => [{ value: String(row.main), label: '' }],
      phone: (row) => [{ value: String(row.phone), label: '' }],
      customer: (row) => row.customers.map((value) => ({ value, label: value })),
    }, ['main', 'phone']);
    const n = (list: Array<{ value: string; n: number }>) => Object.fromEntries(list.map((choice) => [choice.value.toLowerCase(), choice.n]));
    return { all, main: n(choices.main), phone: n(choices.phone), customer: n(choices.customer) };
  };

  it('counts a row once per choice, under every customer it has', () => {
    expect(count({})).toEqual({ all: 3, main: { true: 2, false: 1 }, phone: { true: 1, false: 2 }, customer: { acme: 2, beta: 2 } });
  });

  it('a filter narrows the other choices, not its own; the figures on top do not narrow "all"', () => {
    expect(count({ customer: 'ACME' })).toEqual({ all: 2, main: { true: 2 }, phone: { true: 1, false: 1 }, customer: { acme: 2, beta: 2 } });
    expect(count({ main: 'true', phone: 'false' })).toEqual({ all: 3, main: { true: 1, false: 1 }, phone: { true: 1, false: 1 }, customer: { acme: 1 } });
  });
});
