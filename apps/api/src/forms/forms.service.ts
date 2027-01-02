import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type SafetyFormSubmission } from '@prisma/client';
import { isAdmin, isManager } from '../auth/guards/admin.guard';
import { isClientRecord } from '../common/client-record';
import { linkedRecordPhotosFor, linkedWorkOrderPhotos, r2ObjectUrl, type LinkedPhoto } from '../common/r2-media';
import { yardYmd } from '../common/utils/yard-time.util';
import { customerIdsByName, linked } from '../fleet/common/record-links';
import { MILES_PER_METER, haversineMeters } from '../mobile/mobile-context.service';
import { definitionOf } from '../mobile/mobile-form-schema';
import { PrismaService } from '../prisma/prisma.service';
import { formProblems, formSummary, markForm } from './form-checks';
import { filingIn, filingOnRecord, placeOf, type Filing, type Place } from './filing-facts';
import { formLayout, type FormLayout } from './form-layouts';
import {
  airBody, assetBody, auditBody, bbsBody, calibrationBody, incidentBody, incidentFor, isFieldReport, parseRecordId, recordFormId, siteBody, sseBody, submittalBody,
  type ClientRecord, type RecordKind,
} from './form-records';
import { reviewOf, roundsOf, sectionsOf } from './form-review';
import { whyNotReturnable } from './form-review.service';
import { answersFromPermit, answersFromRows, appFormBody, formBody, formChanges, type AppRound, type FormAnswers, type FormBody, type FormChange } from './form-view';

const JSA = 'SF-HANDOFF-JSA';
const PERMITS = 'SF-HANDOFF-PTW';
/** The client's form name on the record -> its layout, and the name people know it by. */
const CLIENT_FORMS: Record<string, [layout: string, name: string]> = {
  JSA: ['JOB SAFETY ANALYSIS', 'Job Safety Analysis'],
  PERMIT_TO_WORK: ['PERMIT TO WORK', 'Permit to Work'],
  CONFINED_SPACE_PERMIT: ['CONFINED SPACE PERMIT', 'Confined Space Permit'],
  HOT_WORK_PERMIT: ['HOT WORK PERMIT', 'Hot Work Permit'],
  ON_SITE_RESCUE_PLAN: ['ON-SITE RESCUE PLAN', 'On-Site Rescue Plan'],
  LOTO_PERMIT: ['LOTO PERMIT', 'Lock-Out Permit'],
};

type Row = { source_row?: number; fields?: Record<string, unknown> };
/** The client's rows behind JSAs and permits to work, by dataset. */
type DetailRow = { dataset: string; payload: Row & Record<string, unknown> };
type Submission = SafetyFormSubmission & { form: { code: string; title: string; definition: Prisma.JsonValue } };
const decided = {
  id: true, round: true, decision: true, reason: true, decidedAt: true, decidedByName: true, endedAt: true, sections: true,
} satisfies Prisma.FormReviewSelect;
type Decided = Prisma.FormReviewGetPayload<{ select: typeof decided }>;

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
/** Pictures belong to an answer by the client's value number, the name of the stored file. */
const byNumber = (photos: LinkedPhoto[]) => new Map(photos.map((photo): [string, string] => [photo.url.match(/\/(\d+)\.\w+$/)?.[1] ?? '', photo.url]));
const day = (value: unknown) => {
  const at = text(value) ? new Date(text(value)) : null;
  return at && !Number.isNaN(at.getTime()) ? at : null;
};
const milesBetween = (place: Place, site?: { latitude: number | null; longitude: number | null } | null) =>
  site?.latitude == null || site.longitude == null ? null : +(haversineMeters(place.lat, place.lng, site.latitude, site.longitude) * MILES_PER_METER).toFixed(1);
const filledInAt = (place: Place | null | undefined, site?: Parameters<typeof milesBetween>[1], sentFrom: Place | null = null) =>
  place ? { at: null, place: { ...place, milesFromSite: milesBetween(place, site) }, note: null, sentFrom } : null;
const dayOf = (at: Date | null) => at?.toISOString().slice(0, 10) ?? null;
/** Two readings of one place by a phone are this close; further apart, the form was sent from somewhere else. */
const SAME_PLACE_METERS = 200;
const sentFromElsewhere = (own: Place | null | undefined, sent: Place | null | undefined) =>
  own && sent && haversineMeters(own.lat, own.lng, sent.lat, sent.lng) > SAME_PLACE_METERS ? sent : null;
