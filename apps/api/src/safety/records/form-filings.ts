import { Prisma, type FormFiling } from '@prisma/client';
import { linkedRecordPhotosFor, type LinkedPhoto } from '../../common/r2-media';
import type { PrismaService } from '../../prisma/prisma.service';
import type { FormKind } from './filed-forms.dto';
import type { PermitRecord } from './permits.data';
import { asRecord, mapAir, mapEquipment, mapJsa, mapPtw, mapSubmittal, ptwFromSheet } from './safety-live.sync';
import type { ComplianceDoc } from './safety-records.data';

/**
 * The client's filed JSAs, permits and compliance documents. FormFiling holds one line of each for the list, its filters
 * and the figures; the whole form is read from the client's record when it is opened.
 */
type Db = Pick<PrismaService, '$queryRaw'>;
export type Filing = Omit<FormFiling, 'id' | 'recordId' | 'kind'> & {
  kind: FormKind;
  /** A form filed in the app. */
  submissionId?: string;
};

const none = (value: string | null | undefined) => (value === '—' ? '' : (value ?? '').trim());
export const nameOf = (type: string) => type.replace(/_/g, ' ').trim().toUpperCase();
const KIND_OF = { JSA: 'jsa', PTW: 'permit', OTHER: 'other' } as const;
const SOURCES: Record<string, string> = { handoff: 'CLIENT FORM', mobile: 'PHONE APP' };

export const permitFiling = (row: PermitRecord): Filing => ({
  kind: row.kind ?? KIND_OF[row.type],
  number: row.id,
  type: nameOf(row.form || (row.type === 'PTW' ? 'PERMIT TO WORK' : 'JOB SAFETY ANALYSIS')),
  status: row.status,
  wo: none(row.wo),
  customer: none(row.customer),
  person: none(row.person || row.technician),
  date: row.dateOn,
  time: row.submittedMeta,
  location: none(row.location),
  job: none(row.job),
  expiry: row.expiry,
  expiryAt: row.expiresAt ?? '',
  hazards: row.hazards,
  reviewer: none(row.reviewer),
  reviewerMeta: row.reviewerMeta,
  source: SOURCES[row.source ?? ''] ?? 'STARTED IN THE OFFICE',
  gps: '',
  mismatch: false,
  submissionId: row.submissionId,
  words: `${row.type} ${row.submittedBy}`,
});

export const documentFiling = (row: ComplianceDoc): Filing => ({
  kind: row.kind,
  number: row.id,
  type: nameOf(row.documentType),
  status: row.status,
  wo: none(row.woNumber),
  customer: none(row.customer),
  person: none(row.technician),
  date: row.submittedAt,
  time: '',
  location: '',
  job: '',
  expiry: row.expiresAt ?? '',
  expiryAt: row.expiresOn ?? '',
  hazards: 0,
  reviewer: '',
  reviewerMeta: '',
  source: row.source ?? '',
  gps: row.gps ?? '',
  mismatch: row.mismatch,
  words: row.documentType,
});

type Order = { id: string; key: string; jsa_forms: unknown; ptw_forms: unknown } & Record<string, unknown>;

/** The client's work orders with the forms on them; jsonb_to_record opens each record once. */
const orders = (db: Db, which: Prisma.Sql) =>
  db.$queryRaw<Order[]>`
    SELECT h.id, h."recordKey" AS key, o.*
    FROM "HandoffRecord" h, jsonb_to_record(h.payload) AS o(wo_number text, customer_name text, location_name text, job_type text, approved_by text, jsa_forms jsonb, ptw_forms jsonb)
    WHERE h.dataset = 'work_order' AND ${which}`;

const formsIn = (value: unknown) => (Array.isArray(value) ? value.map(asRecord) : []);
const numberOf = (form: Record<string, unknown>) => String(form.submission_number || '');

