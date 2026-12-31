import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AdditionalFormStatus,
  CrmRecordStatus,
  Prisma,
  SafetyFormStatus,
  type SafetyForm,
} from '@prisma/client';
import {
  storedSections,
  WOULD_EMPTY,
  wouldEmpty,
} from '../../mobile/mobile-form-schema';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { RecordEventsService } from '../../common/services/record-events.service';
import { READY_FORMS } from '../../forms/ready-form-templates';
import { readyFormCode, readyTemplateOf } from '../../forms/ready-forms';
import { isRequiredForm, requiredFormsOf } from '../../forms/required-forms';
import { PrismaService } from '../../prisma/prisma.service';
import { linkedWorkOrderPhotos } from '../../common/r2-media';
import { yardDayRangeWhere, yardYmd } from '../../common/utils/yard-time.util';
import { jsaDetail } from '../records/jsa-details';
import {
  SafetyFormListQueryDto,
  SafetySubmissionListQueryDto,
  UpdateSafetyFormDto,
} from './dto/safety-form.dto';
import { neverAsked, notPublishable } from './form-publishing';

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
  visibleWhen?: { field: string; equals: unknown } | null;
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

/** The client's GoCanvas forms (load-handoff-links.cjs): history, read-only here. */
export const isClientForm = (code: string) => code.startsWith('SF-HANDOFF-');
/**
 * "SF-HOT-WORK-CHECK". Never a client form's code ("Handoff checklist" would be read-only), nor one of a ready template
 * ("Ready JSA" would be filed as a JSA).
 */
export const formCode = (title: string) => {
  const slug = title
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .slice(0, 24)
    .replace(/^-|-$/g, '');
  return `SF-${/^(?:HANDOFF|READY|FIELD)\b/.test(slug) ? 'FORM-' : ''}${slug || 'FORM'}`;
};
const CLIENT_READ_ONLY =
  "GoCanvas form from the client's history: read-only. Its questions were not captured; each submission shows its own answers.";

