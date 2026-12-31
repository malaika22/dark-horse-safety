/**
 * Build data/form-layouts.json.gz: for every form of the client, its questions in the order the form asks them.
 *
 *   node scripts/build-form-layouts.cjs <the client's unzipped "handoff" folder, standard files>
 *   node scripts/build-form-layouts.cjs --names   only puts the names of form-sections.cjs (`shown`) in the file that is there
 *
 * The database keeps a form's answers as JSON, which loses the order they were asked in. The client's files keep it
 * (their columns are in the form's order), so it is read from there once and kept in the repo. Only questions, never
 * an answer: the file says what a form asks, not who filled it in. Forms changed over the years: one layout is the
 * union of its versions, a new question placed after the one it follows, with the days it was first and last answered,
 * so a form is never told to have skipped a question it did not ask.
 *
 * One layout: { sections: [{ title, safety, group, key, normal, questions: [{ q, label, kind, keys, from, to, normal, ... }] }] }
 *   group      the client's name of a repeating group (its questions are a table's columns); null for plain questions
 *   key, keys  where the older permits store the list and the answer (values.<key>); absent when stored under the question
 *   normal     answered on 9 of 10 forms (that fill in the section), so a blank there says something
 *   when       [question, answer]: the section is for the forms with that answer (a permit's hot work part)
 *   notLoaded  a question whose answers did not come with the forms we hold, so a blank says nothing
 */
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const zlib = require('zlib');
const OURS = require('./form-sections.cjs');

const OUT = path.join(__dirname, '..', 'data', 'form-layouts.json.gz');
const SECTION = 'Section Name';
const text = (v) => (v === null || v === undefined || typeof v === 'object' ? '' : String(v).trim());
const day = (v) => /^\d{4}-\d{2}-\d{2}/.exec(text(v))?.[0] ?? null;
/** The key the older permits (seeds ptw_forms) store a question under: words joined by "_", cut at 60 characters. */
const slug = (q) => q.toLowerCase().replace(/\.1$/, '_2').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

/** Repeating lists of the older permits -> the same group in the client's newer files, and its columns' questions. */
const LISTS = {
  personnel: 'NAME',
  entry_log: 'ENTRY TIME',
  atmospheric_readings: { CONFINED_SPACE_PERMIT: 'CONTINIUOUS MONITORING RESULTS', HOT_WORK_PERMIT: 'TEST TIME' },
  fire_extinguishers: 'LOCATION',
};
// Header facts of a filing, shown at the top of the page; the rest of the record is the form's own answers.
const PERMIT_META = new Set(['submission_number', 'date', 'technician', 'status', 'permit_type', 'source_form', 'wo_number', 'source_file',
  'form_version', 'submission_time', 'submission_location']);
const EXPORT_META = new Set([SECTION, 'EMPLOYEE NAME', 'SUBMISSION DATE', 'SUBMISSION TIME', 'SUBMISSION LOCATION']);

/** Adds one form's keys to the order: a new one goes right after the key it follows. */
function place(order, keys) {
  let after = -1;
  for (const key of keys) {
    const at = order.indexOf(key);
    if (at < 0) order.splice((after += 1), 0, key);
    else after = at;
  }
}

function kindOf(values, picture) {
  const n = values.length;
  const share = (test) => values.filter(test).length / n;
  if (share((v) => /gocanvas\.com\/values\/\d+/i.test(v)) > 0.5) return picture;
  if (share((v) => /^(yes|no|n\/?a)$/i.test(v)) >= 0.9) return 'yesno';
  if (share((v) => /^-?\d+\.\d+\s*,\s*-?\d+\.\d+$/.test(v)) > 0.9) return 'gps';
  if (share((v) => /^\d{1,2}:\d{2}(:\d{2})?\s*([AP]M)?$/i.test(v)) > 0.9) return 'time';
  if (share((v) => /^(\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2})$/.test(v)) > 0.9) return 'date';
  if (share((v) => /^-?[\d.,]+%?$/.test(v)) > 0.9) return 'number';
  // Picked from a list: the same few answers (one a line when several are picked) on form after form.
  const lines = values.flatMap((v) => v.split(/\r?\n/)).map((v) => v.trim().toUpperCase()).filter(Boolean);
  const distinct = new Set(lines).size;
  return n >= 20 && distinct <= 40 && distinct / lines.length < 0.1 ? 'choice' : 'text';
}

