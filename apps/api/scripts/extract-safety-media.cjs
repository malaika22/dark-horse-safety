const fs = require('fs');
const p = 'C:/Users/laiba.nadeem/Downloads/handoff/media_index/media_by_seed_record.json';
const fd = fs.openSync(p, 'r');
const size = fs.statSync(p).size;
const needle = Buffer.from('"dhs_safety_seed"');
const chunk = 8 * 1024 * 1024;
let pos = 0;
let found = -1;
let carry = Buffer.alloc(0);
while (pos < size) {
  const n = Math.min(chunk, size - pos);
  const buf = Buffer.alloc(n);
  fs.readSync(fd, buf, 0, n, pos);
  const hay = Buffer.concat([carry, buf]);
  const i = hay.indexOf(needle);
  if (i >= 0) {
    found = pos - carry.length + i;
    break;
  }
  carry = hay.subarray(Math.max(0, hay.length - needle.length));
  pos += n;
}
console.log('offset', found, 'size', size);
fs.closeSync(fd);