function asDefinition(v: unknown): SafetyFormDefinition {
  return { sections: storedSections(v) as SafetyFormSection[] };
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
  'submission_time',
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

@Injectable()
export class SafetyFormsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: RecordEventsService,
  ) {}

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

  private async findForm(id: string) {
    const form = await this.prisma.safetyForm.findFirst({
      where: { OR: [{ id }, { code: id }] },
    });
    if (!form) throw new NotFoundException('Form not found');
    return form;
  }

  async getOne(id: string) {
    const form = await this.findForm(id);
    const definition = asDefinition(form.definition);
    // Only a form on the phones can be needed there.
    const live = form.status === SafetyFormStatus.ACTIVE;
    const [submissionCount, neededBy] = await Promise.all([
      this.prisma.safetyFormSubmission.count({ where: { formId: form.id } }),
      live ? this.neededBy(form) : null,
    ]);
    return {
      data: {
        ...this.formHead(form),
        sections: definition.sections,
        definition,
        fieldLibrary: FIELD_LIBRARY,
        createdAt: form.createdAt.toISOString(),
        submissionCount,
        neededBy,
      },
    };
  }

  /** A draft without questions: they are added on its page, and an admin publishes it. */
  async create(asked: string, actor: string) {
    const title = asked.replace(/\s+/g, ' ').trim();
    const same = await this.prisma.safetyForm.findFirst({
      where: { title: { equals: title, mode: 'insensitive' } },
      select: { title: true, status: true },
    });
    if (same) {
      const where = {
        ACTIVE: 'It is on the phones',
        ARCHIVED: 'It was taken off the phones',
        DRAFT: 'It is a draft',
      }[same.status];
      throw new ConflictException({
        code: 'FORM_EXISTS',
        message: `There is already a form called ${same.title}. ${where}. Change that one, or give this form another name.`,
      });
    }
    const code = formCode(title);
    const taken = await this.prisma.safetyForm.count({ where: { code } });
    const { id } = await this.prisma.safetyForm.create({
      data: {
        // Two long names can start with the same letters.
        code: taken ? `${code}-${Date.now().toString(36).toUpperCase()}` : code,
        title,
        version: 'V1.0',
        definition: [],
        updatedByName: actor,
      },
    });
    return this.getOne(id);
  }

  /**
   * The ready templates, each with its forms that are there already: `older` ones were made before its questions changed,
   * and one with `differs` is another version of the same paper.
   */
  async templates() {
    const forms = await this.prisma.safetyForm.findMany({
      where: {
        OR: [{ code: { startsWith: 'SF-READY-' } }, { code: { startsWith: 'SF-FIELD-' } }],
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, code: true, title: true, status: true },
    });
    return {
      data: {
        items: READY_FORMS.map((ready) => ({
          code: ready.code,
          title: ready.title,
          about: ready.about,
          approved: ready.approved,
          sections: ready.sections,
          forms: forms.flatMap(({ code, ...form }) => {
            const made = readyTemplateOf(code);
            if (made?.template !== ready.code) return [];
            return 'differs' in made
              ? [{ ...form, older: false, differs: made.differs }]
              : [{ ...form, older: made.edition < ready.edition }];
          }),
        })),
      },
    };
  }

  /** A draft with all the questions of a ready template. A second one gets a number behind its name. */
  async createFromTemplate(code: string, actor: string) {
    const ready = READY_FORMS.find((one) => one.code === code);
    if (!ready) throw new NotFoundException('Template not found');
    const taken = new Set(
      (
        await this.prisma.safetyForm.findMany({
          where: { title: { startsWith: ready.title, mode: 'insensitive' } },
          select: { title: true },
        })
      ).map(({ title }) => title.toLowerCase()),
    );
    let title = ready.title;
    for (let n = 2; taken.has(title.toLowerCase()); n++)
      title = `${ready.title} (${n})`;
    const { id } = await this.prisma.safetyForm.create({
      data: {
        code: readyFormCode(ready.code, ready.edition),
        title,
        version: 'V1.0',
        definition: ready.sections,
        updatedByName: actor,
      },
    });
    return this.getOne(id);
  }

  /** `actor`: the signed-in user who saves it. The client's GoCanvas forms are history and stay as loaded. */
  async update(id: string, dto: UpdateSafetyFormDto, actor: string) {
    const form = await this.findForm(id);
    if (isClientForm(form.code)) throw new ConflictException(CLIENT_READ_ONLY);

    const sections =
      dto.sections ??
      (dto.definition ? storedSections(dto.definition) : undefined);
    if (sections && wouldEmpty(form.definition, sections))
      throw new ConflictException(WOULD_EMPTY);
    const lost = sections && neverAsked(sections);
    if (lost)
      throw new ConflictException({ code: 'NEVER_ASKED', message: lost });

    await this.prisma.safetyForm.update({
      where: { id: form.id },
      data: {
        ...(dto.title != null ? { title: dto.title.trim() } : {}),
        ...(dto.version != null ? { version: dto.version } : {}),
        ...(sections
          ? { definition: sections as unknown as Prisma.InputJsonValue }
          : {}),
        updatedByName: actor,
      },
    });
    return this.getOne(form.id);
  }

  /** Puts a draft on the phones, or an archived form back on them. */
  async publish(id: string, user: AuthUser) {
    const form = await this.findForm(id);
    if (isClientForm(form.code)) throw new ConflictException(CLIENT_READ_ONLY);
    if (form.status === SafetyFormStatus.ACTIVE)
      throw new ConflictException({
        code: 'ALREADY_PUBLISHED',
        message: `${form.title} is already on the phones.`,
      });
    const wrong = notPublishable(form.definition);
    if (wrong)
      throw new ConflictException({ code: 'NOT_PUBLISHABLE', message: wrong });
    return this.setStatus(form, SafetyFormStatus.ACTIVE, 'PUBLISHED', user);
  }

  /** Takes a form off the phones. Forms already filed stay as they are, and a returned one can still be corrected. */
  async archive(id: string, user: AuthUser) {
    const form = await this.findForm(id);
    if (isClientForm(form.code)) throw new ConflictException(CLIENT_READ_ONLY);
    if (form.status !== SafetyFormStatus.ACTIVE)
      throw new ConflictException({
        code: 'NOT_PUBLISHED',
        message: `${form.title} is not on the phones.`,
      });
    const { rules, jobs } = await this.neededBy(form);
    if (rules.length || jobs.length) {
      const first = (items: string[], join: string) =>
        items.slice(0, 3).join(join) + (items.length > 3 ? `${join}…` : '');
      const [one, single] = [rules.length === 1, jobs.length === 1];
      throw new ConflictException({
        code: 'FORM_IN_USE',
        message: [
          rules.length &&
            `${one ? 'A rule requires' : `${rules.length} rules require`} ${form.title} (${first(rules, '; ')}). Turn ${one ? 'it' : 'them'} off in CRM → Required Forms first.`,
          jobs.length &&
            `${single ? 'An open job still needs' : `${jobs.length} open jobs still need`} ${form.title} (${first(
              jobs.map((job) => job.code),
              ', ',
            )}). ${single ? 'It' : 'They'} could never be completed without it, so it stays on the phones until it is filed there.`,
        ]
          .filter(Boolean)
          .join(' '),
      });
    }
    return this.setStatus(
      form,
      SafetyFormStatus.ARCHIVED,
      'TAKEN_OFF_PHONES',
      user,
    );
  }

  private async setStatus(
    form: SafetyForm,
    status: SafetyFormStatus,
    action: string,
    user: AuthUser,
  ) {
    await this.prisma.$transaction(async (tx) => {
      // As it was read and checked: a save or a second click in between is refused.
      const { count } = await tx.safetyForm.updateMany({
        where: {
          id: form.id,
          status: form.status,
          updatedAt: form.updatedAt,
        },
        data: { status },
      });
      if (!count)
        throw new ConflictException({
          code: 'CHANGED_MEANWHILE',
          message: 'Someone changed this form just now. Look at it again first.',
        });
      await this.events.record(tx, {
        type: 'SAFETY_FORM',
        id: form.id,
        action,
        old: { status: form.status },
        new: { status },
        user,
      });
    });
    return this.getOne(form.id);
  }

  /**
   * What would wait for a form nobody can file any more: the rules that are on, and the open jobs it was asked of on
   * their own and that do not have it yet.
   */
  private async neededBy(form: SafetyForm) {
    const open: Prisma.WorkOrderWhereInput = {
      archivedAt: null,
      status: { notIn: [CrmRecordStatus.COMPLETE, CrmRecordStatus.ARCHIVED] },
    };
    const [rules, own, asked] = await Promise.all([
      this.prisma.formRule.findMany({
        where: {
          formId: form.id,
          archivedAt: null,
          status: CrmRecordStatus.ACTIVE,
        },
        orderBy: { createdAt: 'asc' },
        select: { jobType: true, customer: { select: { name: true } } },
      }),
      this.prisma.workOrder.findMany({
        where: { ...open, requiredForms: { some: { formId: form.id } } },
        select: { id: true, code: true },
      }),
      // Added by a request for an extra form; an older one names it in words only (required-forms requiredFormsOf).
      this.prisma.additionalFormRequest.findMany({
        where: {
          status: {
            in: [
              AdditionalFormStatus.FORM_ADDED,
              AdditionalFormStatus.APPROVED,
            ],
          },
          workOrder: open,
        },
        select: {
          formRequested: true,
          formId: true,
          workOrder: { select: { id: true, code: true } },
        },
      }),
    ]);
    const jobs = new Map(own.map((job) => [job.id, job.code]));
    for (const { formRequested, formId, workOrder } of asked)
      if (
        workOrder &&
        isRequiredForm({ formId, name: formRequested }, form)
      )
        jobs.set(workOrder.id, workOrder.code);
    const needs = await requiredFormsOf(this.prisma, [...jobs.keys()]);
    return {
      rules: rules.map(
        (rule) =>
          `${rule.customer?.name ?? 'all customers'}, ${rule.jobType ?? 'all job types'}`,
      ),
      jobs: [...jobs]
        .filter(([id]) =>
          needs
            .get(id)
            ?.some((need) => !need.filed && isRequiredForm(need, form)),
        )
        .map(([id, code]) => ({ id, code }))
        .sort((a, b) => a.code.localeCompare(b.code)),
    };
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
      meta: Prisma.JsonValue;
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
      const { gps } = (submission.meta ?? {}) as { gps?: { lat: number; lng: number } | null };
      if (gps) detail.gps = `${gps.lat}, ${gps.lng}`;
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

  async preview(id: string, submissionId?: string) {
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
    const detail = await this.submissionDetail(form, submission);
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
        printTitle: `${form.title} · PRINT PREVIEW`,
        previewDate: formatPreviewDate(
          submission.submittedAt ?? submission.createdAt,
        ),
      },
    };
  }
}
