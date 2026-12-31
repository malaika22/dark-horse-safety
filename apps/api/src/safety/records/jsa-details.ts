import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { linkedWorkOrderPhotos } from '../../common/r2-media';
import type { PermitCheck, PermitRecord } from './permits.data';

type Fields = Record<string, unknown>;
type JsaRow = { source_row?: number; fields?: Fields };
type Site = {
  emsEmergency: string | null;
  fireEmergency: string | null;
  policeEmergency: string | null;
  nearestHospital: string | null;
  hospitalPhone: string | null;
  musterPoint: string | null;
  emergencySource: unknown;
};
type Detail = Pick<PermitRecord, 'fields' | 'sections' | 'signoffs' | 'hazards' | 'photos'>;

// Per sign-off / job step row; every other field is the form's header (pack-supplement.cjs keeps it on one row only).
const ROW_FIELDS = new Set(['Section Name', 'NAME', 'SIGNATURE', 'TIME STAMP', 'COMPANY & POSITION', 'IS TRAINING VALID?',
  'TRAINING VERIFICATION', 'JOB STEP', 'HAZARD', 'MITIGATION', 'POTENTIAL HAZARDS & CONSEQUENCES',
  'MITIGATION / SAFEGUARDS / ACTIONS', 'HIGH POTENTIAL CONSEQUENCES TASK STEP']);
const PHOTO_FIELDS = ['MUSTER POINT (TAKE SCREENSHOT OF LOCATION FROM MAPS & MARK)', 'PICTURES FOR REFERANCE', 'TECHNICIAN SIGNATURE',
  'SIGNATURE', 'COMPANY REP SIGNATURE', 'TRAINING VERIFICATION'];
const ANSWER = /^(YES|NO|N\/?A|NONE|COMPLETED)$/i;

const str = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');
const list = (value: string) => value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean).join(' · ');
const valueId = (url: string) => url.match(/gocanvas\.com\/values\/(\d+)/i)?.[1] ?? null;
const photoId = (url: string) => url.match(/\/(\d+)\.\w+$/)?.[1] ?? '';

/** The GoCanvas value ids (pictures and signatures) anywhere in a form's answers, its crew and reading lists included. */
export function formMediaIds(value: unknown, ids = new Set<string>()) {
  if (typeof value === 'string') {
    const id = valueId(value);
    if (id) ids.add(id);
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) formMediaIds(item, ids);
  }
  return ids;
}

function shortName(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return name.trim().toUpperCase();
  return `${parts[0][0]}. ${parts[parts.length - 1]}`.toUpperCase();
}

/** The site's number when the form has none, marked as coming from the site record (and its "verify" label). */
function siteValue(site: Site | null, kind: string, value: string) {
  if (!value) return '';
  const label = str((site?.emergencySource as Record<string, { label?: unknown }> | null)?.[kind]?.label);
  return [value, 'SITE RECORD', label].filter(Boolean).join(' · ').toUpperCase();
}

/**
 * One JSA's rows from supp_jsa_details → what the JSA review screen shows: job times, HSE rep, muster point,
 * emergency numbers (site record when the form left them blank), pre-job checks, job steps with hazards and
 * controls, and crew sign-offs. `mediaIds` are the GoCanvas value ids of the form's pictures and signatures.
 */
