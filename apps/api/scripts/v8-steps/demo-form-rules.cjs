/**
 * The 8 Settings "required form rules" (CHEVRON GPS PACKET, H2S STANDBY, …) came from our own demo seed
 * (src/settings/forms.defaults.ts), not from the client's zips, yet mobile used them to require forms on work orders.
 * Soft-archives exactly those seeded rows (active and window = 'ARCHIVED'; the table has no archivedAt). Rows the admin
 * made or changed in the app are left alone. Idempotent; deletes nothing. `run(prisma)` returns counts.
 */
const DEMO_RULES = [
  ['CONFINED SPACE ENTRY', 'JOB TYPE · CONFINED SPACE', 'JSA, PTW, AIR QUALITY, ASSET INSPECT'],
  ['H2S STANDBY', 'JOB TYPE · H2S STANDBY', 'JSA, AIR QUALITY, BBS'],
  ['CHEVRON GPS PACKET', 'CUSTOMER · CHEVRON', 'SALES TICKET, JSA, PTW, AQR'],
  ['RIG MOVE', 'JOB TYPE · RIG INSPECTION', 'RIG INSPECTION, FIRE EXTINGUISHER'],
  ['EQUIPMENT RENTAL', 'SERVICE · RENTAL', 'RENTAL EQUIPMENT REPORT'],
  ['ANY INCIDENT', 'TRIGGER · INCIDENT REPORTED', 'INCIDENT INVESTIGATION'],
  ['VENDOR PURCHASE > $1,000', 'PURCHASE OVER THRESHOLD', 'VENDOR PO + APPROVAL'],
  ['CUSTOMER-OWNED EQUIPMENT', 'EQUIPMENT · CUSTOMER-OWNED', 'CUSTOMER OWNED EQUIP INSPECTION'],
];

async function run(prisma) {
  let demoFormRulesArchived = 0;
  for (const [name, appliesTo, forms] of DEMO_RULES) {
    demoFormRulesArchived += await prisma.$executeRaw`
      UPDATE "SettingsFormRule" SET active = 'ARCHIVED', "window" = 'ARCHIVED'
      WHERE name = ${name} AND "appliesTo" = ${appliesTo} AND forms = ${forms} AND active <> 'ARCHIVED'`;
  }
  return { demoFormRulesArchived };
}

module.exports = { run };