/** The JSAs and permits on these work orders, whole, each with the record it is in. */
async function permitsOn(db: Db, found: Order[]) {
  const jsas = found.flatMap((order) => formsIn(order.jsa_forms).map(numberOf));
  // Seed permits from 2026 carry only a summary; their answers, gas readings and crew are in the supplement sheet.
  const bare = found
    .flatMap((order) => formsIn(order.ptw_forms))
    .filter((form) => !Array.isArray(form.personnel) && !Array.isArray(form.atmospheric_readings))
    .map(numberOf);
  // From the client's supplement (v7.11): the monitor calibration due date the crew wrote on the JSA.
  const dueRows = await db.$queryRaw<Array<{ sub: string; value: string | null }>>`
    SELECT payload->>'submission_number' AS sub, COALESCE(NULLIF(payload->>'calibration_due_date', ''), payload->>'calibration_due_raw') AS value
    FROM "HandoffRecord" WHERE dataset = 'supp_jsa_calibration_due_dates' AND payload->>'submission_number' = ANY(${jsas})`;
  const due = new Map<string, string>();
  for (const { sub, value } of dueRows) if (value?.trim() && !due.has(sub)) due.set(sub, value.trim().toUpperCase());
  // Hazards per JSA, counted in the database the way the review screen counts them (jsaDetail: distinct job step,
  // hazard and control, plus the ticked "other hazards").
  const hazardRows = await db.$queryRaw<Array<{ sub: string; hazards: number }>>`
    SELECT payload->>'submission_number' AS sub,
      COUNT(DISTINCT (title, hazard, control)) FILTER (WHERE title <> '' OR hazard <> '')::int
        + COALESCE((array_agg(other ORDER BY (payload->>'source_row')::int) FILTER (WHERE other IS NOT NULL))[1], 0) AS hazards
    FROM (
      SELECT payload,
        CASE WHEN lsr <> '' THEN COALESCE(NULLIF(step, ''), 'STEP NOT COVERED IN LSR') ELSE js END AS title,
        CASE WHEN lsr <> '' THEN phc ELSE hz END AS hazard,
        CASE WHEN lsr <> '' THEN msa ELSE mit END AS control,
        -- "Other hazards" ticked on the form (one per line; NONE is not one)
        CASE WHEN checked IS NOT NULL THEN (SELECT COUNT(*)::int FROM regexp_split_to_table(replace(checked, chr(13), ''), chr(10)) item
          WHERE trim(item) <> '' AND upper(trim(item)) <> 'NONE') END AS other
      FROM (
        SELECT payload,
          COALESCE(NULLIF(trim(payload->'fields'->>'POTENTIAL HAZARDS & CONSEQUENCES'), ''), trim(payload->'fields'->>'HIGH POTENTIAL CONSEQUENCES TASK STEP'), '') AS lsr,
          COALESCE(trim(payload->'fields'->>'HIGH POTENTIAL CONSEQUENCES TASK STEP'), '') AS step,
          COALESCE(trim(payload->'fields'->>'POTENTIAL HAZARDS & CONSEQUENCES'), '') AS phc,
          COALESCE(trim(payload->'fields'->>'MITIGATION / SAFEGUARDS / ACTIONS'), '') AS msa,
          COALESCE(trim(payload->'fields'->>'JOB STEP'), '') AS js,
          COALESCE(trim(payload->'fields'->>'HAZARD'), '') AS hz,
          COALESCE(trim(payload->'fields'->>'MITIGATION'), '') AS mit,
          NULLIF(trim(payload->'fields'->>'CHECK ALL THAT APPLY:'), '') AS checked
        FROM "HandoffRecord" WHERE dataset = 'supp_jsa_details' AND payload->>'submission_number' = ANY(${jsas})
      ) r
    ) s GROUP BY 1`;
  const hazards = new Map(hazardRows.map((row) => [row.sub, row.hazards]));
  const sheetRows = bare.length
    ? await db.$queryRaw<Array<{ sub: string; fields: unknown }>>`
        SELECT payload->>'submission_number' AS sub, payload->'fields' AS fields FROM "HandoffRecord"
        WHERE dataset = 'supp_permit_to_work_details' AND payload->>'submission_number' = ANY(${bare})
        ORDER BY (payload->>'source_row')::int`
    : [];
  const sheets = new Map<string, Array<Record<string, unknown>>>();
  for (const row of sheetRows) sheets.set(row.sub, [...(sheets.get(row.sub) ?? []), asRecord(row.fields)]);
  return found.flatMap((order) => {
    const customer = String(order.customer_name || '');
    const location = String(order.location_name || '');
    const job = String(order.job_type || '');
    return [
      ...formsIn(order.jsa_forms).map((form) => {
        const jsa = mapJsa(form, order, customer, location, job);
        const calibration = due.get(jsa.id);
        if (calibration) jsa.fields.push({ label: 'MONITOR CALIBRATION DUE', value: calibration });
        jsa.hazards = hazards.get(jsa.id) ?? 0;
        return jsa;
      }),
      ...formsIn(order.ptw_forms).map((form) => {
        const sheet = sheets.get(numberOf(form));
        return mapPtw(sheet ? { ...ptwFromSheet(sheet), ...form } : form, order, customer, location);
      }),
    ].map((row) => ({ recordId: order.id, row }));
  });
}

type Report = { id: string; key: string; dataset: string; payload: unknown; customer: string | null };
/** The client's reports; the customer of a submittal is its work order's, as the form has none. */
const reports = (db: Db, which: Prisma.Sql) =>
  db.$queryRaw<Report[]>`
    SELECT h.id, h."recordKey" AS key, h.dataset, h.payload, c.name AS customer FROM "HandoffRecord" h
    LEFT JOIN "WorkOrder" w ON h.dataset = 'supp_document_submittals' AND w.code = h.payload->>'wo_number'
    LEFT JOIN "Customer" c ON c.id = w."customerId"
    WHERE ${which}`;

function documentOf({ dataset, payload, customer }: Report, photos: Map<string, LinkedPhoto[]>, number?: string) {
  const row = asRecord(payload);
  if (dataset === 'air_report') return mapAir(row, photos);
  return dataset === 'equipment_inspection' ? mapEquipment(row, photos) : mapSubmittal(row, customer, number);
}