export function jsaDetail(rows: JsaRow[], site: Site | null) {
  const sorted = [...rows].sort((a, b) => (a.source_row ?? 0) - (b.source_row ?? 0));
  const header: Record<string, string> = {};
  for (const row of sorted) {
    for (const [key, value] of Object.entries(row.fields ?? {})) {
      if (!ROW_FIELDS.has(key) && !header[key] && str(value)) header[key] = str(value);
    }
  }
  const h = (key: string) => header[key] ?? '';
  const start = h('JOB START TIME');
  const end = h('JOB END TIME') || h('JOB STOP TIME');
  const hospital = h('NEAREST HOSPITAL & PHONE NUMBER');
  const muster = h('MUSTER POINT (TAKE SCREENSHOT OF LOCATION FROM MAPS & MARK)');
  const fields: Array<{ label: string; value: string }> = [
    { label: 'JOB DESCRIPTION', value: h('JOB DESCRIPTION') },
    { label: 'LOCATION / WELL', value: h('LOCATION NAME / WELL NUMBER / RIG #') },
    { label: 'JOB START / END', value: start || end ? `${start || '—'} – ${end || '—'}` : '' },
    { label: 'SUPERVISOR IN CHARGE', value: h('NAME OF SUPERVISOR IN CHARGE OF CREW & PHONE NUMBER') },
    { label: 'COMPANY HSE REP', value: h('COMPANY HSE REP') },
    { label: 'MUSTER POINT', value: muster ? 'SCREENSHOT ON THE FORM' : siteValue(null, '', str(site?.musterPoint)) },
    { label: 'EMS', value: h('EMS') || siteValue(site, 'ems', str(site?.emsEmergency)) },
    { label: 'FIRE', value: h('FIRE') || siteValue(site, 'fire', str(site?.fireEmergency)) },
    { label: 'POLICE', value: h('POLICE') || siteValue(site, 'police', str(site?.policeEmergency)) },
    {
      label: 'NEAREST HOSPITAL',
      value: hospital || siteValue(site, 'hospital', [str(site?.nearestHospital), str(site?.hospitalPhone)].filter(Boolean).join(' · ')),
    },
    { label: 'NON-EMERGENCY NUMBERS', value: h('NON-EMERGENCY PHONE NUMBERS') },
    { label: 'EMERGENCY RESPONSE PROCEDURES', value: h('EMERGENCY RESPONSE PROCEDURES') },
    { label: 'RESCUE PROCEDURES', value: h('RESCUE PROCEDURES') },
    { label: 'REQUIRED PPE', value: list(h('SELECT THE REQUIRED PPE')) },
    { label: 'OTHER HAZARDS', value: list(h('CHECK ALL THAT APPLY:')) },
    { label: 'EQUIPMENT INSPECTION DOC #', value: /\d/.test(h('WHAT IS THE DOCUMENTATION ID NUMBER OF THE SUBMITTED REPORT?')) ? h('WHAT IS THE DOCUMENTATION ID NUMBER OF THE SUBMITTED REPORT?') : '' },
    { label: 'ADDITIONAL DOCUMENTATION', value: h('DOC #S FOR ADDITIONAL DOCUMENTATION (ASSET INSPECTION, MONITOR REPORT, CONFINED SPACE PERMIT, HOT WORK PERMIT)') },
    { label: 'COMMENTS', value: h('COMMENTS') },
    { label: 'GPS', value: h('COORDINATES') },
  ].filter((field) => field.value);

  const checks: PermitCheck[] = Object.entries(header)
    .filter(([key, value]) => key.endsWith('?') && ANSWER.test(value))
    .map(([key, value]) => ({ title: key, note: '', status: value.toUpperCase() }));

  const steps: PermitCheck[] = [];
  const seen = new Set<string>();
  for (const { fields: f = {} } of sorted) {
    const lsr = str(f['POTENTIAL HAZARDS & CONSEQUENCES']) || str(f['HIGH POTENTIAL CONSEQUENCES TASK STEP']);
    const title = lsr ? str(f['HIGH POTENTIAL CONSEQUENCES TASK STEP']) || 'STEP NOT COVERED IN LSR' : str(f['JOB STEP']);
    const hazard = lsr ? str(f['POTENTIAL HAZARDS & CONSEQUENCES']) : str(f.HAZARD);
    const control = lsr ? str(f['MITIGATION / SAFEGUARDS / ACTIONS']) : str(f.MITIGATION);
    if (!title && !hazard) continue;
    const note = [hazard && `HAZARD: ${hazard}`, control ? `CONTROL: ${control}` : 'NO CONTROL LISTED'].filter(Boolean).join(' · ');
    if (seen.has(`${title}|${note}`)) continue;
    seen.add(`${title}|${note}`);
    steps.push({ title: title || 'JOB STEP', note, status: control ? 'CONTROLLED' : 'MISSING CONTROL' });
  }

  const signoffs: PermitRecord['signoffs'] = sorted
    .filter((row) => str(row.fields?.NAME))
    .map(({ fields: f = {} }) => ({
      name: shortName(str(f.NAME)),
      role: str(f['COMPANY & POSITION']).toUpperCase() || 'CREW',
      meta: [str(f['TIME STAMP']), str(f['IS TRAINING VALID?']) && `TRAINING VALID: ${str(f['IS TRAINING VALID?'])}`]
        .filter(Boolean).join(' · ').toUpperCase() || 'ON THE FORM',
      status: str(f.SIGNATURE) ? 'SIGNED' : 'NOT SIGNED',
    }));
  if (h('COMPANY REP SIGNATURE')) {
    signoffs.push({ name: h('COMPANY HSE REP') ? shortName(h('COMPANY HSE REP')) : 'COMPANY REP', role: 'COMPANY REP', meta: 'ON THE FORM', status: 'SIGNED' });
  }

  const mediaIds = new Set<string>();
  for (const { fields: f = {} } of sorted) {
    for (const key of PHOTO_FIELDS) {
      const id = valueId(str(f[key]));
      if (id) mediaIds.add(id);
    }
  }

  const sections = [
    checks.length ? { title: 'PRE-JOB CHECKS', items: checks } : null,
    steps.length ? { title: `HAZARDS IDENTIFIED · ${steps.length}`, items: steps } : null,
  ].filter((section): section is { title: string; items: PermitCheck[] } => section !== null);
  // Hazards: the job steps' hazards plus the "other hazards" ticked on the form (NONE is not one).
  const other = h('CHECK ALL THAT APPLY:').split(/\r?\n/).map((item) => item.trim()).filter((item) => item && item.toUpperCase() !== 'NONE');
  return { fields, sections, signoffs, hazards: steps.length + other.length, mediaIds };
}

