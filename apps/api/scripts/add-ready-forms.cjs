/**
 * Puts the five ready-made safety forms (ready-forms.cjs) in the database as drafts, so an admin can read, change and
 * publish them under Safety → Form templates. Nothing reaches the phones here.
 *
 * Only adds a form whose code is not there yet: one that was edited, published or archived is never touched. Safe to
 * run twice.
 *
 *   node scripts/add-ready-forms.cjs
 */
const { runStep } = require('./data-step.cjs');
const { READY_FORMS } = require('./ready-forms.cjs');

async function run(prisma) {
  const { count } = await prisma.safetyForm.createMany({
    data: READY_FORMS.map(({ code, title, sections }) => ({ code, title, status: 'DRAFT', definition: sections })),
    skipDuplicates: true,
  });
  return { added: count, alreadyThere: READY_FORMS.length - count };
}

if (require.main === module) runStep('ready-forms', run);

module.exports = { run };
