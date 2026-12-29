import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type SafetyFormSubmission } from '@prisma/client';
import { linkedWorkOrderPhotos } from '../common/r2-media';
import { normalizeDefinition, type MobileDefinition } from '../mobile/mobile-form-schema';
import { PrismaService } from '../prisma/prisma.service';
import { formLayout, type FormLayout } from './form-layouts';
import { answersFromPermit, answersFromRows, appFormBody, formBody, type FormAnswers, type FormBody } from './form-view';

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
const REVIEWED = /JSA|JOB SAFETY|PERMIT|PTW/i;

type Row = { source_row?: number; fields?: Record<string, unknown> };
type Submission = SafetyFormSubmission & { form: { code: string; title: string; definition: Prisma.JsonValue } };

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const isClient = (code: string) => code === JSA || code === PERMITS;
const formName = (form: { code: string; title: string }, name: string | null) =>
  form.code === JSA ? CLIENT_FORMS.JSA[1] : ((form.code === PERMITS && name && CLIENT_FORMS[name]?.[1]) || form.title);
/** JSAs and permits, the client's and the phone app's. */
const jsaOrPermit: Prisma.SafetyFormSubmissionWhereInput = {
  status: { not: 'DRAFT' },
  form: {
    OR: [
      { code: { in: [JSA, PERMITS] } },
      ...['JSA', 'JOB SAFETY', 'PERMIT'].map((word) => ({ title: { contains: word, mode: 'insensitive' as const } })),
    ],
  },
};
const listed = {
  id: true, code: true, submissionNumber: true, formName: true, status: true, submittedAt: true, submittedByName: true,
  workOrderId: true, workOrderCode: true, customerName: true, form: { select: { code: true, title: true } },
} satisfies Prisma.SafetyFormSubmissionSelect;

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

  async list(query: { customerId?: string; q?: string; page?: string; pageSize?: string }) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 25));
    const q = query.q?.trim();
    const and: Prisma.SafetyFormSubmissionWhereInput[] = [jsaOrPermit];
    if (query.customerId) {
      // A form carries its job's id; the customer is the job's.
      const jobs = await this.prisma.workOrder.findMany({ where: { customerId: query.customerId }, select: { id: true } });
      and.push({ workOrderId: { in: jobs.map((job) => job.id) } });
    }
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

  async one(id: string) {
    const row = await this.prisma.safetyFormSubmission.findUnique({
      where: { id },
      include: { form: { select: { code: true, title: true, definition: true } } },
    });
    if (!row) throw new NotFoundException('Form not found');
    const [job, employee] = await Promise.all([
      row.workOrderId
        ? this.prisma.workOrder.findUnique({ where: { id: row.workOrderId }, select: { id: true, code: true, customer: { select: { id: true, name: true } } } })
        : null,
      row.submittedById ? this.prisma.employee.findUnique({ where: { id: row.submittedById }, select: { id: true } }) : null,
    ]);
    const client = isClient(row.form.code);
    const values = (row.values ?? {}) as Record<string, unknown>;
    const body = client ? await this.clientForm(row, values) : this.appForm(row, values);
    return {
      data: {
        id: row.id,
        number: row.submissionNumber ?? row.code,
        name: formName(row.form, row.formName),
        source: client ? ('CLIENT_HISTORY' as const) : ('MOBILE' as const),
        // The client's own word for it; their permits carry none.
        status: client ? text(values.status) || null : row.status,
        filedAt: row.submittedAt,
        filedTime: text(values.submission_time) || null,
        filedBy: row.submittedByName ? { name: row.submittedByName, employeeId: employee?.id ?? null } : null,
        location: row.locationLabel,
        links: {
          workOrder: job ? { id: job.id, code: job.code } : row.workOrderCode ? { id: null, code: row.workOrderCode } : null,
          customer: job?.customer ?? (row.customerName ? { id: null, name: row.customerName } : null),
        },
        // Forms from the app are approved or sent back on the review page.
        reviewHref:
          !client && row.status !== 'DRAFT' && REVIEWED.test(`${row.form.title} ${row.form.code}`)
            ? `/safety/permits/${encodeURIComponent(row.code)}`
            : null,
        ...body,
      },
    };
  }

  private async clientForm(row: Submission, values: Record<string, unknown>): Promise<FormBody> {
    const kind = row.form.code === JSA ? 'JSA' : (row.formName ?? text(values.source_form));
    const layout: FormLayout = (await formLayout(CLIENT_FORMS[kind]?.[0] ?? kind)) ?? { sections: [] };
    const [answers, photos] = await Promise.all([
      this.answers(kind, layout, row, values),
      row.workOrderCode ? linkedWorkOrderPhotos(this.prisma, row.workOrderCode) : [],
    ]);
    // Pictures belong to an answer by the client's value number, the name of the stored file.
    const pictures = new Map(photos.map((photo): [string, string] => [photo.url.match(/\/(\d+)\.\w+$/)?.[1] ?? '', photo.url]));
    const { header } = answers;
    return formBody(layout, answers, row.submittedAt?.toISOString().slice(0, 10) ?? null, pictures, (question) => {
      if (question === 'TECHNICIAN SIGNATURE') return header['TECHNICIAN NAME'] || row.submittedByName;
      if (question === 'COMPANY REP SIGNATURE') return header['COMPANY REP NAME'] || null;
      return null;
    });
  }

  private async answers(kind: string, layout: FormLayout, row: Submission, values: Record<string, unknown>): Promise<FormAnswers> {
    if (kind !== 'JSA' && kind !== 'PERMIT_TO_WORK') return answersFromPermit(layout, values);
    const number = row.submissionNumber ?? text(values.submission_number);
    const dataset = kind === 'JSA' ? 'supp_jsa_details' : 'supp_permit_to_work_details';
    // Short numbers ("00013") repeat across forms: their rows must also carry this work order.
    const rows = await this.prisma.$queryRaw<Array<{ dataset: string; payload: Row & Record<string, unknown> }>>`
      SELECT dataset, payload FROM "HandoffRecord"
      WHERE dataset IN (${dataset}, ${kind === 'JSA' ? 'supp_jsa_calibration_due_dates' : dataset}) AND payload->>'submission_number' = ${number}
        AND (${number.includes('-')} OR payload->>'wo_number' = ${row.workOrderCode ?? ''})`;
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

  private appForm(row: Submission, values: Record<string, unknown>): FormBody {
    const meta = (row.meta ?? {}) as { definition?: MobileDefinition; signatureUrl?: string };
    // As the form was when it was filled in; later versions may ask other things.
    const definition = Array.isArray(meta.definition?.sections) ? meta.definition : normalizeDefinition(row.form.definition);
    const body = appFormBody(definition, values, row.submittedByName);
    if (meta.signatureUrl) {
      body.sections.push({
        title: 'Signature',
        items: [{ question: 'Signature', kind: 'signature', text: null, photos: [{ url: meta.signatureUrl }], signer: row.submittedByName }],
        blank: [],
        notHeld: [],
      });
    }
    return body;
  }
}
