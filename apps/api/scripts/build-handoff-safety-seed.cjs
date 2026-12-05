/**
 * Build a compact safety seed from the client handoff.
 * Reads Downloads/handoff (or DHS_HANDOFF_DIR) and writes handoff-safety.seed.json
 * next to this script's output path under src/safety/records.
 */
const fs = require('fs');
const path = require('path');

const root = process.env.DHS_HANDOFF_DIR || 'C:/Users/laiba.nadeem/Downloads/handoff';
const outPath = path.join(__dirname, '..', 'src', 'safety', 'records', 'handoff-safety.seed.json');
const PUBLIC_BASE = 'https://pub-d677afd744524026bd18943715cd39ed.r2.dev';

function photoUrl(storageKey) {
  if (!storageKey || !String(storageKey).startsWith('media/') || String(storageKey).startsWith('media-restricted/')) return null;
  return `${PUBLIC_BASE}/${String(storageKey).split('/').map(encodeURIComponent).join('/')}`;
}

function photosFromCanvas(value, bucket, seen) {
  if (!value) return;
  if (typeof value === 'string') {
    const match = value.match(/gocanvas\.com\/values\/(\d+)/i);
    if (!match) return;
    const url = `${PUBLIC_BASE}/media/${match[1]}.jpg`;
    if (seen.has(url)) return;
    seen.add(url);
    bucket.push({ url, kind: 'signature', columnName: 'SIGNATURE' });
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) photosFromCanvas(item, bucket, seen);
    return;
  }
  if (typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (/signature|photo|image|picture/i.test(key) || typeof child === 'object') photosFromCanvas(child, bucket, seen);
    }
  }
}

function shortName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'UNASSIGNED';
  if (parts.length === 1) return parts[0].toUpperCase();
  return `${parts[0][0]}. ${parts[parts.length - 1]}`.toUpperCase();
}

function monthLabel(iso) {
  if (!iso) return '';
  const [y, m, d] = String(iso).split('-');
  const names = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const month = names[Number(m) - 1] || m;
  return `${month} ${Number(d)}`;
}