/**
 * Lays the client's JSA detail rows (supp_jsa_details) over a JSA review record, and a permit's signatures and photos
 * over a PTW record, read per record when it is opened.
 */
@Injectable()
export class JsaDetailsService {
  private readonly log = new Logger(JsaDetailsService.name);
  // shortcut: submission number → row ids, built once per kind from one light query (≈6k JSAs, 3k permits, a few MB);
  // the rows are then read by primary key. Add a (payload->>'submission_number') index instead past ~100k rows.
  private readonly indexes = new Map<'jsa' | 'ptw' | 'sheet', Promise<Map<string, string[]>>>();

  constructor(private readonly prisma: PrismaService) {}

  private ids(kind: 'jsa' | 'ptw' | 'sheet', submission: string) {
    let index = this.indexes.get(kind);
    if (!index) {
      const query =
        kind === 'jsa'
          ? this.prisma.$queryRaw<Array<{ id: string; sub: string }>>`
              SELECT id, payload->>'submission_number' AS sub FROM "HandoffRecord" WHERE dataset = 'supp_jsa_details'`
          : kind === 'sheet'
            ? this.prisma.$queryRaw<Array<{ id: string; sub: string }>>`
              SELECT id, payload->>'submission_number' AS sub FROM "HandoffRecord" WHERE dataset = 'supp_permit_to_work_details'`
            : this.prisma.$queryRaw<Array<{ id: string; sub: string }>>`
              SELECT h.id, f->>'submission_number' AS sub FROM "HandoffRecord" h
              CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(h.payload->'ptw_forms') = 'array' THEN h.payload->'ptw_forms' ELSE '[]'::jsonb END) f
              WHERE h.dataset = 'work_order'`;
      index = query
        .then((rows) => {
          const map = new Map<string, string[]>();
          for (const row of rows) map.set(row.sub, [...(map.get(row.sub) ?? []), row.id]);
          // Not loaded yet (the loader runs before the API, so this is rare): try again on the next request.
          if (!map.size) this.indexes.delete(kind);
          return map;
        })
        .catch((error: unknown) => {
          this.indexes.delete(kind);
          throw error;
        });
      this.indexes.set(kind, index);
    }
    return index.then((map) => map.get(submission) ?? []);
  }

