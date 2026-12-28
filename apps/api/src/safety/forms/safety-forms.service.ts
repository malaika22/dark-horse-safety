import {
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma, SafetyFormStatus, type SafetyForm } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { linkedWorkOrderPhotos } from '../../common/r2-media';
import { yardDayRangeWhere, yardYmd } from '../../common/utils/yard-time.util';
import { jsaDetail } from '../records/jsa-details';
import {
  SafetyFormListQueryDto,
  SafetySubmissionListQueryDto,
  UpdateSafetyFormDto,
} from './dto/safety-form.dto';

export type SafetyFieldType =
  | 'TEXT'
  | 'NUMBER'
  | 'STATIC_TEXT'
  | 'CALCULATOR'
  | 'RATING'
  | 'DROPDOWN'
  | 'SINGLE_CHOICE'
  | 'MULTIPLE_CHOICES'
  | 'PHOTO'
  | 'SIGNATURE'
  | 'DRAWING'
  | 'STATIC_IMAGE'
  | 'DATE'
  | 'TIME'
  | 'GPS'
  | 'CHECKBOX'
  | 'LINK'
  | 'MIRROR'
  | 'BARCODE';

export type SafetyFormField = {
  id: string;
  type: SafetyFieldType | string;
  label: string;
  placeholder?: string;
  required?: boolean;
  options?: string[];
};

export type SafetyFormSection = {
  id: string;
  title: string;
  required?: boolean;
  fields: SafetyFormField[];
};

export type SafetyFormDefinition = {
  sections: SafetyFormSection[];
};

export const FIELD_LIBRARY = [
  {
    category: 'TEXT & NUMBER',
    items: [
      { type: 'TEXT', label: 'TEXT' },
      { type: 'NUMBER', label: 'NUMBER' },
      { type: 'STATIC_TEXT', label: 'STATIC TEXT' },
      { type: 'CALCULATOR', label: 'CALCULATOR' },
      { type: 'RATING', label: 'RATING' },
    ],
  },
  {
    category: 'CHOICES',
    items: [
      { type: 'DROPDOWN', label: 'DROPDOWNS' },
      { type: 'SINGLE_CHOICE', label: 'SINGLE CHOICE' },
      { type: 'MULTIPLE_CHOICES', label: 'MULTIPLE CHOICES' },
    ],
  },
  {
    category: 'MULTIMEDIA',
    items: [
      { type: 'PHOTO', label: 'PHOTO' },
      { type: 'SIGNATURE', label: 'SIGNATURE' },
      { type: 'DRAWING', label: 'DRAWING' },
      { type: 'STATIC_IMAGE', label: 'STATIC IMAGE' },
    ],
  },
  {
    category: 'TIME, DATE, LOCATION',
    items: [
      { type: 'DATE', label: 'DATE' },
      { type: 'TIME', label: 'TIME' },
      { type: 'GPS', label: 'GPS' },
    ],
  },
  {
    category: 'OTHER',
    items: [
      { type: 'CHECKBOX', label: 'CHECKBOX' },
      { type: 'LINK', label: 'LINK' },
      { type: 'MIRROR', label: 'MIRROR' },
      { type: 'BARCODE', label: 'BARCODE' },
    ],
  },
] as const;

// Sample form and submission earlier builds recreated on every request; cleaned up once at startup.
const DEMO_FORM_CODE = 'SF-000001';
const DEMO_SUBMISSION_CODE = 'SUB-20260918-001';

/** The client's GoCanvas forms (load-handoff-links.cjs): history, read-only here. */
export const isClientForm = (code: string) => code.startsWith('SF-HANDOFF-');
const CLIENT_READ_ONLY =
  "GoCanvas form from the client's history: read-only. Its questions were not captured; each submission shows its own answers.";

function asDefinition(v: unknown): SafetyFormDefinition {
  if (v && typeof v === 'object' && Array.isArray((v as any).sections)) {
    return v as SafetyFormDefinition;
  }
  return { sections: [] };
}