/** The forms a permit's "valid from / until" is about; a JSA has the times of the job. A form made in the app may be renamed, its code stays. */
const isPermit = ({ form, formName: name }: Pick<Submission, 'form' | 'formName'>) =>
  isClient(form.code) ? /PERMIT/i.test(formName(form, name)) : /PERMIT|PTW/i.test(`${form.title} ${form.code}`);

/** What a form opens with: its facts, and what is wrong on it. */
function checked(body: FormBody, permit: boolean) {
  const problems = formProblems(body.sections);
  markForm(body.sections, problems);
  return { summary: formSummary(body.sections, permit), problems, ...body };
}
const isClient = (code: string) => code === JSA || code === PERMITS;
/** Where the client's answers are; the other permits carry theirs on the submission. */
const DETAILS: Record<string, string | undefined> = { JSA: 'supp_jsa_details', PERMIT_TO_WORK: 'supp_permit_to_work_details' };
const kindOf = (row: Submission) =>
  row.form.code === JSA ? 'JSA' : (row.formName ?? text((row.values as Record<string, unknown> | null)?.source_form));
const numberOf = (row: Submission) => row.submissionNumber ?? text((row.values as Record<string, unknown> | null)?.submission_number);
const inspected = { id: true, assetCode: true, assetLabel: true, result: true, flags: true } satisfies Prisma.FleetInspectionSelect;
type ReadRecord = {
  number: string; name: string; wo: string; technician: string; filedAt: Date | null; location: string | null; customer: string | null;
  /** When it was sent and where it was filled in, when the client's record has it. */
  time?: string | null;
  place?: Place | null;
  /** What the form itself says of the whole. */
  status?: string;
  /** The page this record already has in the app. */
  pageHref: string | null;
  body: FormBody;
};
const formName = (form: { code: string; title: string }, name: string | null) =>
  form.code === JSA ? CLIENT_FORMS.JSA[1] : ((form.code === PERMITS && name && CLIENT_FORMS[name]?.[1]) || form.title);
/** JSAs and permits, the client's and the phone app's. */
const jsaOrPermit: Prisma.SafetyFormSubmissionWhereInput = {
  status: { not: 'DRAFT' },
  form: {
    OR: [
      { code: { in: [JSA, PERMITS] } },
      ...['JSA', 'JOB SAFETY', 'PERMIT'].map((word) => ({ title: { contains: word, mode: 'insensitive' as const } })),
      ...['JSA', 'PTW'].map((word) => ({ code: { contains: word, mode: 'insensitive' as const } })),
    ],
  },
};
const listed = {
  id: true, code: true, submissionNumber: true, formName: true, status: true, submittedAt: true, submittedByName: true,
  workOrderId: true, workOrderCode: true, customerName: true, form: { select: { code: true, title: true } },
} satisfies Prisma.SafetyFormSubmissionSelect;

/** Whose forms: of a customer, a site, or both. */
type FormsOf = { customerId?: string; locationId?: string };
/** A form carries its job's id; the customer and the site are the job's. */
async function formsOf(prisma: PrismaService, { customerId, locationId }: FormsOf): Promise<Prisma.SafetyFormSubmissionWhereInput> {
  const jobs = await prisma.workOrder.findMany({ where: { customerId, locationId }, select: { id: true } });
  return { AND: [jsaOrPermit, { workOrderId: { in: jobs.map((job) => job.id) } }] };
}
/** How many forms the Safety forms tab of a customer or a site lists. */
export const countForms = async (prisma: PrismaService, of: FormsOf) => prisma.safetyFormSubmission.count({ where: await formsOf(prisma, of) });

function line(row: Prisma.SafetyFormSubmissionGetPayload<{ select: typeof listed }>) {
  const { form, formName: name, code, submissionNumber, submittedAt, submittedByName, ...rest } = row;
  return {
    ...rest,
    name: formName(form, name),
    number: submissionNumber ?? code,
    filedAt: submittedAt,
    filedBy: submittedByName,
    source: isClient(form.code) ? ('CLIENT_HISTORY' as const) : ('MOBILE' as const),
  };
}

