/**
 * Load the media ties for records other than work orders (fleet assets, incidents,
 * BBS observations, audits, job-site reports, equipment inspections, time-off,
 * training rosters, non-WO seed records) from media_index/media_by_seed_record.json.
 *
 * Each target becomes one HandoffRecord: dataset "media_record",
 * recordKey "<target_table>|<target_id>", payload [{ storage_key, kind, ... }].
 * Restricted files (media-restricted/) are never loaded. The API turns a storage_key
 * into its R2 URL (see GET /media/record).
 *
 * The full file is 187 MB, too big for git. Without it, the committed
 * media_by_seed_record.without_wo.json (cash sales and sales tickets with no WO) is loaded,
 * which is what runs on every API start.
 *
 *   node --max-old-space-size=4096 scripts/load-handoff-media-ties.cjs
 */
const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

const FULL = 'media_by_seed_record.json';
const WITHOUT_WO = 'media_by_seed_record.without_wo.json';

function mediaFile() {
  const dirs = [
    process.env.DHS_HANDOFF_DIR,
    path.join(__dirname, '..', 'data', 'handoff'),
    'C:\\Users\\laiba.nadeem\\Downloads\\handoff_1761',
    'C:\\Users\\laiba.nadeem\\Downloads\\handoff',
  ].filter(Boolean);
  for (const name of [FULL, WITHOUT_WO]) {
    const dir = dirs.find((d) => fs.existsSync(path.join(d, 'media_index', name)));
    if (dir) return path.join(dir, 'media_index', name);
  }
  return null;
}
const storable = (v) => (typeof v === 'string' ? v.replace(/[^\u0000-\u00FF]/g, '') : Array.isArray(v) ? v.map(storable) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, storable(x)])) : v);

async function main() {
  const file = mediaFile();
  if (!file) {
    console.error(`${FULL} not found. Set DHS_HANDOFF_DIR.`);
    process.exitCode = 1;
    return;
  }
  const prisma = new PrismaClient();
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    let rows = [];
    let total = 0;
    const flush = async () => {
      for (let i = 0; i < rows.length; i += 20) {
        await prisma.handoffRecord.createMany({ data: rows.slice(i, i + 20), skipDuplicates: true });
      }
      rows = [];
    };
    for (const [table, byId] of Object.entries(data)) {
      for (const [id, items] of Object.entries(byId)) {
        const list = Array.isArray(items) ? items : Array.isArray(items && items.media) ? items.media : [];
        const payload = list
          .filter((i) => i.storage_key && !String(i.storage_key).startsWith('media-restricted/'))
          .map((i) => ({ link_id: i.link_id, storage_key: i.storage_key, kind: i.kind, form_name: i.form_name, column_name: i.column_name, tie_method: i.tie_method }));
        if (!payload.length) continue;
        rows.push({ dataset: 'media_record', recordKey: storable(`${table}|${id}`), payload: storable(payload) });
        total++;
        if (rows.length >= 400) await flush();
      }
      console.log(`${table}: ${Object.keys(byId).length} records`);
    }
    await flush();
    console.log(`Loaded ${total} media_record rows`);
  } catch (error) {
    console.error('Media tie load failed', error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}
main();