/** "SEP 24, 2026": the yard day; date-only values (UTC midnight) keep their UTC day. */
export function formatPreviewDate(d: Date) {
  return new Date(`${yardYmd(d)}T00:00:00.000Z`)
    .toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    })
    .toUpperCase();
}

type Answer = { label: string; value: string };
type Check = { title: string; note: string; status: string };
type Table = { title: string; columns: string[]; rows: string[][] };
type Signoff = { name: string; role: string; meta: string; status: string };
export type SubmissionDetail = {
  fields: Answer[];
  sections: Array<{ title: string; items: Check[] }>;
  tables: Table[];
  signoffs: Signoff[];
  mediaIds: Set<string>;
  gps: string | null;
};

const text = (v: unknown) =>
  typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
    ? String(v).trim()
    : '';
const label = (key: string) =>
  key.replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
const mediaId = (v: string) =>
  v.match(/gocanvas\.com\/values\/(\d+)/i)?.[1] ?? null;
// Shown in the preview header (or as the GPS line), not again as answers.
const HEADER_KEYS = new Set([
  'date',
  'status',
  'technician',
  'wo_number',
  'wo_reference_raw',
  'submission_number',
  'source_file',
  'source_form',
  'permit_type',
  'form_version',
  'submission_location',
]);

/** A GoCanvas permit's own answers (seed ptw_forms): scalar answers, signatures, and its lists (personnel, entry log, readings). */
export function permitDetail(
  values: Record<string, unknown>,
): SubmissionDetail {
  const detail: SubmissionDetail = {
    fields: [],
    sections: [],
    tables: [],
    signoffs: [],
    mediaIds: new Set(),
    gps: text(values.submission_location) || null,
  };
  for (const [key, raw] of Object.entries(values)) {
    if (HEADER_KEYS.has(key)) continue;
    if (Array.isArray(raw)) {
      const rows = raw.filter(
        (row): row is Record<string, unknown> =>
          Boolean(row) && typeof row === 'object',
      );
      const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))];
      if (!rows.length || !keys.length) continue;
      detail.tables.push({
        title: label(key),
        columns: keys.map(label),
        rows: rows.map((row) =>
          keys.map((k) => {
            const id = mediaId(text(row[k]));
            if (id) detail.mediaIds.add(id);
            return id ? 'SIGNED' : text(row[k]) || '—';
          }),
        ),
      });
      continue;
    }
    const value = text(raw);
    if (!value) continue;
    const id = mediaId(value);
    if (id) {
      detail.mediaIds.add(id);
      if (/signature/i.test(key))
        detail.signoffs.push({
          name: label(key).replace(/ SIGNATURE$/, ''),
          role: 'SIGNATURE',
          meta: 'ON THE FORM',
          status: 'SIGNED',
        });
      continue;
    }
    detail.fields.push({ label: label(key), value });
  }
  return detail;
}

/**
 * A GoCanvas form exported one row per section line (supp_permit_to_work_details: PERMIT TO WORK). A field with one
 * value across the sections is the form's header; the rest are its section's lines (gas readings, duties, entry log).
 */