@Injectable()
export class FormsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: FormsOf & { q?: string; page?: string; pageSize?: string }) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 25));
    const q = query.q?.trim();
    const and = [query.customerId || query.locationId ? await formsOf(this.prisma, query) : jsaOrPermit];
    if (q) {
      and.push({
        OR: (['submissionNumber', 'code', 'workOrderCode', 'submittedByName', 'locationLabel'] as const).map((field) => ({
          [field]: { contains: q, mode: 'insensitive' },
        })),
      });
    }
    const where = { AND: and };
    const [rows, total] = await Promise.all([
      this.prisma.safetyFormSubmission.findMany({
        where,
        orderBy: [{ submittedAt: 'desc' }, { code: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: listed,
      }),
      this.prisma.safetyFormSubmission.count({ where }),
    ]);
    return { data: { items: rows.map(line), total, page, pageSize } };
  }

  /** Short form numbers may repeat, so there can be more than one. */
  async find({ number, form }: { number?: string; form?: string }) {
    if (!number && !form) return { data: [] };
    const rows = await this.prisma.safetyFormSubmission.findMany({
      where: number
        ? { status: { not: 'DRAFT' }, OR: [{ id: number }, { code: number }, { submissionNumber: number }] }
        : { status: { not: 'DRAFT' }, form: { OR: [{ id: form }, { code: form }] } },
      orderBy: [{ submittedAt: 'desc' }, { code: 'desc' }],
      take: number ? 20 : 1,
      select: listed,
    });
    return { data: rows.map(line) };
  }

  /** `askedRound`: an earlier round of a form filed in the app, with the answers it had then. */
  async one(id: string, askedRound?: string, userId?: string) {
    const record = parseRecordId(id);
    // Two people rate each other on it (HR → Training shows the ratings to managers only).
    if (record?.kind === 'sse' && !(await isManager(this.prisma, userId))) throw new ForbiddenException('Only admins and supervisors can read a rating form');
    if (record?.kind === 'incident') return this.record(record.kind, record.ref, await isAdmin(this.prisma, userId));
    if (record) return this.record(record.kind, record.ref);
    const row = await this.prisma.safetyFormSubmission.findUnique({
      where: { id },
      include: { form: { select: { code: true, title: true, definition: true, version: true } }, reviews: { select: decided } },
    });
    if (!row) throw new NotFoundException('Form not found');
    const review = isClientRecord('FORM', { formCode: row.form.code }) || row.status === 'DRAFT' ? null : await this.review(row, row.reviews, askedRound);
    const [job, employee] = await Promise.all([
      row.workOrderId
        ? this.prisma.workOrder.findUnique({ where: { id: row.workOrderId }, select: { id: true, code: true, customer: { select: { id: true, name: true } }, location: { select: { latitude: true, longitude: true } } } })
        : null,
      row.submittedById ? this.prisma.employee.findUnique({ where: { id: row.submittedById }, select: { id: true } }) : null,
    ]);
    const client = isClient(row.form.code);
    const values = (row.values ?? {}) as Record<string, unknown>;
    const app = client ? null : (review?.answers ?? this.appRound(row, row));
    const sentAt = review?.review.rounds.find((one) => one.round === review.round)?.sentAt ?? row.submittedAt;
    const { body, filing, sentFrom } = app ? { body: this.appForm(row, app, sentAt), filing: null, sentFrom: null } : await this.clientForm(row, values, await filingOnRecord(this.prisma, numberOf(row), dayOf(row.submittedAt)));
    return {
      data: {
        id: row.id,
        number: row.submissionNumber ?? row.code,
        name: formName(row.form, row.formName),
        source: client ? ('CLIENT_HISTORY' as const) : ('MOBILE' as const),
        // The client's own word for it; their permits carry none.
        status: client ? text(values.status) || null : row.status,
        filedAt: row.submittedAt,
        filedTime: filing?.time ?? null,
        filedBy: row.submittedByName ? { name: row.submittedByName, employeeId: employee?.id ?? null } : null,
        location: row.locationLabel,
        /** When, if that was not the moment it was sent, and where the phone was; the client's forms have only the place, and where they were sent from if that was elsewhere. */
        filledIn: !app ? filledInAt(filing?.place, job?.location, sentFrom) : {
          at: app.filledAt && sentAt && Math.abs(sentAt.getTime() - app.filledAt.getTime()) >= 60_000 ? app.filledAt : null,
          place: app.place && { ...app.place, milesFromSite: milesBetween(app.place, job?.location) },
          /** What the technician wrote when sending it again. */
          note: app.note,
        },
        links: {
          workOrder: job ? { id: job.id, code: job.code } : row.workOrderCode ? { id: null, code: row.workOrderCode } : null,
          customer: job?.customer ?? (row.customerName ? { id: null, name: row.customerName } : null),
        },
        /** Where the office stands on a form filed in the app; null on the client's forms and drafts. */
        review: review?.review ?? null,
        /** The version of the form it was filled in on; null on the client's forms. */
        version: app && (await this.versionOf(row)),
        /** The round these answers are from, and what differs from the round before it (null on the first). */
        round: review?.round ?? null,
        changes: review?.changes ?? null,
        // An approved permit is extended on its own page.
        extendHref: review?.review.state === 'APPROVED' && isPermit(row) ? `/safety/permits/${encodeURIComponent(row.code)}?extend=1` : null,
        pageHref: null as string | null,
        ...checked(body, isPermit(row)),
      },
    };
  }

  private async versionOf({ formId, meta, form }: Submission & { form: { version: string } }) {
    const filed = (meta as { formVersion?: string } | null)?.formVersion;
    if (!filed) return null;
    const kept = await this.prisma.safetyFormVersion.findUnique({ where: { formId_version: { formId, version: filed } }, select: { title: true } });
    /** `newest`: what the form is now; `title`: its name then, when that was another one. */
    return { formId, filed, newest: form.version, title: kept && kept.title !== form.title ? kept.title : null };
  }

  private async review(row: Submission, decisions: Decided[], asked?: string) {
    const { state, round: current, standing } = reviewOf(decisions);
    const round = asked ? Number(asked) : current;
    if (!Number.isInteger(round) || round < 1 || round > current) throw new NotFoundException('This form has no such round');
    // A round's answers are kept with the decision on it; the newest ones are the form's own.
    const kept = (n: number) => decisions.find((decision) => decision.round === n)?.id;
    const stored = await this.prisma.formReview.findMany({
      where: { id: { in: [round < current ? kept(round) : undefined, kept(round - 1)].filter((id) => id !== undefined) } },
      select: { round: true, values: true, meta: true },
    });
    const of = (n: number) => stored.find((one) => one.round === n);
    const answers = this.appRound(row, (round < current && of(round)) || row);
    const before = of(round - 1);
    return {
      round,
      answers,
      changes: before ? formChanges(this.appRound(row, before), answers) : (null as FormChange[] | null),
      review: {
        state,
        round: current,
        reason: standing?.reason ?? null,
        decidedBy: standing?.decidedByName ?? null,
        decidedAt: standing?.decidedAt ?? null,
        /** False: it was filed on a form that needs no approval, and nobody returned it. */
        needed: row.needsApproval || decisions.length > 0,
        /** Why it can't be returned, in words; null when it can. */
        returnBlocked: state === 'WAITING' ? ((await whyNotReturnable(this.prisma, row))?.message ?? null) : null,
        rounds: roundsOf(decisions, row.submittedAt).map((one) => ({
          ...one,
          decisions: one.decisions.map((decision) => ({ ...decision, sections: sectionsOf(answers.definition, decision.sections).map((section) => section.title) })),
        })),
        /** The sections a return can name. */
        parts: answers.definition.sections.filter((section) => section.title && section.fields.some((field) => !field.displayOnly)).map(({ key, title }) => ({ key, title })),
      },
    };
  }

  /** The problems of every form on a job, by the form's id; a form without any is left out. */
  async problemsOfJob(workOrderId: string) {
    const job = await this.prisma.workOrder.findUnique({ where: { id: workOrderId }, select: { code: true } });
    if (!job) throw new NotFoundException('Work order not found');
    const [rows, records, assets] = await Promise.all([
      this.prisma.safetyFormSubmission.findMany({
        where: { workOrderId, status: { not: 'DRAFT' } },
        include: { form: { select: { code: true, title: true, definition: true } } },
      }),
      this.prisma.$queryRaw<Array<{ dataset: string; key: string; payload: ClientRecord }>>`
        SELECT dataset, "recordKey" AS key, payload FROM "HandoffRecord"
        WHERE dataset IN ('air_report', 'equipment_inspection', 'audit', 'supp_calibration_gas_readings') AND payload->>'wo_number' = ${job.code}`,
      this.prisma.fleetInspection.findMany({ where: { workOrderId, archivedAt: null }, select: { submissionNumber: true, ...inspected } }),
    ]);
    const details = await this.details(rows.filter((row) => isClient(row.form.code)));
    const found: Record<string, string[]> = {};
    const add = (id: string, body: FormBody) => {
      const problems = formProblems(body.sections);
      if (problems.length) found[id] = problems.map((problem) => problem.text);
    };
    for (const row of rows) {
      const values = (row.values ?? {}) as Record<string, unknown>;
      add(row.id, isClient(row.form.code) ? (await this.clientForm(row, values, null, details, new Map())).body : this.appForm(row, this.appRound(row, row)));
    }
    const groups = new Map<string, ClientRecord[]>();
    for (const { dataset, key, payload } of records) {
      if (dataset === 'supp_calibration_gas_readings') {
        const number = text(payload.submission_number);
        groups.set(number, [...(groups.get(number) ?? []), payload]);
      } else {
        const [kind, read] = ({ air_report: ['air', airBody], equipment_inspection: ['site', siteBody], audit: ['audit', auditBody] } as const)[dataset as 'audit'];
        add(recordFormId(kind, key), read(payload, new Map()));
      }
    }
    for (const [number, lines] of groups) add(recordFormId('calibration', number), calibrationBody(lines));
    const inspections = new Map<string, typeof assets>();
    for (const asset of assets)
      if (asset.submissionNumber) inspections.set(asset.submissionNumber, [...(inspections.get(asset.submissionNumber) ?? []), asset]);
    for (const [number, list] of inspections) add(recordFormId('asset', number), assetBody(list, []));
    return { data: found };
  }

  /** A client form kept as the client's own record: air reports, inspections, audits, submittals, calibration reports, stop cards, incidents. `admin`: who may read an injury. */
  private async record(kind: RecordKind, ref: string, admin = false) {
    const found = await this.readRecord(kind, ref, admin);
    if (!found) throw new NotFoundException('Form not found');
    const { wo, technician, body, ...form } = found;
    const onRecord = form.time && form.place ? null : await filingOnRecord(this.prisma, ref, dayOf(form.filedAt));
    const [job, people, customers] = await Promise.all([
      wo ? this.prisma.workOrder.findFirst({ where: { code: wo }, select: { id: true, code: true, customer: { select: { id: true, name: true } }, location: { select: { latitude: true, longitude: true } } } }) : null,
      technician
        ? this.prisma.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM "Employee" WHERE upper(trim("firstName") || ' ' || trim("lastName")) = upper(${technician}) LIMIT 2`
        : [],
      customerIdsByName(this.prisma, [form.customer]),
    ]);
    return {
      data: {
        id: recordFormId(kind, ref),
        source: 'CLIENT_HISTORY' as const,
        status: form.status ?? null,
        filedTime: form.time ?? onRecord?.time ?? null,
        // Two people of one name: the form does not say which.
        filedBy: technician ? { name: technician, employeeId: people.length === 1 ? people[0].id : null } : null,
        filledIn: filledInAt(form.place ?? onRecord?.place, job?.location, sentFromElsewhere(form.place, onRecord?.place)),
        links: {
          workOrder: job ? { id: job.id, code: job.code } : wo ? { id: null, code: wo } : null,
          customer: job?.customer ?? linked(customers, form.customer),
        },
        review: null,
        version: null,
        round: null,
        changes: null,
        extendHref: null as string | null,
        number: form.number, name: form.name, filedAt: form.filedAt, location: form.location, pageHref: form.pageHref,
        ...checked(body, false),
      },
    };
  }

  private async readRecord(kind: RecordKind, ref: string, admin: boolean): Promise<ReadRecord | null> {
    const page = (path: string) => path + encodeURIComponent(ref);
    const base = (row: ClientRecord) => ({
      number: ref, wo: text(row.wo_number), technician: text(row.technician) || text(row.auditor) || text(row.employee_name),
      filedAt: day(row.date) ?? day(row.submission_date), location: text(row.location) || null, customer: text(row.customer) || text(row.company) || null,
      place: placeOf(row.latitude, row.longitude),
    });
    if (kind === 'air' || kind === 'site' || kind === 'audit') {
      const [dataset, read, table] = ({
        air: ['air_report', airBody, 'dhs_jobsite_compliance_seed'],
        site: ['equipment_inspection', siteBody, 'dhs_jobsite_compliance_seed'],
        audit: ['audit', auditBody, 'dhs_safety_seed'],
      } as const)[kind];
      const [found, photos] = await Promise.all([
        this.prisma.handoffRecord.findUnique({ where: { dataset_recordKey: { dataset, recordKey: ref } }, select: { payload: true } }),
        linkedRecordPhotosFor(this.prisma, table, [ref]),
      ]);
      if (!found) return null;
      const row = found.payload as ClientRecord;
      const name = (text(row.monitoring_type) || text(row.inspection_category) || text(row.source_form)).replace(/_/g, ' ');
      return { ...base(row), name, pageHref: page(kind === 'audit' ? '/safety/audits/' : '/safety/compliance-documents/'), body: read(row, byNumber(photos.get(ref) ?? [])) };
    }
    if (kind === 'bbs' || kind === 'incident') {
      const [found, photos, privacy] = await Promise.all([
        this.prisma.handoffRecord.findUnique({ where: { dataset_recordKey: { dataset: kind, recordKey: ref } }, select: { payload: true } }),
        linkedRecordPhotosFor(this.prisma, 'dhs_safety_seed', [ref]),
        kind === 'incident' && this.isPrivacyCase(ref),
      ]);
      if (!found) return null;
      const row = found.payload as ClientRecord;
      const filed = photos.get(ref) ?? [];
      const form = { ...base(row), customer: text(row.customer_name) || null, name: text(row.source_form) };
      if (kind === 'bbs') return { ...form, status: text(row.classification).replace('-', ' '), pageHref: page('/safety/bbs/'), body: bbsBody(row, filed) };
      const shown = incidentFor(row, { admin, privacy });
      return {
        ...form,
        technician: isFieldReport(row) ? '' : text(shown.employee_name),
        filedAt: day(row.reported_date),
        pageHref: page('/safety/incidents/'),
        // A signature is a name too.
        body: incidentBody(shown, privacy ? filed.filter((photo) => photo.kind !== 'signature') : filed),
      };
    }
    if (kind === 'submittal') {
      // The number the job page and the compliance documents know it by: "-2", "-3" ... for the later rows of one paper form.
      const [found] = await this.prisma.$queryRaw<Array<{ payload: ClientRecord }>>`
        SELECT payload FROM (
          SELECT payload, CASE WHEN payload->>'form_name' ILIKE 'PAPER%' THEN 'PDS ' ELSE '' END || trim(payload->>'submission_number') AS number,
                 row_number() OVER (PARTITION BY payload->>'form_name' ILIKE 'PAPER%', trim(payload->>'submission_number')
                   ORDER BY payload->>'submission_date' DESC, payload->>'form_name', (payload->>'source_row')::int) AS n
          FROM "HandoffRecord" WHERE dataset = 'supp_document_submittals'
        ) s WHERE number || CASE WHEN n > 1 THEN '-' || n ELSE '' END = ${ref} LIMIT 1`;
      if (!found) return null;
      const keys = Array.isArray(found.payload.photo_storage_keys) ? found.payload.photo_storage_keys : [];
      const pages = keys.map((key) => r2ObjectUrl(text(key))).filter((url): url is string => Boolean(url));
      return { ...base(found.payload), ...filingIn([found.payload.fields as ClientRecord]), name: 'Documentation submittal', pageHref: page('/safety/compliance-documents/'), body: submittalBody(found.payload, pages) };
    }
    if (kind === 'calibration') {
      const lines = await this.prisma.$queryRaw<Array<{ payload: ClientRecord }>>`
        SELECT payload FROM "HandoffRecord" WHERE dataset = 'supp_calibration_gas_readings' AND payload->>'submission_number' = ${ref}
        ORDER BY (payload->>'source_row')::int`;
      if (!lines.length) return null;
      const { customer, technician } = await this.linesOnAssets(ref);
      return { ...base(lines[0].payload), customer, technician: technician ?? '', name: 'Calibration report', pageHref: null, body: calibrationBody(lines.map((line) => line.payload), customer) };
    }
    if (kind === 'sse') {
      const [found] = await this.prisma.$queryRaw<Array<{ payload: ClientRecord }>>`
        SELECT payload FROM "HandoffRecord" WHERE dataset = 'supp_sse_mentor_ratings' AND trim(payload->>'submission_number') = ${ref} LIMIT 1`;
      if (!found) return null;
      const fields = (found.payload.fields ?? {}) as ClientRecord;
      const keys = Array.isArray(found.payload.photo_storage_keys) ? found.payload.photo_storage_keys : [];
      const pictures = new Map(keys.flatMap((key): Array<[string, string]> => {
        const [url, number] = [r2ObjectUrl(text(key)), /(\d+)\.\w+$/.exec(text(key))?.[1]];
        return url && number ? [[number, url]] : [];
      }));
      // The onboarding form does not say who filled it in.
      return { ...base(found.payload), ...filingIn([fields]), technician: text(fields.NAME), name: 'SSE rating form', pageHref: null, body: sseBody(found.payload, pictures) };
    }
    const assets = await this.prisma.fleetInspection.findMany({
      where: { submissionNumber: ref, archivedAt: null },
      orderBy: { assetCode: 'asc' },
      select: { ...inspected, formName: true, type: true, inspectorName: true, inspectedAt: true, workOrderCode: true, customerName: true, locationLabel: true },
    });
    const rows = await this.prisma.$queryRaw<Array<{ payload: Row & ClientRecord }>>`
      SELECT payload FROM "HandoffRecord"
      WHERE dataset IN ('supp_fleet_inspection_details', 'supp_vehicle_inspections', 'supp_truck_consumables') AND payload->>'submission_number' = ${ref}`;
    const [first] = assets;
    // Rentals, and inspections of assets that are not in our list, have only the form's own rows.
    const row = rows[0]?.payload;
    if (!first && !row) return null;
    const name = first?.formName ?? first?.type ?? (text(row?.form_name) || 'Asset inspection');
    // The client's asset records name the forms an asset was on, a rental's too.
    const codes = first
      ? [...new Set(assets.map((asset) => asset.assetCode))]
      : (
          await this.prisma.$queryRaw<Array<{ code: string }>>`
            SELECT "recordKey" AS code FROM "HandoffRecord" WHERE dataset = 'fleet_asset' AND strpos(payload::text, ${`"${ref}"`}) > 0`
        ).map((asset) => asset.code);
    const [layout, photos] = await Promise.all([
      formLayout(name),
      // The client ties a whole form's pictures to each asset on it.
      linkedRecordPhotosFor(this.prisma, 'dhs_fleet_seed', codes),
    ]);
    const onAssets = await this.linesOnAssets(ref);
    const rented = onAssets.lines.map(({ code, type, condition, listed }) => ({
      id: code, assetCode: code, assetLabel: type ?? '', result: condition ?? '', flags: null, href: listed ? `/fleet/assets/${encodeURIComponent(code)}` : '',
    }));
    const known = layout ?? { sections: [] };
    const own = base(row ?? {});
    const sent = filingIn(rows.map((row) => row.payload.fields));
    const [technician, filedAt] = first ? [first.inspectorName, first.inspectedAt] : [own.technician, own.filedAt];
    const answers = formBody(known, answersFromRows(known, rows.map((row) => row.payload)), null, byNumber([...photos.values()].flat()), undefined, { ...sent, by: technician, day: dayOf(filedAt) });
    return {
      ...own,
      ...sent,
      technician,
      filedAt,
      customer: onAssets.customer,
      name,
      ...(first ? { wo: first.workOrderCode ?? '', location: first.locationLabel, ...(first.customerName ? { customer: first.customerName } : {}) } : {}),
      pageHref: assets.length === 1 ? `/fleet/inspections/${first.id}` : null,
      body: first ? assetBody(assets, answers.sections) : assetBody(rented, answers.sections, 'Equipment on the report', onAssets.customer),
    };
  }

  /** On the OSHA 300 log as a privacy case (29 CFR 1904.29(b)(6)). */
  private async isPrivacyCase(incidentId: string) {
    const marked = [{ path: ['incidentId'], equals: incidentId }, { path: ['privacy'], equals: true }].map((payload) => ({ payload }));
    return (await this.prisma.safetyRecord.count({ where: { kind: 'osha-case', AND: marked } })) > 0;
  }

  /** The equipment on a calibration or rental report, its state, the customer and who filed it: only the client's asset records have them. */
  private async linesOnAssets(ref: string) {
    const lines = await this.prisma.$queryRaw<Array<{ code: string; type: string | null; customer: string | null; condition: string | null; technician: string | null; listed: boolean }>>`
      SELECT DISTINCT code, type, EXISTS (SELECT 1 FROM "FleetAssetProfile" p WHERE p."assetCode" = code) AS listed, NULLIF(trim(entry->>'customer_name'), '') AS customer, entry->>'condition' AS condition, NULLIF(trim(entry->>'technician'), '') AS technician
      FROM (SELECT "recordKey" AS code, payload->>'asset_type' AS type, payload FROM "HandoffRecord"
            WHERE dataset = 'fleet_asset' AND strpos(payload::text, ${`"${ref}"`}) > 0) asset,
        LATERAL (SELECT payload->'calibration_history' AS list UNION ALL SELECT payload->'rental_usage') lists,
        LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(list) = 'array' THEN list ELSE '[]'::jsonb END) entry
      WHERE entry->>'submission_number' = ${ref} ORDER BY code`;
    const only = (names: Array<string | null>) => {
      const [name, ...others] = new Set(names.filter(Boolean));
      return others.length ? null : (name ?? null);
    };
    return { lines, customer: only(lines.map((line) => line.customer)), technician: only(lines.map((line) => line.technician)) };
  }

  private async clientForm(row: Submission, values: Record<string, unknown>, onRecord: Pick<Filing, 'time' | 'place'> | null, details?: DetailRow[], known?: Map<string, string>) {
    const kind = kindOf(row);
    const layout: FormLayout = (await formLayout(CLIENT_FORMS[kind]?.[0] ?? kind)) ?? { sections: [] };
    const [rows, pictures] = await Promise.all([
      details ?? this.details([row]),
      known ?? (row.workOrderCode ? linkedWorkOrderPhotos(this.prisma, row.workOrderCode).then(byNumber) : new Map<string, string>()),
    ]);
    const answers = this.answers(kind, layout, row, values, rows);
    const { header } = answers;
    const own = filingIn([
      header, Object.fromEntries(answers.other.map((one) => [one.question, one.text])),
      { 'SUBMISSION TIME': values.submission_time, 'SUBMISSION LOCATION': values.submission_location },
    ]);
    const filedOn = dayOf(row.submittedAt);
    const filing: Filing = { by: row.submittedByName, day: filedOn, time: own.time ?? onRecord?.time, place: own.place ?? onRecord?.place };
    const body = formBody(layout, answers, filedOn, pictures, (question) => {
      if (question === 'TECHNICIAN SIGNATURE') return header['TECHNICIAN NAME'] || row.submittedByName;
      if (question === 'COMPANY REP SIGNATURE') return header['COMPANY REP NAME'] || null;
      return null;
    }, filing);
    return { body, filing, sentFrom: sentFromElsewhere(own.place, onRecord?.place) };
  }

  /** The client's rows of these JSAs and permits to work, in one read. */
  private async details(forms: Submission[]): Promise<DetailRow[]> {
    const numbers = forms.filter((row) => DETAILS[kindOf(row)]).map(numberOf);
    if (!numbers.length) return [];
    return this.prisma.$queryRaw<DetailRow[]>`
      SELECT dataset, payload FROM "HandoffRecord"
      WHERE dataset IN ('supp_jsa_details', 'supp_jsa_calibration_due_dates', 'supp_permit_to_work_details') AND payload->>'submission_number' = ANY(${numbers})`;
  }

  private answers(kind: string, layout: FormLayout, row: Submission, values: Record<string, unknown>, details: DetailRow[]): FormAnswers {
    const dataset = DETAILS[kind];
    if (!dataset) return answersFromPermit(layout, values);
    const number = numberOf(row);
    // Short numbers ("00013") repeat across forms: their rows must also carry this work order.
    const rows = details.filter(
      ({ dataset: from, payload }) =>
        (from === dataset || (kind === 'JSA' && from === 'supp_jsa_calibration_due_dates')) &&
        payload.submission_number === number &&
        (number.includes('-') || payload.wo_number === (row.workOrderCode ?? '')),
    );
    const answers = answersFromRows(layout, rows.filter((r) => r.dataset === dataset).map((r) => r.payload));
    // Answers the client keeps apart from the form's own rows.
    const apart: Record<string, unknown> = {};
    if (kind === 'PERMIT_TO_WORK') apart['PERMIT TYPE'] = text(values.permit_type).split(/;\s*/).join('\n');
    const calibration = rows.find((r) => r.dataset !== dataset)?.payload;
    if (calibration) {
      // Every row of the client's file says YES (a due date follows a YES), so the packed rows leave it out.
      apart['IS YOUR 4 GAS IN CALIBRATION?'] = calibration.in_calibration_answer ?? 'YES';
      apart['CALIBRATION DUE DATE'] = calibration.calibration_due_raw;
    }
    for (const [question, value] of Object.entries(apart)) if (text(value)) answers.header[question] ??= text(value);
    return answers;
  }

  private appRound(row: Submission, { values, meta }: { values: Prisma.JsonValue; meta: Prisma.JsonValue }): AppRound & { place: Place | null; filledAt: Date | null; note: string | null } {
    const kept = (meta ?? {}) as { signatureUrl?: string; capturedAt?: unknown; note?: string; gps?: { lat?: unknown; lng?: unknown } | null };
    const { lat, lng } = kept.gps ?? {};
    return {
      // As the form was when it was filled in; later versions may ask other things.
      definition: definitionOf(meta, row.form),
      values: (values ?? {}) as Record<string, unknown>,
      signatureUrl: kept.signatureUrl,
      place: typeof lat === 'number' && typeof lng === 'number' ? { lat, lng } : null,
      filledAt: day(kept.capturedAt),
      note: kept.note ?? null,
    };
  }

  private appForm(row: Submission, { definition, values, signatureUrl, place }: ReturnType<FormsService['appRound']>, sentAt = row.submittedAt): FormBody {
    const body = appFormBody(definition, values, row.submittedByName, { by: row.submittedByName, day: sentAt && yardYmd(sentAt), place });
    if (signatureUrl) {
      body.sections.push({
        title: 'Signature',
        items: [{ question: 'Signature', kind: 'signature', text: null, photos: [{ url: signatureUrl }], signer: row.submittedByName }],
        blank: [],
        notHeld: [],
      });
    }
    return body;
  }
}