/** One of the client's JSAs or permits with all its answers; null when the client has none with that number. */
export async function clientPermit(prisma: PrismaService, number: string): Promise<PermitRecord | null> {
  const filing = await prisma.formFiling.findFirst({ where: { number, kind: { in: ['jsa', 'permit'] } }, select: { recordId: true } });
  if (!filing) return null;
  const found = await permitsOn(prisma, await orders(prisma, Prisma.sql`h.id = ${filing.recordId}`));
  return found.find(({ row }) => row.id === number)?.row ?? null;
}

/** One of the client's compliance documents, whole; null when there is none with that number. */
export async function clientDocument(prisma: PrismaService, number: string): Promise<ComplianceDoc | null> {
  const filing = await prisma.formFiling.findFirst({ where: { number, kind: { in: ['air', 'site', 'submittal'] } }, orderBy: { id: 'asc' }, select: { recordId: true } });
  if (!filing) return null;
  const [[report], photos] = await Promise.all([reports(prisma, Prisma.sql`h.id = ${filing.recordId}`), linkedRecordPhotosFor(prisma, 'dhs_jobsite_compliance_seed', [number])]);
  return report ? documentOf(report, photos, number) : null;
}

const MARKER = 'form-filings';
/** Raise it when a line is worked out differently, so the lines are made again. */
const EDITION = 1;
/** Small enough to stay well within the 512 MB instance while the API is already answering. */
const PAGE = 50;

/**
 * Fills FormFiling from the client's records at a start: the first, and the next after a data step ran. In one
 * transaction, so the list is never half full. Returns how many lines it wrote; null when there was nothing to do.
 */
export async function fillFormFilings(prisma: PrismaService) {
  const [state] = await prisma.$queryRaw<Array<{ source: string; done: string | null; rows: number }>>`
    SELECT left(md5(concat(
        string_agg(concat(id, version, "loadedAt"), ',' ORDER BY id) FILTER (WHERE id NOT IN (${MARKER}, 'data-steps')),
        -- The one thing on a line that is changed in the app: the customer of a submittal's job.
        (SELECT string_agg(c.name, ',' ORDER BY h.id) FROM "HandoffRecord" h JOIN "WorkOrder" w ON w.code = h.payload->>'wo_number'
          JOIN "Customer" c ON c.id = w."customerId" WHERE h.dataset = 'supp_document_submittals'))), 12) AS source,
      max(version) FILTER (WHERE id = ${MARKER}) AS done, (SELECT count(*)::int FROM "FormFiling") AS rows
    FROM "HandoffLoad"`;
  const version = (rows: number) => `${EDITION}:${state.source}:${rows}`;
  if (state.done === version(state.rows)) return null;
  return prisma.$transaction(
    async (tx) => {
      // Two servers during a deploy: the second waits, then writes the same lines.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${MARKER}))::text`;
      await tx.formFiling.deleteMany();
      let rows = 0;
      const write = async (lines: Array<{ recordId: string } & Filing>) => {
        rows += (await tx.formFiling.createMany({ data: lines.map(({ submissionId: _, ...line }) => line) })).count;
      };
      for (let after = ''; ;) {
        const page = await orders(tx, Prisma.sql`h."recordKey" > ${after} ORDER BY h."recordKey" LIMIT ${PAGE}`);
        await write((await permitsOn(tx, page)).map(({ recordId, row }) => ({ recordId, ...permitFiling(row) })));
        if (page.length < PAGE) break;
        after = page[page.length - 1].key;
      }
      for (const dataset of ['air_report', 'equipment_inspection'])
        for (let after = ''; ;) {
          const page = await reports(tx, Prisma.sql`h.dataset = ${dataset} AND h."recordKey" > ${after} ORDER BY h."recordKey" LIMIT ${PAGE}`);
          await write(page.map((report) => ({ recordId: report.id, ...documentFiling(documentOf(report, new Map())) })));
          if (page.length < PAGE) break;
          after = page[page.length - 1].key;
        }
      // A paper submittal lists one row per document, under one number: the second is "<number>-2".
      const seen = new Map<string, number>();
      const submittals = await reports(tx, Prisma.sql`h.dataset = 'supp_document_submittals' ORDER BY h.payload->>'submission_date' DESC, h.payload->>'form_name', (h.payload->>'source_row')::int`);
      await write(
        submittals.map((report) => {
          const doc = documentOf(report, new Map());
          const n = (seen.get(doc.id) ?? 0) + 1;
          seen.set(doc.id, n);
          return { recordId: report.id, ...documentFiling(n === 1 ? doc : { ...doc, id: `${doc.id}-${n}` }) };
        }),
      );
      const marker = { version: version(rows), loadedAt: new Date(), counts: { rows } };
      await tx.handoffLoad.upsert({ where: { id: MARKER }, update: marker, create: { id: MARKER, ...marker } });
      return rows;
    },
    { maxWait: 30_000, timeout: 10 * 60_000 },
  );
}