class Form {
  constructor(name) {
    this.name = name;
    this.order = [];
    this.keys = new Map(); // question -> stored keys
    this.filed = new Map(); // submission -> { day, rows: [{ group, answers }] }
  }
  add(id, date, group, answers, { keys = Object.keys(answers), loaded = true } = {}) {
    place(this.order, keys);
    const form = this.filed.get(id) ?? this.filed.set(id, { day: day(date), loaded, rows: [] }).get(id);
    form.rows.push({ group, answers });
  }
}

function read(folder) {
  const forms = new Map();
  const formOf = (name) => forms.get(name) ?? forms.set(name, new Form(name)).get(name);
  const dir = path.join(folder, 'supplement');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const { tables = {} } = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    for (const rows of Object.values(tables)) {
      for (const row of rows) {
        if (!row.form_name || !row.submission_number || !row.fields) continue;
        if (row.access_tier !== 'standard') throw new Error(`${file}: a row is not standard`);
        const rename = OURS[row.form_name]?.rename ?? ((q) => q);
        const filled = Object.entries(row.fields).filter(([q, v]) => !EXPORT_META.has(q) && text(v));
        const answers = Object.fromEntries(filled.map(([q, v]) => [rename(q, row.fields), text(v)]));
        // Forms the client could not tie to a job are not in the app yet; they still say what the form asks.
        const loaded = !/^unlinked_|^unmatched_/.test(file);
        formOf(row.form_name).add(`${loaded ? '' : 'not loaded|'}${row.source_file}|${row.submission_number}`, row.submission_date, text(row.fields[SECTION]) || null, answers, { loaded });
      }
    }
  }
  // The older permits: the same forms with their questions as short keys, a list per repeating group.
  for (const order of JSON.parse(fs.readFileSync(path.join(folder, 'seeds', 'dhs_seed.json'), 'utf8'))) {
    for (const permit of order.ptw_forms ?? []) {
      if (permit.source_form === 'PERMIT_TO_WORK') continue; // its answers are in permit_to_work_details
      const name = permit.source_form === 'ON_SITE_RESCUE_PLAN' ? 'ON-SITE RESCUE PLAN' : permit.source_form.replace(/_/g, ' ');
      addPermit(formOf(name), permit);
    }
  }
  return forms;
}

function addPermit(form, permit) {
  form.labels ??= new Map();
  const ours = OURS[form.name] ?? {};
  const questionOf = (key, among) => {
    const cached = `${among ?? ''}|${key}`;
    if (form.labels.has(cached)) return form.labels.get(cached);
    const known = form.order;
    const q = ours.labels?.[among ? `${among}.${key}` : key]
      ?? known.find((o) => slug(o) === key)
      ?? known.find((o) => slug(o).startsWith(`${key}_`) && (among || key.length > 45))
      ?? key.replace(/_/g, ' ').toUpperCase();
    form.labels.set(cached, q);
    form.keys.set(q, [...new Set([...(form.keys.get(q) ?? []), key])]);
    return q;
  };
  const id = `permit|${permit.submission_number}`;
  const header = {};
  const order = [];
  const lists = [];
  for (const [key, value] of Object.entries(permit)) {
    if (PERMIT_META.has(key) || !(Array.isArray(value) ? value.length : text(value))) continue;
    if (!Array.isArray(value)) {
      const q = questionOf(key);
      header[q] = text(value);
      order.push(q);
      continue;
    }
    const known = LISTS[key];
    const group = typeof known === 'string' ? known : known[permit.source_form];
    for (const line of value) {
      const answers = {};
      for (const [column, cell] of Object.entries(line)) if (text(cell)) answers[questionOf(column, key)] = text(cell);
      lists.push([group, answers, key]);
    }
  }
  form.add(id, permit.date, null, header, { keys: order });
  for (const [group, answers, key] of lists) {
    form.listKeys = { ...form.listKeys, [group]: key };
    form.add(id, permit.date, group, answers);
  }
}

