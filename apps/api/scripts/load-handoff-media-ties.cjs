/**
 * Load the photo ties for records other than work orders (fleet assets, incidents,
 * BBS observations, audits, job-site reports, equipment inspections, time-off,
 * cash sales and other non-WO seed records).
 *
 * Source: media_index/media_by_seed_record.compact.json.gz, built from the handoff's
 * 187 MB media_by_seed_record.json with restricted files and training rosters left out
 * (roster photos can't be matched to one trainee, so the handoff says not to show them
 * per person). Shape: { labels: [[form, column, kind, tie]], tables: { table: { id: [["<id>.jpg", labelIndex]] } } }.
 *
 * Each record becomes one HandoffRecord: dataset "media_record", recordKey "<table>|<id>",
 * payload { labels, photos } with only the labels that record uses. The API turns
 * media/<file> into its R2 URL (see GET /media/record). Idempotent (skipDuplicates).
 *
 *   node scripts/load-handoff-media-ties.cjs
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { PrismaClient } = require('@prisma/client');

const FILE = path.join('media_index', 'media_by_seed_record.compact.json.gz');

function mediaFile() {
  return [
    process.env.DHS_HANDOFF_DIR,
    path.join(__dirname, '..', 'data', 'handoff'),
  ]
    .filter(Boolean)
    .map((dir) => path.join(dir, FILE))
    .find((file) => fs.existsSync(file));
}

/** Writes the ties (skipDuplicates); compact-handoff-records.cjs reuses this. */
async function loadMediaTies(prisma, file) {
  const { labels, tables } = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
  let rows = [];
  let total = 0;
  const flush = async () => {
    for (let i = 0; i < rows.length; i += 50) {
      await prisma.handoffRecord.createMany({ data: rows.slice(i, i + 50), skipDuplicates: true });
    }
    rows = [];
  };
  for (const [table, byId] of Object.entries(tables)) {
    for (const [id, items] of Object.entries(byId)) {
      const used = [...new Set(items.map(([, label]) => label))];
      const local = new Map(used.map((label, index) => [label, index]));
      rows.push({
        dataset: 'media_record',
        recordKey: `${table}|${id}`,
        payload: { labels: used.map((label) => labels[label]), photos: items.map(([name, label]) => [name, local.get(label)]) },
      });
      total++;
      if (rows.length >= 400) await flush();
    }
    console.log(`${table}: ${Object.keys(byId).length} records`);
  }
  await flush();
  console.log(`Media ties checked: ${total} records`);
  return total;
}

async function main() {
  const file = mediaFile();
  if (!file) {
    console.error(`${FILE} not found. Set DHS_HANDOFF_DIR.`);
    process.exitCode = 1;
    return;
  }
  const prisma = new PrismaClient();
  try {
    await loadMediaTies(prisma, file);
  } catch (error) {
    console.error('Media tie load failed', error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}
if (require.main === module) main();

module.exports = { mediaFile, loadMediaTies };