export function gridDetail(
  rows: Array<{ source_row?: number; fields?: Record<string, unknown> }>,
): SubmissionDetail {
  const detail: SubmissionDetail = {
    fields: [],
    sections: [],
    tables: [],
    signoffs: [],
    mediaIds: new Set(),
    gps: null,
  };
  const sorted = [...rows].sort(
    (a, b) => (a.source_row ?? 0) - (b.source_row ?? 0),
  );
  const bySection = new Map<string, Array<Record<string, unknown>>>();
  const seen = new Map<
    string,
    { values: Set<string>; sections: Set<string> }
  >();
  for (const { fields = {} } of sorted) {
    const section = text(fields['Section Name']);
    bySection.set(section, [...(bySection.get(section) ?? []), fields]);
    for (const [key, raw] of Object.entries(fields)) {
      const value = text(raw);
      if (key === 'Section Name' || !value) continue;
      const entry = seen.get(key) ?? {
        values: new Set<string>(),
        sections: new Set<string>(),
      };
      entry.values.add(value);
      entry.sections.add(section);
      seen.set(key, entry);
    }
  }
  const header = (key: string) => {
    const entry = seen.get(key);
    return (
      Boolean(entry) &&
      entry!.values.size === 1 &&
      (entry!.sections.size > 1 || bySection.size === 1)
    );
  };
  const cell = (key: string, value: string) => {
    const id = mediaId(value);
    if (!id) return value;
    detail.mediaIds.add(id);
    return /SIGNATURE|TECHNICIAN #/i.test(key) ? 'SIGNED' : 'PHOTO';
  };
  for (const [key, entry] of seen) {
    if (!header(key)) continue;
    const value = [...entry.values][0];
    const shown = cell(key, value);
    if (shown === 'SIGNED')
      detail.signoffs.push({
        name: key.toUpperCase(),
        role: 'SIGNATURE',
        meta: 'ON THE FORM',
        status: 'SIGNED',
      });
    else if (shown !== 'PHOTO')
      detail.fields.push({ label: key.toUpperCase(), value });
  }
  for (const [section, lines] of bySection) {
    const columns = [...new Set(lines.flatMap((f) => Object.keys(f)))].filter(
      (key) => seen.has(key) && !header(key),
    );
    if (!columns.length) continue;
    detail.tables.push({
      title: section.toUpperCase() || 'LINES',
      columns: columns.map((key) => key.toUpperCase()),
      rows: lines.map((f) =>
        columns.map((key) => (text(f[key]) ? cell(key, text(f[key])) : '—')),
      ),
    });
  }
  return detail;
}

/** An app-built form's answers: its own questions with the values keyed by field id. */
function appDetail(
  definition: SafetyFormDefinition,
  values: Record<string, unknown>,
): SubmissionDetail {
  const fields = definition.sections.flatMap((section) =>
    section.fields
      .map((field) => ({ label: field.label, value: text(values[field.id]) }))
      .filter((field) => field.value),
  );
  return {
    fields,
    sections: [],
    tables: [],
    signoffs: [],
    mediaIds: new Set(),
    gps: null,
  };
}