/** question -> its repeating group: answered under one group only (or, when the form names one group or none, not the same on every row). */
function groupsOf(form) {
  const groups = new Map();
  const filings = [...form.filed.values()];
  const named = new Set(filings.flatMap((f) => f.rows.map((r) => r.group)).filter(Boolean));
  for (const q of form.order) {
    const under = new Set(filings.flatMap((f) => f.rows.filter((r) => r.group && r.answers[q]).map((r) => r.group)));
    const varies = filings.some(({ rows }) => {
      const values = new Set(rows.filter((r) => r.answers[q]).map((r) => r.answers[q]));
      return values.size > 1 || (!named.size && values.size === 1 && rows.some((r) => !r.answers[q]));
    });
    if (named.size > 1 ? under.size === 1 : varies && under.size === named.size) groups.set(q, [...under][0] ?? 'LINES');
  }
  return groups;
}

function layoutOf(form, pictures) {
  const ours = OURS[form.name] ?? {};
  const groups = groupsOf(form);
  const filings = [...form.filed.values()].map((f) => ({ day: f.day, loaded: f.loaded, has: new Set(f.rows.flatMap((r) => Object.keys(r.answers))), rows: f.rows }));
  const holds = filings.some((f) => f.loaded);
  const dated = (q) => filings.filter((f) => f.has.has(q)).map((f) => f.day).filter(Boolean).sort();
  const starts = new Map((ours.sections ?? []).map(([title, first, more]) => [first, { title, ...more }]));

  const sections = [];
  const tables = new Map();
  let open = null;
  for (const q of form.order) {
    const values = filings.flatMap((f) => f.rows.map((r) => r.answers[q]).filter(Boolean));
    if (!values.length) continue;
    const days = dated(q);
    const question = {
      q,
      label: ours.shown?.[q] ?? q.replace(/\.1$/, '').replace(/[ \t]+/g, ' ').trim(),
      kind: ours.kinds?.[q] ?? kindOf(values.slice(0, 5000), pictures(form.name, q)),
      from: days[0],
      to: days[days.length - 1],
      ...(form.keys.has(q) ? { keys: form.keys.get(q) } : {}),
      ...(ours.inHeader?.includes(q) ? { inHeader: true } : {}),
      ...(ours.notLoaded?.includes(q) || (holds && !filings.some((f) => f.loaded && f.has.has(q))) ? { notLoaded: true } : {}),
      ...(ours.askedWhen?.[q] ? { askedWhen: ours.askedWhen[q] } : {}),
    };
    const group = groups.get(q);
    if (group) {
      if (!tables.has(group)) {
        const [title, more = {}] = ours.groups?.[group] ?? [group === 'LINES' ? 'Lines' : group];
        const table = { title, ...(more.safety ? { safety: true } : {}), ...(more.when ? { when: more.when } : {}), group, first: more.first ?? [group], questions: [] };
        if (form.listKeys?.[group]) table.key = form.listKeys[group];
        tables.set(group, table);
        sections.push(table);
        open = null;
      }
      tables.get(group).questions.push(question);
      continue;
    }
    if (starts.has(q) || !open) {
      open = { title: starts.get(q)?.title ?? (sections.length ? 'More details' : 'Details'), ...(starts.get(q)?.safety ? { safety: true } : {}), ...(starts.get(q)?.when ? { when: starts.get(q).when } : {}), group: null, questions: [] };
      sections.push(open);
    }
    open.questions.push(question);
  }
  for (const table of tables.values()) {
    const rank = (q) => (table.first.includes(q.q) ? table.first.indexOf(q.q) : table.first.length);
    table.questions = table.questions.map((q, i) => [q, i]).sort(([a, i], [b, j]) => rank(a) - rank(b) || i - j).map(([q]) => q);
    delete table.first;
  }
  // How often a question is answered on the forms that asked it and used its section. Under 3 forms says nothing.
  const asked = (q, f) => !f.day || (f.day >= q.from && f.day <= q.to);
  const most = (n, of) => of >= 3 && n >= of * 0.9;
  for (const section of sections) {
    const used = filings.filter((f) => section.questions.some((q) => f.has.has(q.q)));
    if (most(used.length, filings.filter((f) => section.questions.some((q) => asked(q, f))).length)) section.normal = true;
    for (const q of section.questions) {
      const by = used.filter((f) => asked(q, f) && (!q.notLoaded || !f.loaded || f.has.has(q.q)));
      if (most(by.filter((f) => f.has.has(q.q)).length, by.length)) q.normal = true;
    }
  }
  return { sections };
}

