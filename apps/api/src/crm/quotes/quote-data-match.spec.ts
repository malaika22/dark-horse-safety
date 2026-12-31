import { readFileSync } from 'fs';
import { join } from 'path';
import { bothWays } from './quote-data-match';

const pair = (quoteId: string, jobId: string) => ({ quoteId, jobId });

describe('pairs the data may link by itself', () => {
  it('keeps a pair only when the quote has one job and the job has one quote', () => {
    const matches = [
      pair('alone', 'its job'),
      // One quote, two jobs: which one came from it?
      pair('two jobs', 'first'),
      pair('two jobs', 'second'),
      // Two quotes, one job: which one was it for? The first quote has no other job, and still gets none.
      pair('one of two', 'shared'),
      pair('other of two', 'shared'),
      // A chain: the last quote has one job, but that job has two quotes.
      pair('chain a', 'chain job 1'),
      pair('chain a', 'chain job 2'),
      pair('chain b', 'chain job 2'),
    ];
    expect(bothWays(matches)).toEqual([pair('alone', 'its job')]);
    expect(bothWays([])).toEqual([]);
  });

  it('is the one copy of the rule: the script reads it from the built API and never runs by itself', () => {
    const scripts = join(__dirname, '../../../scripts');
    const script = readFileSync(join(scripts, 'match-quotes.cjs'), 'utf8');
    expect(script).toContain(
      "require('../dist/src/crm/quotes/quote-data-match.js')",
    );
    for (const word of ['matchJob', 'itemKey', 'serviceDate', 'unit_price'])
      expect(script).not.toContain(word);
    expect(
      readFileSync(join(scripts, 'run-data-steps.cjs'), 'utf8'),
    ).not.toContain('match-quotes');
  });
});
