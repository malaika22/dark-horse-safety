// Lint gate: fails only when an app has more eslint errors than the ceiling in lint-ceiling.json.
// Never fixes files. Run from anywhere: node scripts/lint-ceiling.cjs
const path = require('path');
const { ESLint } = require('eslint');
const ceilings = require('./lint-ceiling.json');

const targets = {
  api: '{src,apps,libs,test}/**/*.ts', // same files as the API lint script
  dashboard: '.',
};

// Formatting is left out: thousands of old prettier errors would hide a new real one,
// and that count moves with line endings and the prettier version.
const isCounted = (message) => message.severity === 2 && message.ruleId !== 'prettier/prettier';

async function main() {
  for (const [app, pattern] of Object.entries(targets)) {
    const ceiling = ceilings[app];
    if (!Number.isInteger(ceiling)) throw new Error(`No ceiling for "${app}" in lint-ceiling.json`);

    const eslint = new ESLint({ cwd: path.join(__dirname, '..', 'apps', app) });
    const errors = (await eslint.lintFiles(pattern)).flatMap((file) => file.messages).filter(isCounted);
    console.log(`${app}: ${errors.length} lint errors, ceiling ${ceiling}`);

    if (errors.length > ceiling) {
      process.exitCode = 1;
      const byRule = {};
      for (const { ruleId } of errors) byRule[ruleId] = (byRule[ruleId] || 0) + 1;
      console.log(`  FAILED: ${errors.length - ceiling} too many. Errors by rule:`, byRule);
      console.log(`  To find the new ones, run "npx eslint <files you changed>" inside apps/${app}.`);
    } else if (errors.length < ceiling) {
      console.log(`  Fewer than before: set "${app}" to ${errors.length} in scripts/lint-ceiling.json to keep it that way.`);
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