  /** The permit's own signatures and photos (crew, technician, company rep, equipment), matched by GoCanvas value id. */
  private async ptwPhotos<T extends PermitRecord>(record: T): Promise<T> {
    if (!record.wo || record.wo === '—') return record;
    const [orders, sheets] = await Promise.all([this.ids('ptw', record.id), this.ids('sheet', record.id)]);
    if (!orders.length && !sheets.length) return record;
    const [forms, rows] = await Promise.all([
      orders.length
        ? this.prisma.$queryRaw<Array<{ form: unknown }>>`
            SELECT f AS form FROM "HandoffRecord" h, jsonb_array_elements(h.payload->'ptw_forms') f
            WHERE h.id = ANY(${orders}) AND f->>'submission_number' = ${record.id}`
        : [],
      sheets.length ? this.prisma.handoffRecord.findMany({ where: { id: { in: sheets } }, select: { payload: true } }) : [],
    ]);
    const ids = formMediaIds([forms, rows]);
    if (!ids.size) return record;
    const photos = (await linkedWorkOrderPhotos(this.prisma, record.wo)).filter((photo) => ids.has(photoId(photo.url)));
    return merge(record, { fields: [], sections: [], signoffs: [], hazards: 0 }, photos);
  }

  /** A copy of the record with the form's details; the in-memory record is left as it is. */
  async enrich<T extends PermitRecord>(record: T): Promise<T> {
    if (record.type === 'PTW') {
      return this.ptwPhotos(record).catch((error: unknown) => {
        this.log.warn(`PTW photos for ${record.id} not read: ${(error as Error).message}`);
        return record;
      });
    }
    if (record.type !== 'JSA') return record;
    try {
      const ids = await this.ids('jsa', record.id);
      if (!ids.length) return record;
      const [rows, order] = await Promise.all([
        this.prisma.handoffRecord.findMany({ where: { id: { in: ids } }, select: { payload: true } }),
        record.wo && record.wo !== '—'
          ? this.prisma.workOrder.findUnique({
              where: { code: record.wo },
              select: {
                location: {
                  select: {
                    emsEmergency: true, fireEmergency: true, policeEmergency: true, nearestHospital: true,
                    hospitalPhone: true, musterPoint: true, emergencySource: true,
                  },
                },
              },
            })
          : null,
      ]);
      const detail = jsaDetail(rows.map((row) => row.payload as JsaRow), order?.location ?? null);
      const photos = detail.mediaIds.size && record.wo && record.wo !== '—'
        ? (await linkedWorkOrderPhotos(this.prisma, record.wo)).filter((photo) => detail.mediaIds.has(photoId(photo.url)))
        : [];
      // Where it was filled in is said at the top of the page, not among the answers.
      const gps = detail.fields.find((field) => field.label === 'GPS')?.value;
      return { ...merge(record, { ...detail, fields: detail.fields.filter((field) => field.label !== 'GPS') }, photos), ...(gps ? { gps } : {}) };
    } catch (error) {
      this.log.warn(`JSA details for ${record.id} not read: ${(error as Error).message}`);
      return record;
    }
  }
}

/** Fields the record already has (location, calibration due...) stay, unless blank; the form's job description wins. */
export function merge<T extends PermitRecord>(
  record: T,
  detail: Omit<Detail, 'photos'>,
  photos: Array<{ url: string; kind: string | null; columnName: string | null }>,
): T {
  const fromForm = new Map(detail.fields.map((field) => [field.label, field.value]));
  const replace = (field: { label: string; value: string }) =>
    fromForm.has(field.label) && (field.label === 'JOB DESCRIPTION' || !field.value.trim() || field.value === '—');
  const fields = record.fields.map((field) => (replace(field) ? { ...field, value: fromForm.get(field.label) as string } : field));
  for (const field of detail.fields) if (!record.fields.some((own) => own.label === field.label)) fields.push(field);
  const crew = new Set(detail.signoffs.map((person) => person.name));
  const known = new Set(record.photos.map((photo) => photo.url));
  return {
    ...record,
    fields,
    sections: [...detail.sections, ...record.sections],
    signoffs: [...record.signoffs.filter((person) => !crew.has(person.name)), ...detail.signoffs],
    hazards: detail.hazards || record.hazards,
    photos: [
      ...record.photos,
      ...photos.filter((photo) => !known.has(photo.url)).map((photo) => ({
        url: photo.url, kind: photo.kind ?? 'PHOTO', columnName: (photo.columnName ?? 'PHOTO').toUpperCase(),
      })),
    ],
  };
}
