/**
 * Puts the ten forms of the app's design (field-forms.cjs) in the database once, as drafts, so an admin can read, change
 * and publish them under Safety → Form templates. A form whose code is there already is never touched. Safe to run twice.
 *
 *   node scripts/add-field-forms.cjs
 */
const { runStep } = require('./data-step.cjs');
const { FIELD_FORMS } = require('./field-forms.cjs');

async function run(prisma) {
  const { count } = await prisma.safetyForm.createMany({
    data: FIELD_FORMS.map(({ code, title, sections }) => ({ code, title, status: 'DRAFT', definition: sections })),
    skipDuplicates: true,
  });
  return { added: count, alreadyThere: FIELD_FORMS.length - count };
}

if (require.main === module) runStep('field-forms', run);

module.exports = { run };
