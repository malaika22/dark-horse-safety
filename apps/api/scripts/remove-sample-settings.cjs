/**
 * Remove the sample settings rows the API used to write on first boot.
 *
 * Only exact sample rows go (matched by code plus name or email), so anything
 * created in the app stays. Safe to run more than once.
 *
 *   node scripts/remove-sample-settings.cjs           # show what would go
 *   node scripts/remove-sample-settings.cjs --apply   # delete it
 */
const { PrismaClient } = require('@prisma/client');

const USERS = [
  ['AU-01', 'rcrawford@dhs.com'], ['AU-02', 'jmartinez@dhs.com'], ['AU-03', 'twhitlock@dhs.com'],
  ['AU-04', 'acook@dhs.com'], ['AU-05', 'mellis@dhs.com'], ['AU-06', 'snguyen@dhs.com'],
  ['AU-07', 'jtran@dhs.com'], ['AU-08', 'kmills@dhs.com'], ['AU-09', 'dreed@dhs.com'],
  ['AU-10', 'kosei@dhs.com'], ['AU-11', 'chollis@dhs.com'], ['AU-12', 'pgrant@dhs.com'],
  ['AU-13', 'alovelace@dhs.com'], ['AU-14', 'lnguyen@dhs.com'], ['AU-15', 'rhall@dhs.com'],
];
const TEAMS = [
  ['TM-01', 'CREW A'], ['TM-02', 'CREW B'], ['TM-03', 'CREW C'], ['TM-04', 'DISPATCH'],
  ['TM-05', 'HR TEAM'], ['TM-06', 'BILLING'], ['TM-07', 'FLEET SHOP'], ['TM-08', 'SAFETY'],
];
const OVERRIDES = ['OV-0142-GEO', 'OV-0142-PTW', 'OV-0088-RATE', 'OV-0138-MSA', 'OV-0135-CERT'];
const DEVICES = ['DEV-0712', 'DEV-0203', 'DEV-0510', 'DEV-1514', 'DEV-1209', 'DEV-0808', 'DEV-0911', 'DEV-1118', 'DEV-1042', 'DEV-1004', 'DEV-1006'];
// Made-up company details from the old default profile; real values typed in Settings are left alone.
const PROFILE = {
  establishmentName: 'DARK HORSE DISPLAY - MIDLAND YARD',
  streetAddress: '2901 W INDUSTRIAL AVE',
  cityStateZip: 'MIDLAND - TX - 79701',
  phone: '(432) 555-0100',
  ein: '****-4721',
  annualAverageEmployees: '15 - CALCULATED FROM HR',
  companyExecutive: 'R. CRAWFORD - CEO',
  recordkeepingContact: 'D. REED - SAFETY',
};

async function main() {
  const apply = process.argv.includes('--apply');
  const prisma = new PrismaClient();
  try {
    const where = {
      accessUser: { OR: USERS.map(([code, email]) => ({ code, email })) },
      accessTeam: { OR: TEAMS.map(([code, name]) => ({ code, name })) },
      // Events the app writes are labelled NOW; every other label came from the sample list.
      accessAuditEvent: { timeLabel: { not: 'NOW' } },
      ruleOverride: { code: { in: OVERRIDES } },
      // Queue items, sync incidents and device history cascade with the device.
      fieldDevice: { code: { in: DEVICES } },
      // The Form Submissions screen now reads the real filings; this table only ever held samples.
      formSubmission: {},
    };
    const counts = {};
    for (const [table, filter] of Object.entries(where)) counts[table] = await prisma[table].count({ where: filter });
    const profile = await prisma.companyProfile.findUnique({ where: { id: 'default' } });
    const blank = {};
    for (const [field, sample] of Object.entries(PROFILE)) if (profile && profile[field] === sample) blank[field] = '';
    counts.companyProfileFields = Object.keys(blank).length;
    console.log(apply ? 'Removing:' : 'Would remove (run with --apply):', counts);
    if (!apply) return;
    await prisma.$transaction([
      ...Object.entries(where).map(([table, filter]) => prisma[table].deleteMany({ where: filter })),
      ...(Object.keys(blank).length ? [prisma.companyProfile.update({ where: { id: 'default' }, data: blank })] : []),
    ]);
    console.log('Done.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