const PHONE =
  /(?<!\d)(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/g;
/** Restricted: phone numbers in free text show their last 4 ("•••• 2512") unless an admin reveals them. */
export function maskPhones(value: string) {
  return value.replace(PHONE, (m) => `•••• ${m.replace(/\D/g, '').slice(-4)}`);
}

function masked(detail: SubmissionDetail): SubmissionDetail {
  return {
    ...detail,
    fields: detail.fields.map((f) =>
      f.label === 'GPS' ? f : { ...f, value: maskPhones(f.value) },
    ),
    sections: detail.sections.map((s) => ({
      ...s,
      items: s.items.map((i) => ({
        ...i,
        title: maskPhones(i.title),
        note: maskPhones(i.note),
      })),
    })),
    tables: detail.tables.map((t) => ({
      ...t,
      rows: t.rows.map((row) => row.map(maskPhones)),
    })),
    signoffs: detail.signoffs.map((p) => ({ ...p, meta: maskPhones(p.meta) })),
  };
}

@Injectable()
export class SafetyFormsService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    try {
      await this.prisma.safetyFormSubmission.deleteMany({
        where: { code: DEMO_SUBMISSION_CODE },
      });
      // Delete the sample form only if nobody filed against it; otherwise archive it.
      await this.prisma.safetyForm.deleteMany({
        where: { code: DEMO_FORM_CODE, submissions: { none: {} } },
      });
      await this.prisma.safetyForm.updateMany({
        where: {
          code: DEMO_FORM_CODE,
          status: { not: SafetyFormStatus.ARCHIVED },
        },
        data: { status: SafetyFormStatus.ARCHIVED },
      });
    } catch {
      // DB may not be migrated yet during boot
    }
  }

  async list(query: SafetyFormListQueryDto) {
    const where: Prisma.SafetyFormWhereInput = {};
    if (query.status) {
      where.status = query.status as SafetyFormStatus;
    }
    if (query.q?.trim()) {
      const q = query.q.trim();
      where.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { code: { contains: q, mode: 'insensitive' } },
      ];
    }

    const items = await this.prisma.safetyForm.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      include: { _count: { select: { submissions: true } } },
    });

    return {
      data: {
        items: items.map((f) => ({
          ...this.formHead(f),
          submissionCount: f._count.submissions,
        })),
        total: items.length,
        fieldLibrary: FIELD_LIBRARY,
      },
    };
  }

  /** The form as every screen shows it. A client form's version is the loader's default, not the client's: left out. */
  private formHead(f: SafetyForm) {
    const client = isClientForm(f.code);
    return {
      id: f.id,
      code: f.code,
      title: f.title,
      version: client ? null : f.version,
      status: f.status,
      clientHistory: client,
      readOnlyReason: client ? CLIENT_READ_ONLY : null,
      updatedAt: f.updatedAt.toISOString(),
      updatedByName: f.updatedByName,
    };
  }

  private detail(form: SafetyForm) {
    const definition = asDefinition(form.definition);
    return {
      data: {
        ...this.formHead(form),
        sections: definition.sections,
        definition,
        fieldLibrary: FIELD_LIBRARY,
        createdAt: form.createdAt.toISOString(),
      },
    };
  }

  private async findForm(id: string) {
    const form = await this.prisma.safetyForm.findFirst({
      where: { OR: [{ id }, { code: id }] },
    });
    if (!form) throw new NotFoundException('Form not found');
    return form;
  }

  async getOne(id: string) {
    return this.detail(await this.findForm(id));
  }

  /** `actor`: the signed-in user who saves it. The client's GoCanvas forms are history and stay as loaded. */
  async update(id: string, dto: UpdateSafetyFormDto, actor: string) {
    const form = await this.findForm(id);
    if (isClientForm(form.code)) throw new ConflictException(CLIENT_READ_ONLY);

    const current = asDefinition(form.definition);
    const nextDefinition: SafetyFormDefinition = dto.sections
      ? { sections: dto.sections }
      : dto.definition
        ? asDefinition(dto.definition)
        : current;

    const updated = await this.prisma.safetyForm.update({
      where: { id: form.id },
      data: {
        ...(dto.title != null ? { title: dto.title.trim() } : {}),
        ...(dto.version != null ? { version: dto.version } : {}),
        ...(dto.status != null ? { status: dto.status } : {}),
        definition: nextDefinition as unknown as Prisma.InputJsonValue,
        updatedByName: actor,
      },
    });
    return this.detail(updated);
  }

  /**
   * One form's submissions, newest first (code breaks ties on a day), a page at a time. `type`: the GoCanvas form
   * (CONFINED_SPACE_PERMIT, HOT_WORK_PERMIT, ...; JSA or JSA-NEW on the JSA form). `typeCounts` covers the whole form.
   */
  async submissions(id: string, query: SafetySubmissionListQueryDto) {
    const form = await this.findForm(id);
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 25));
    const and: Prisma.SafetyFormSubmissionWhereInput[] = [{ formId: form.id }];
    const q = query.q?.trim();
    if (q) {
      and.push({
        OR: (
          [
            'submissionNumber',
            'code',
            'workOrderCode',
            'submittedByName',
            'customerName',
            'locationLabel',
          ] as const
        ).map((field) => ({
          [field]: { contains: q, mode: 'insensitive' },
        })),
      });
    }
    if (query.type === 'JSA')
      and.push({ submissionNumber: { endsWith: '-JSA' } });
    else if (query.type === 'JSA-NEW')
      and.push({ NOT: { submissionNumber: { endsWith: '-JSA' } } });
    else if (query.type) and.push({ formName: query.type });
    if (query.from || query.to) {
      and.push(
        yardDayRangeWhere(
          'submittedAt',
          query.from || '1900-01-01',
          query.to || '2999-12-31',
        ),
      );
    }
    const where = { AND: and };
    const jsa = form.code === 'SF-HANDOFF-JSA';
    const [rows, total, counts] = await Promise.all([
      this.prisma.safetyFormSubmission.findMany({
        where,
        orderBy: [
          { submittedAt: query.dir === 'asc' ? 'asc' : 'desc' },
          { code: query.dir === 'asc' ? 'asc' : 'desc' },
        ],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          code: true,
          submissionNumber: true,
          formName: true,
          workOrderId: true,
          workOrderCode: true,
          customerName: true,
          locationLabel: true,
          submittedByName: true,
          submittedAt: true,
          status: true,
        },
      }),
      this.prisma.safetyFormSubmission.count({ where }),
      this.prisma.$queryRaw<Array<{ type: string; count: number }>>`
        SELECT CASE WHEN ${jsa} THEN CASE WHEN "submissionNumber" LIKE '%-JSA' THEN 'JSA' ELSE 'JSA-NEW' END
                    ELSE COALESCE("formName", 'NOT RECORDED') END AS type, count(*)::int AS count
        FROM "SafetyFormSubmission" WHERE "formId" = ${form.id} GROUP BY 1 ORDER BY 2 DESC, 1`,
    ]);
    return {
      data: {
        items: rows.map((row) => ({
          ...row,
          type: jsa
            ? row.submissionNumber?.endsWith('-JSA')
              ? 'JSA'
              : 'JSA-NEW'
            : row.formName,
          submittedAt: row.submittedAt?.toISOString() ?? null,
        })),
        total,
        page,
        pageSize,
        typeCounts: counts,
      },
    };
  }

  /** The submission's own answers, read from the DB when it is opened (nothing of this is kept in memory). */
  private async submissionDetail(
    form: SafetyForm,
    submission: {
      submissionNumber: string | null;
      workOrderCode: string | null;
      values: Prisma.JsonValue;
    },
  ): Promise<SubmissionDetail> {
    const values = (submission.values ?? {}) as Record<string, unknown>;
    const number =
      submission.submissionNumber ?? text(values.submission_number);
    let detail: SubmissionDetail;
    if (form.code === 'SF-HANDOFF-JSA') {
      // Short JSA-NEW numbers ("00013") repeat across forms: their rows must also carry this work order.
      const rows = number
        ? await this.prisma.$queryRaw<
            Array<{
              payload: {
                source_row?: number;
                fields?: Record<string, unknown>;
              };
            }>
          >`
            SELECT payload FROM "HandoffRecord" WHERE dataset = 'supp_jsa_details' AND payload->>'submission_number' = ${number}
              AND (${number.includes('-')} OR payload->>'wo_number' = ${submission.workOrderCode ?? ''})`
        : [];
      const jsa = jsaDetail(
        rows.map((row) => row.payload),
        null,
      );
      detail = {
        fields: jsa.fields,
        sections: jsa.sections,
        tables: [],
        signoffs: jsa.signoffs,
        mediaIds: jsa.mediaIds,
        gps: jsa.fields.find((f) => f.label === 'GPS')?.value ?? null,
      };
    } else if (isClientForm(form.code)) {
      // PERMIT TO WORK answers are in the supplement rows (its seed values hold only the header); the others in values.
      const rows = number
        ? await this.prisma.$queryRaw<
            Array<{
              payload: {
                source_row?: number;
                fields?: Record<string, unknown>;
              };
            }>
          >`
            SELECT payload FROM "HandoffRecord" WHERE dataset = 'supp_permit_to_work_details' AND payload->>'submission_number' = ${number}
              AND (${number.includes('-')} OR payload->>'wo_number' = ${submission.workOrderCode ?? ''})`
        : [];
      detail = rows.length
        ? {
            ...gridDetail(rows.map((row) => row.payload)),
            gps: text(values.submission_location) || null,
          }
        : permitDetail(values);
    } else {
      detail = appDetail(asDefinition(form.definition), values);
    }
    if (!detail.gps && number) {
      const [gps] = await this.prisma.$queryRaw<
        Array<{ lat: string | null; lng: string | null }>
      >`
        SELECT payload->>'latitude' AS lat, payload->>'longitude' AS lng FROM "HandoffRecord"
        WHERE dataset = 'supp_form_gps' AND payload->>'submission_number' = ${number} AND payload->>'latitude' IS NOT NULL LIMIT 1`;
      if (gps?.lat && gps.lng) detail.gps = `${gps.lat},${gps.lng}`;
    }
    return detail;
  }

  /** `reveal`: an admin asked to see the phone numbers on the form (else last 4 only). */
  async preview(
    id: string,
    submissionId?: string,
    reveal = false,
    canReveal = false,
  ) {
    const form = await this.findForm(id);

    const submission = submissionId
      ? await this.prisma.safetyFormSubmission.findFirst({
          where: {
            formId: form.id,
            OR: [{ id: submissionId }, { code: submissionId }],
          },
        })
      : await this.prisma.safetyFormSubmission.findFirst({
          where: { formId: form.id },
          orderBy: [{ submittedAt: 'desc' }, { code: 'desc' }],
        });

    if (!submission) throw new NotFoundException('Submission not found');

    const values = (submission.values ?? {}) as Record<string, unknown>;
    const full = await this.submissionDetail(form, submission);
    const detail = reveal ? full : masked(full);
    const photos =
      detail.mediaIds.size && submission.workOrderCode
        ? (await linkedWorkOrderPhotos(this.prisma, submission.workOrderCode))
            .filter((photo) =>
              detail.mediaIds.has(photo.url.match(/\/(\d+)\.\w+$/)?.[1] ?? ''),
            )
            .map((photo) => ({
              url: photo.url,
              kind: photo.kind ?? 'PHOTO',
              columnName: (photo.columnName ?? 'PHOTO').toUpperCase(),
            }))
        : [];
    const isJsa = form.code === 'SF-HANDOFF-JSA';

    return {
      data: {
        form: {
          id: form.id,
          code: form.code,
          title: form.title,
          version: this.formHead(form).version,
        },
        submission: {
          id: submission.id,
          code: submission.code,
          submissionNumber: submission.submissionNumber,
          status: submission.status,
          clientStatus: text(values.status) || null,
          formType: isJsa
            ? submission.submissionNumber?.endsWith('-JSA')
              ? 'JSA'
              : 'JSA-NEW'
            : label(submission.formName ?? form.title),
          formVersion: text(values.form_version) || null,
          workOrderId: submission.workOrderId,
          workOrderCode: submission.workOrderCode,
          customerName: submission.customerName,
          locationLabel: submission.locationLabel,
          submittedByName: submission.submittedByName,
          submittedAt: submission.submittedAt?.toISOString() ?? null,
          lockedAt: submission.lockedAt?.toISOString() ?? null,
        },
        answers: {
          fields: detail.fields.filter((f) => f.label !== 'GPS'),
          sections: detail.sections,
          tables: detail.tables,
          signoffs: detail.signoffs,
          photos,
          gps: detail.gps,
        },
        masked: !reveal,
        canReveal,
        printTitle: `${form.title} · PRINT PREVIEW`,
        previewDate: formatPreviewDate(
          submission.submittedAt ?? submission.createdAt,
        ),
      },
    };
  }
}
