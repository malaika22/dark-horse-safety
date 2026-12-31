/**
 * Links the client's old quotes to the work orders that came from them, where the records leave no doubt (P6-S14).
 * Run by hand by the owner. It is NOT a data step: never add it to run-data-steps.cjs, it must not run on a deploy.
 *
 *   node scripts/match-quotes.cjs               # lists the pairs, changes nothing
 *   node scripts/match-quotes.cjs --confirm=3   # links them, if the list still has exactly 3 pairs
 *
 * The rule is the quote page's own (src/crm/quotes/quote-data-match.ts, read here from the built API, so the script
 * and the page can never disagree): same customer, an item of the quote charged on the job at the same price (mileage
 * and technician time don't count), the quote matches that one job only and the job that one quote only, and the job
 * is at most 90 days after the quote and the customer's only work order with that item at that price. A pair the
 * office unlinked before is left alone.
 * Per work order only the link and "Matched from data" are written, with a line in both histories; the quote, its
 * status and every amount stay as they are. A second run finds nothing left to link. The office can unlink any pair.
 */
const money = (n) => `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const n = (count, one, many) => `${count} ${count === 1 ? one : many}`;

function rule() {
  try {
    return require('../dist/src/crm/quotes/quote-data-match.js');
  } catch {
    throw new Error('The API is not built here, so the matching rule cannot be read. Run "npm run build" in apps/api first.');
  }
}

const pairLine = (pair) =>
  `  Quote ${pair.quoteNumber} -> work order ${pair.code}: ${pair.days === 0 ? 'the same day' : `${n(pair.days, 'day', 'days')} after the quote`}. Both have ` +
  pair.shared.map((item) => `${item.item} at ${money(item.price)} (${n(item.jobsAtPrice, 'work order', 'work orders')} of all customers have it at that price)`).join(' and ') +
  ', and this customer has it on no other work order.';

/** `confirm`: the number of pairs the owner read; undefined lists only. Returns the counts, the pairs and how many were linked. */
async function run(prisma, { confirm, log = console.log, matching = rule() } = {}) {
  const { counts, pairs } = await matching.dataMatches(prisma);
  log('Old quotes and the work orders that came from them');
  log('');
  log(`${n(counts.quotes, 'quote', 'quotes')} on file.`);
  log(`  ${counts.drafts} drafts and ${counts.withWorkOrder} that already have a work order: not looked at.`);
  log(`  ${counts.noMatch} have no work order with the same item at the same price: nothing to link.`);
  log(`  ${counts.severalJobs} match several work orders: left for the office to decide.`);
  log(`  ${counts.oneJob} match one work order only. Of these:`);
  log(`    ${counts.jobSharedWithOtherQuote} share that work order with another quote: left for the office.`);
  log(`    ${counts.refusedBefore} were unlinked by the office before: left alone.`);
  log(`    ${counts.tooLate} have the work order more than ${matching.DATA_MATCH_DAYS} days after the quote: left for the office.`);
  log(`    ${counts.usualForCustomer} have an item the customer was charged on other work orders too: left for the office.`);
  log(`    ${counts.safe} are safe to link.`);
  log('');
  if (!pairs.length) {
    log('Nothing to link. Nothing was changed.');
    return { counts, pairs, linked: 0 };
  }
  log(`Safe to link (${pairs.length}):`);
  for (const pair of pairs) log(pairLine(pair));
  log('');
  if (confirm === undefined) {
    log('Nothing was changed. To link these, run:');
    log(`  node scripts/match-quotes.cjs --confirm=${pairs.length}`);
    return { counts, pairs, linked: 0 };
  }
  if (confirm !== pairs.length) {
    log(`Nothing was changed: you confirmed ${confirm}, but the list above has ${pairs.length}. Read it again, then run:`);
    log(`  node scripts/match-quotes.cjs --confirm=${pairs.length}`);
    return { counts, pairs, linked: 0 };
  }
  const linked = await matching.linkDataMatches(prisma, pairs);
  log(`Linked ${linked.length} of ${pairs.length}. Each shows "Matched from data" on the quote and on the work order, and can be unlinked there.`);
  if (linked.length < pairs.length) log('The others were changed by someone while this ran, so they were left as they are.');
  return { counts, pairs, linked: linked.length };
}

async function main() {
  const arg = process.argv.slice(2);
  const flag = arg.find((a) => a.startsWith('--confirm'));
  const confirm = flag === undefined ? undefined : Number(flag.split('=')[1]);
  if (arg.some((a) => a !== flag) || (flag !== undefined && !Number.isInteger(confirm))) {
    console.error('Use: node scripts/match-quotes.cjs   or   node scripts/match-quotes.cjs --confirm=<number of pairs listed>');
    process.exitCode = 1;
    return;
  }
  const matching = rule();
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient({ log: [] });
  try {
    await run(prisma, { confirm, matching });
  } catch (error) {
    // A database error can quote a row or the address, so only its code is shown.
    console.error(`Stopped, nothing was changed: database error ${error?.meta?.code ?? error?.code ?? error?.name ?? 'unknown'}`);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) main().catch((error) => { console.error(error.message); process.exitCode = 1; });

module.exports = { run };
