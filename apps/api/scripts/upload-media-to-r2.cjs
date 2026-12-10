/**
 * Bulk-upload the GoCanvas photos to Cloudflare R2 from media_index/upload_list.csv.
 *
 *   R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY   (required)
 *   R2_RESTRICTED_BUCKET   optional: bucket for media-restricted/ files. Without it
 *                          restricted files are skipped, never put in the public bucket.
 *   node scripts/upload-media-to-r2.cjs --source "<folder that holds 'Go Canvas Photos'>"
 *        [--list <upload_list.csv>] [--concurrency 16] [--limit N] [--dry-run]
 *
 * Resumable: finished keys are appended to .upload-media-done.txt next to this script
 * (delete it to start over). Keys match storage_key, which r2-media.ts links to.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const dryRun = args.includes('--dry-run');
const source = opt('source', process.env.MEDIA_SOURCE_DIR);
const listFile = opt('list', [
  process.env.DHS_HANDOFF_DIR && path.join(process.env.DHS_HANDOFF_DIR, 'media_index', 'upload_list.csv'),
  'C:\\Users\\laiba.nadeem\\Downloads\\handoff_1761\\media_index\\upload_list.csv',
].filter(Boolean).find((f) => fs.existsSync(f)));
const concurrency = Number(opt('concurrency', 16));
const limit = Number(opt('limit', 0));
const doneFile = path.join(__dirname, '.upload-media-done.txt');

const env = (k) => (process.env[k] || '').trim();
const account = env('R2_ACCOUNT_ID');
const accessKey = env('R2_ACCESS_KEY_ID');
const secret = env('R2_SECRET_ACCESS_KEY');
const buckets = { standard: env('R2_BUCKET'), restricted: env('R2_RESTRICTED_BUCKET') };

const sha256 = (d) => crypto.createHash('sha256').update(d).digest('hex');
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
const enc = (v) => encodeURIComponent(v).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

async function put(bucket, key, body, contentType) {
  const host = `${account}.r2.cloudflarestorage.com`;
  const uri = `/${bucket}/${key.split('/').map(enc).join('/')}`;
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const hash = sha256(body);
  const signed = 'host;x-amz-content-sha256;x-amz-date';
  const canonical = ['PUT', uri, '', `host:${host}\nx-amz-content-sha256:${hash}\nx-amz-date:${amzDate}\n`, signed, hash].join('\n');
  const scope = `${date}/auto/s3/aws4_request`;
  const sts = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const kSign = hmac(hmac(hmac(hmac(`AWS4${secret}`, date), 'auto'), 's3'), 'aws4_request');
  const sig = crypto.createHmac('sha256', kSign).update(sts).digest('hex');
  const res = await fetch(`https://${host}${uri}`, {
    method: 'PUT',
    headers: {
      'x-amz-content-sha256': hash,
      'x-amz-date': amzDate,
      'Content-Type': contentType,
      Authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signed}, Signature=${sig}`,
    },
    body,
  });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 160)}`);
}

async function main() {
  if (!listFile || !fs.existsSync(listFile)) return console.error('upload_list.csv not found. Pass --list.');
  if (!source || !fs.existsSync(source)) return console.error('Pass --source <folder that contains "Go Canvas Photos">.');
  if (!dryRun && !(account && accessKey && secret && buckets.standard)) {
    return console.error('Set R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY.');
  }
  const done = new Set(fs.existsSync(doneFile) ? fs.readFileSync(doneFile, 'utf8').split('\n').filter(Boolean) : []);
  const lines = fs.readFileSync(listFile, 'utf8').split(/\r?\n/).slice(1).filter(Boolean);
  let jobs = lines.map((l) => {
    const [key, rel, bytes, tier] = l.split(',');
    return { key, rel, bytes: Number(bytes), tier };
  }).filter((j) => j.key && !done.has(j.key));
  if (limit) jobs = jobs.slice(0, limit);
  console.log(`${jobs.length} files to upload (${done.size} already done)${dryRun ? ' [dry run]' : ''}`);

  const stats = { uploaded: 0, skippedRestricted: 0, missing: 0, failed: 0 };
  const out = dryRun ? null : fs.createWriteStream(doneFile, { flags: 'a' });
  let next = 0;
  const started = Date.now();
  async function worker() {
    while (next < jobs.length) {
      const j = jobs[next++];
      const bucket = dryRun ? 'dry-run' : j.tier === 'restricted' ? buckets.restricted : buckets.standard;
      if (!bucket) { stats.skippedRestricted++; continue; }
      const file = path.join(source, ...j.rel.split(/[\\/]/));
      if (!fs.existsSync(file)) { stats.missing++; continue; }
      if (dryRun) { stats.uploaded++; continue; }
      try {
        await put(bucket, j.key, fs.readFileSync(file), j.key.endsWith('.png') ? 'image/png' : 'image/jpeg');
        out.write(`${j.key}\n`);
        stats.uploaded++;
      } catch (e) {
        stats.failed++;
        if (stats.failed <= 10) console.error(`FAILED ${j.key}: ${e.message}`);
      }
      const n = stats.uploaded + stats.failed + stats.missing + stats.skippedRestricted;
      if (n % 500 === 0) console.log(`${n}/${jobs.length}`, stats, `${Math.round((Date.now() - started) / 1000)}s`);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  if (out) out.end();
  console.log('Done', stats);
}
main();