function readSafetyMedia() {
  const file = path.join(root, 'media_index', 'media_by_seed_record.json');
  const fd = fs.openSync(file, 'r');
  const size = fs.statSync(file).size;
  const start = 172758235;
  const buf = Buffer.alloc(size - start);
  fs.readSync(fd, buf, 0, buf.length, start);
  fs.closeSync(fd);
  const text = buf.toString('utf8');
  const key = '"dhs_safety_seed"';
  const brace = text.indexOf('{', text.indexOf(key) + key.length);
  let depth = 0;
  let end = brace;
  for (let i = brace; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  const raw = JSON.parse(text.slice(brace, end));
  const map = {};
  for (const [id, items] of Object.entries(raw)) {
    const photos = [];
    const seen = new Set();
    for (const item of items || []) {
      const url = photoUrl(item.storage_key);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      photos.push({
        url,
        kind: item.kind || 'photo/attachment',
        columnName: item.column_name || '',
        name: item.column_name || item.form_name || 'PHOTO',
      });
    }
    if (photos.length) map[id] = photos.slice(0, 12);
  }
  return map;
}

function jsaPhotosByWorkOrder() {
  const raw = JSON.parse(fs.readFileSync(path.join(root, 'media_index', 'media_by_wo.json'), 'utf8'));
  const map = {};
  for (const [wo, items] of Object.entries(raw)) {
    const photos = [];
    const seen = new Set();
    for (const item of items || []) {
      const name = String(item.form_name || '').toUpperCase();
      if (!name.includes('JOB SAFETY') && !name.includes('JSA')) continue;
      const url = photoUrl(item.storage_key);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      photos.push({ url, kind: item.kind || 'photo/attachment', columnName: item.column_name || '', name: item.column_name || 'PHOTO' });
      if (photos.length >= 6) break;
    }
    if (photos.length) map[String(wo)] = photos;
  }
  return map;
}

function permitsFromWorkOrders() {
  const orders = JSON.parse(fs.readFileSync(path.join(root, 'seeds', 'dhs_seed.json'), 'utf8'));
  const jsaPhotos = jsaPhotosByWorkOrder();
  const permits = [];
  for (const order of orders) {
    const customer = order.customer_name || order.customer_name_raw || '';
    const location = order.location_name || '';
    const job = order.job_type || '';
    for (const form of order.jsa_forms || []) {
      const photos = [];
      photosFromCanvas(form, photos, new Set());
      if (!photos.length && jsaPhotos[String(order.wo_number)]) photos.push(...jsaPhotos[String(order.wo_number)]);
      const status = form.status === 'NOT COMPLETED' ? 'PENDING' : form.status === 'NOT APPLICABLE' ? 'NOT APPLICABLE' : 'APPROVED';
      permits.push({
        id: form.submission_number,
        type: 'JSA',
        wo: String(order.wo_number || ''),
        customer,
        location,
        job: job || 'JOB SAFETY ANALYSIS',
        submittedBy: shortName(form.technician),
        submittedMeta: form.date || '',
        reviewer: order.approved_by ? shortName(order.approved_by) : 'UNASSIGNED',
        reviewerMeta: status === 'APPROVED' ? 'COMPLETED' : 'IN QUEUE',
        date: monthLabel(form.date),
        dateOn: form.date || '2020-01-01',
        hazards: 0,
        version: '',
        status,
        hardGate: status === 'PENDING',
        expiring: false,
        expiry: '',
        active: true,
        technician: shortName(form.technician),
        truck: '',
        submittedWhen: form.date || '',
        overridden: false,
        nonCompliant: false,
        overrideReason: '',
        fields: [
          { label: 'JOB DESCRIPTION', value: job || 'JOB SAFETY ANALYSIS' },
          { label: 'LOCATION / WELL', value: location || '—' },
          { label: 'TECHNICIAN', value: form.technician || '—' },
        ],
        sections: [],
        signoffs: form.technician ? [{ name: shortName(form.technician), role: 'TECHNICIAN', meta: form.date || '', status: status === 'APPROVED' ? 'SIGNED' : 'PENDING' }] : [],
        history: [{ title: `SUBMITTED · ${form.submission_number}`, meta: `${form.technician || ''} · ${form.date || ''}`, badge: status }],
        priorOverrides: [],
        photos,
        source: 'handoff',
      });
    }
    for (const form of order.ptw_forms || []) {
      const photos = [];
      photosFromCanvas(form, photos, new Set());
      const permitType = String(form.permit_type || form.source_form || 'permit').replace(/_/g, ' ').toUpperCase();
      permits.push({
        id: form.submission_number,
        type: 'PTW',
        wo: String(form.wo_number || order.wo_number || ''),
        customer: form.company_name || customer,
        location: form.location_name_well_number_rig || location,
        job: form.purpose_of_entry || permitType,
        submittedBy: shortName(form.technician || (form.personnel && form.personnel[0] && form.personnel[0].name)),
        submittedMeta: form.date || '',
        reviewer: 'UNASSIGNED',
        reviewerMeta: form.expiration_time ? `UNTIL ${form.expiration_time}` : '',
        date: monthLabel(form.date),
        dateOn: form.date || '2020-01-01',
        hazards: Array.isArray(form.atmospheric_readings) ? form.atmospheric_readings.length : 0,
        version: form.form_version ? `V${form.form_version}` : '',
        status: 'APPROVED',
        hardGate: false,
        expiring: false,
        expiry: form.expiration_time || '',
        active: true,
        technician: shortName(form.technician || (form.personnel && form.personnel[0] && form.personnel[0].name)),
        truck: '',
        submittedWhen: [form.date, form.submission_time].filter(Boolean).join(' · '),
        overridden: false,
        nonCompliant: false,
        overrideReason: '',
        fields: [
          { label: 'PERMIT TYPE AND WORK', value: `${permitType}${form.purpose_of_entry ? ` · ${form.purpose_of_entry}` : ''}` },
          { label: 'VALID', value: [form.entry_start_time, form.expiration_time].filter(Boolean).join(' – ') || '—' },
          { label: 'LOCATION / WELL', value: form.location_name_well_number_rig || location || '—' },
          { label: 'GAS TEST', value: gasLine(form) },
        ].filter((field) => field.value && field.value !== '—'),
        sections: permitSections(form),
        signoffs: signoffs(form),
        history: [{ title: `SUBMITTED · ${form.submission_number}`, meta: `${form.source_form || permitType} · ${form.date || ''}`, badge: 'APPROVED' }],
        priorOverrides: [],
        photos,
        source: 'handoff',
      });
    }
  }
  return permits;
}

function gasLine(form) {
  const reading = Array.isArray(form.atmospheric_readings) ? form.atmospheric_readings.find((row) => row && (row.lel || row.h2s || row.o2)) : null;
  if (!reading) return '';
  return [`O2 ${reading.o2 || '—'}`, `LEL ${reading.lel || '—'}`, `H2S ${reading.h2s || '—'}`].join(' · ');
}

function permitSections(form) {
  const checks = [];
  for (const [key, value] of Object.entries(form)) {
    if (typeof value !== 'string') continue;
    if (!/COMPLETED|NOT REQUIRED|YES|NO/.test(value)) continue;
    if (key.endsWith('_time') || key === 'status') continue;
    checks.push({
      title: key.replace(/_/g, ' ').toUpperCase(),
      note: '',
      status: value.toUpperCase() === 'COMPLETED' || value.toUpperCase() === 'YES' ? 'COMPLETE' : value.toUpperCase(),
    });
  }
  if (!checks.length) return [];
  return [{ title: 'PERMIT CONDITIONS', items: checks.slice(0, 16) }];
}

function signoffs(form) {
  const rows = [];
  if (form.technician) rows.push({ name: shortName(form.technician), role: 'TECHNICIAN', meta: form.submission_time || '', status: 'SIGNED' });
  for (const person of form.personnel || []) {
    if (!person || !person.name) continue;
    rows.push({ name: shortName(person.name), role: 'CREW', meta: person.time_stamp || '', status: person.signature ? 'SIGNED' : 'PENDING' });
  }
  return rows.slice(0, 8);
}

function safetyRecords(media) {
  const safety = JSON.parse(fs.readFileSync(path.join(root, 'seeds', 'dhs_safety_seed.json'), 'utf8'));
  const incidents = (safety.incidents || []).map((row) => ({
    id: row.incident_id,
    date: row.incident_date,
    reported: row.reported_date,
    type: row.incident_type,
    customer: row.customer_name || '',
    location: row.location || '',
    description: row.description || '',
    employee: row.employee_name || '',
    investigator: row.investigator || '',
    supervisor: row.supervisor || '',
    rootCause: row.root_cause || '',
    corrective: row.corrective_actions || '',
    bodyPart: row.body_parts_injured || '',
    hospitalized: Boolean(row.employee_hospitalized),
    nearMiss: Boolean(row.near_miss),
    wo: row.wo_number || '',
    latitude: row.latitude,
    longitude: row.longitude,
    sourceForm: row.source_form,
    photos: media[row.incident_id] || [],
  }));
  const observations = (safety.bbs_observations || []).map((row) => ({
    id: row.observation_id,
    date: row.date,
    observer: row.observer || row.employee_name || '',
    type: row.observation_type || '',
    classification: row.classification || '',
    atRisk: row.at_risk_items || [],
    customer: row.customer_name || '',
    location: row.location || '',
    job: row.job_type || '',
    comments: row.comments || '',
    latitude: row.latitude,
    longitude: row.longitude,
    photos: media[row.observation_id] || [],
  }));
  const audits = (safety.audits || []).map((row) => ({
    id: row.audit_id,
    date: row.date,
    scope: row.audit_scope || '',
    auditor: row.auditor || '',
    employee: row.employee_audited || row.employee_name || '',
    location: row.location || '',
    status: row.status || '',
    wo: row.wo_number || '',
    comments: row.comments || '',
    findings: row.findings || row.issues || [],
    sourceForm: row.source_form,
    photos: media[row.audit_id] || [],
  }));
  return { incidents, observations, audits };
}

const media = readSafetyMedia();
const permits = permitsFromWorkOrders();
const safety = safetyRecords(media);
const payload = {
  generatedFrom: 'DHS handoff v7.11',
  permits,
  incidents: safety.incidents,
  observations: safety.observations,
  audits: safety.audits,
};
fs.writeFileSync(outPath, JSON.stringify(payload));
const withPhotos = permits.filter((row) => row.photos.length).length;
const incidentPhotos = safety.incidents.filter((row) => row.photos.length).length;
console.log(JSON.stringify({
  permits: permits.length,
  permitsWithPhotos: withPhotos,
  incidents: safety.incidents.length,
  incidentsWithPhotos: incidentPhotos,
  observations: safety.observations.length,
  observationsWithPhotos: safety.observations.filter((row) => row.photos.length).length,
  audits: safety.audits.length,
  auditsWithPhotos: safety.audits.filter((row) => row.photos.length).length,
  bytes: fs.statSync(outPath).size,
}));