/** The client's own list of picture questions says which are signatures. */
async function pictureKinds(folder) {
  const kinds = new Map();
  const lines = readline.createInterface({ input: fs.createReadStream(path.join(folder, 'media_index', 'media_field_map.csv')) });
  for await (const line of lines) {
    const cells = [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) => m[1].replace(/^"|"$/g, '').replace(/""/g, '"'));
    if (cells[8]) kinds.set(`${cells[0]}|${cells[2]}`, cells[8]);
  }
  return (form, q) => {
    const kind = kinds.get(`${form}|${q}`) ?? kinds.get(`${form}|${q.replace(/\.1$/, '')}`);
    return kind === 'signature' || (!kind && /SIGNATURE/i.test(q)) ? 'signature' : 'photo';
  };
}

async function main(folder, out = OUT) {
  const pictures = await pictureKinds(folder);
  const layouts = {};
  let questions = 0;
  for (const form of [...read(folder).values()].sort((a, b) => a.name.localeCompare(b.name))) {
    const layout = layoutOf(form, pictures);
    const labels = layout.sections.flatMap((s) => s.questions.map((q) => q.label));
    const personal = labels.find((l) => /@|(?<!\d)\d{3}[\s.-]\d{3}[\s.-]?\d{4}(?!\d)/.test(l));
    if (personal) throw new Error(`${form.name}: a question holds a phone number or email`);
    layouts[form.name] = layout;
    questions += labels.length;
    if (process.env.SHOW) console.log(form.name, labels.length);
  }
  const body = zlib.gzipSync(JSON.stringify(layouts), { level: 9 });
  fs.writeFileSync(out, body);
  console.log(`${Object.keys(layouts).length} forms, ${questions} questions, ${(body.length / 1024).toFixed(1)} KB`);
}

/** Without the client's folder: the questions form-sections.cjs names itself get that name; nothing else changes. */
function rename(out = OUT) {
  const layouts = JSON.parse(zlib.gunzipSync(fs.readFileSync(out)));
  let changed = 0;
  for (const [name, { sections }] of Object.entries(layouts))
    for (const question of sections.flatMap((section) => section.questions)) {
      const label = OURS[name]?.shown?.[question.q];
      if (!label || label === question.label) continue;
      question.label = label;
      changed += 1;
    }
  fs.writeFileSync(out, zlib.gzipSync(JSON.stringify(layouts), { level: 9 }));
  console.log(`${changed} questions renamed`);
}

if (require.main === module && process.argv[2] === '--names') rename();
else if (require.main === module) {
  const folder = process.argv[2];
  if (!folder || !fs.existsSync(path.join(folder, 'supplement'))) {
    console.error('Usage: node scripts/build-form-layouts.cjs <handoff folder>');
    process.exit(1);
  }
  main(folder, process.argv[3]).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
module.exports = { place, kindOf, slug };
