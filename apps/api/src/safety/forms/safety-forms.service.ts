import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AdditionalFormStatus,
  CrmRecordStatus,
  Prisma,
  SafetyFormStatus,
  type SafetyForm,
  type SafetyFormVersion,
} from '@prisma/client';
import {
  definitionOf,
  storedSections,
  WOULD_EMPTY,
  wouldEmpty,
} from '../../mobile/mobile-form-schema';
import { isAdmin } from '../../auth/guards/admin.guard';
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
import { askedCount, neverAsked, phoneProblems } from './form-publishing';
import { nextVersion, sameForm, versionChanges } from './form-versions';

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

/** What a question can be. Without STATIC_IMAGE, LINK, MIRROR and CALCULATOR: nothing can set those up (form-publishing). */
export const FIELD_LIBRARY = [
  {
    category: 'TEXT & NUMBER',
    items: [
      { type: 'TEXT', label: 'TEXT' },
      { type: 'NUMBER', label: 'NUMBER' },
      { type: 'STATIC_TEXT', label: 'STATIC TEXT' },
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
/** A draft is not filed yet. */
const FILED = {
  status: { not: 'DRAFT' },
} satisfies Prisma.SafetyFormSubmissionWhereInput;
const ACTIVE_RULE = {
  archivedAt: null,
  status: CrmRecordStatus.ACTIVE,
} satisfies Prisma.FormRuleWhereInput;
const CLIENT_READ_ONLY =
  "GoCanvas form from the client's history: read-only. Its questions were not captured; each submission shows its own answers.";

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const changedMeanwhile = () =>
  new ConflictException({
    code: 'CHANGED_MEANWHILE',
    message: 'Someone changed this form just now. Look at it again first.',
  });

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
  questions: Array<{ key: string; label: string }>,
  values: Record<string, unknown>,
): SubmissionDetail {
  const fields = questions
    .map(({ key, label }) => ({ label, value: text(values[key]) }))
    .filter((field) => field.value);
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
      include: {
        _count: { select: { submissions: { where: FILED } } },
        rules: { where: ACTIVE_RULE, select: { customerId: true, jobType: true } },
      },
    });

    return {
      data: {
        items: items.map((f) => ({
          ...this.formHead(f),
          submissionCount: f._count.submissions,
          ...(isClientForm(f.code)
            ? null
            : {
                questionCount: askedCount(f.definition),
                /** How many things keep the phone from using it. */
                missing: phoneProblems(f.definition).length,
                /** ALL: a rule without customer and job type asks for it. */
                requiredOn: f.rules.some((r) => !r.customerId && !r.jobType)
                  ? 'ALL'
                  : f.rules.length
                    ? 'SOME'
                    : null,
              }),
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
      needsApproval: f.needsApproval,
      managersOnly: f.managersOnly,
      updatedAt: f.updatedAt.toISOString(),
      updatedByName: f.updatedByName,
      createdById: f.createdById,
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
    const client = isClientForm(form.code);
    const [submissionCount, neededBy, versions] = await Promise.all([
      this.prisma.safetyFormSubmission.count({
        where: { formId: form.id, ...FILED },
      }),
      live ? this.neededBy(form) : null,
      client ? [] : this.versionsOf(this.prisma, form.id),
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
        /** Why the phone can't use it as it is; empty when it can. */
        phoneCheck: client ? [] : phoneProblems(form.definition),
        /** It was on the phones before, so it has versions to look back at. */
        published: versions.length > 0,
        /** The version technicians get when it is published, or when it is changed while it is on the phones. */
        nextVersion: client
          ? null
          : live
            ? nextVersion([form.version, ...versions.map((v) => v.version)])
            : this.versionToPublish(form, versions),
      },
    };
  }

  /** Newest first. */
  private async versionsOf(db: Prisma.TransactionClient, formId: string) {
    const rows = await db.safetyFormVersion.findMany({ where: { formId } });
    const number = (version: string) =>
      Number(/^V(\d+)/i.exec(version)?.[1] ?? 0);
    return rows.sort((a, b) => number(b.version) - number(a.version));
  }

  /** An archived form that goes back as it was keeps its version; a changed one is the next. */
  private versionToPublish(form: SafetyForm, versions: SafetyFormVersion[]) {
    const last = versions.find((one) => one.version === form.version);
    return !last || sameForm(last, form)
      ? form.version
      : nextVersion(versions.map((one) => one.version));
  }

  /**
   * Every version that was on the phones, newest first: who put it there and when, what changed since the one before it,
   * and how many forms were filed on it.
   */
  async versions(id: string) {
    const form = await this.findForm(id);
    const [versions, filed] = await Promise.all([
      this.versionsOf(this.prisma, form.id),
      this.prisma.$queryRaw<Array<{ version: string | null; n: number }>>`
        SELECT meta->>'formVersion' AS version, count(*)::int AS n FROM "SafetyFormSubmission"
        WHERE "formId" = ${form.id} AND status <> 'DRAFT' GROUP BY 1`,
    ]);
    const live = form.status === SafetyFormStatus.ACTIVE;
    return {
      data: {
        items: versions.map((one, index) => {
          const before = versions[index + 1];
          return {
            version: one.version,
            title: one.title,
            publishedAt: one.publishedAt?.toISOString() ?? null,
            publishedByName: one.publishedByName,
            /** The one technicians fill in now. */
            current: live && one.version === form.version,
            filed: filed.find((row) => row.version === one.version)?.n ?? 0,
            /** Null on the first version. */
            changes: before ? versionChanges(before, one) : null,
          };
        }),
        /** Changed since it came off the phones, and not published yet. */
        unpublished:
          !live && versions[0] ? versionChanges(versions[0], form) : [],
      },
    };
  }

  /** The questions as one version had them. */
  async version(id: string, version: string) {
    const form = await this.findForm(id);
    const found = await this.prisma.safetyFormVersion.findUnique({
      where: { formId_version: { formId: form.id, version } },
    });
    if (!found)
      throw new NotFoundException('This form does not have that version');
    return {
      data: {
        id: form.id,
        version: found.version,
        title: found.title,
        sections: asDefinition(found.definition).sections,
      },
    };
  }

  /** Two forms with one name cannot be told apart on the phone. `except`: the form that is being renamed. */
  private async refuseTakenName(title: string, except?: string) {
    const same = await this.prisma.safetyForm.findFirst({
      where: {
        title: { equals: title, mode: 'insensitive' },
        id: { not: except },
      },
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
  }

  /** A draft without questions: they are added on its page, and an admin publishes it. */
  async create(asked: string, user: AuthUser, actor: string) {
    const title = oneLine(asked);
    await this.refuseTakenName(title);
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
        createdById: user.id,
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
  async createFromTemplate(code: string, user: AuthUser, actor: string) {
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
        createdById: user.id,
      },
    });
    return this.getOne(id);
  }

  /**
   * `actor`: the name of the signed-in user who saves it. The client's GoCanvas forms are history and stay as loaded.
   * A form that is on the phones is changed by admins only, and every change to what it asks is a new version, so the
   * forms filed before keep the one they were filled in on.
   */
  async update(
    id: string,
    dto: UpdateSafetyFormDto,
    user: AuthUser,
    actor: string,
  ) {
    const form = await this.findForm(id);
    if (isClientForm(form.code)) throw new ConflictException(CLIENT_READ_ONLY);
    const live = form.status === SafetyFormStatus.ACTIVE;
    if (live && !(await isAdmin(this.prisma, user.id)))
      throw new ForbiddenException(
        'This form is on the phones, so only an admin can change it',
      );

    const sections =
      dto.sections ??
      (dto.definition ? storedSections(dto.definition) : undefined);
    if (sections && wouldEmpty(form.definition, sections))
      throw new ConflictException(WOULD_EMPTY);
    const lost = sections && neverAsked(sections);
    if (lost)
      throw new ConflictException({ code: 'NEVER_ASKED', message: lost });

    const title = dto.title === undefined ? form.title : oneLine(dto.title);
    if (title.toLowerCase() !== oneLine(form.title).toLowerCase())
      await this.refuseTakenName(title, form.id);
    const next = {
      title,
      definition: (sections ??
        form.definition) as unknown as Prisma.InputJsonValue,
    };
    const asksOther = live && !sameForm(form, next);
    if (asksOther) this.refuseUnreadable(next.definition);

    await this.prisma.$transaction(async (tx) => {
      let { version } = form;
      if (asksOther) {
        // A form published before versions were kept: what its filings were filled in on.
        await this.keepVersion(tx, form);
        const versions = await this.versionsOf(tx, form.id);
        version = nextVersion(versions.map((one) => one.version));
      }
      const needsApproval = dto.needsApproval ?? form.needsApproval;
      const managersOnly = dto.managersOnly ?? form.managersOnly;
      await this.change(tx, form, {
        ...next,
        version,
        needsApproval,
        managersOnly,
        updatedByName: actor,
      });
      if (asksOther) {
        await this.keepVersion(tx, { ...form, ...next, version }, actor);
        await this.events.record(tx, {
          type: 'SAFETY_FORM',
          id: form.id,
          action: 'VERSION_PUBLISHED',
          old: { version: form.version },
          new: { version },
          user,
        });
      }
      if (
        needsApproval !== form.needsApproval ||
        managersOnly !== form.managersOnly
      )
        await this.events.record(tx, {
          type: 'SAFETY_FORM',
          id: form.id,
          action: 'FORM_SETTINGS',
          old: {
            needsApproval: form.needsApproval,
            managersOnly: form.managersOnly,
          },
          new: { needsApproval, managersOnly },
          user,
        });
    });
    return this.getOne(form.id);
  }

  /**
   * Deletes a draft nobody else has anything to do with; its maker or an admin. Everything that was on the phones, or that
   * a filing, a rule or a job points at, stays and can be archived.
   */
  async remove(id: string, user: AuthUser) {
    const form = await this.findForm(id);
    if (isClientForm(form.code)) throw new ConflictException(CLIENT_READ_ONLY);
    if (form.createdById !== user.id && !(await isAdmin(this.prisma, user.id)))
      throw new ForbiddenException(
        'Only the person who made this draft or an admin can delete it',
      );
    const refuse = (why: string) =>
      new ConflictException({ code: 'NOT_DELETABLE', message: why });
    if (form.status === SafetyFormStatus.ACTIVE)
      throw refuse(
        `${form.title} is on the phones, so it can't be deleted. Take it off the phones instead: it is archived, and nothing that was filed is lost.`,
      );
    const { _count: n } = await this.prisma.safetyForm.findUniqueOrThrow({
      where: { id: form.id },
      select: {
        _count: {
          select: {
            versions: true,
            submissions: true,
            rules: true,
            jobs: true,
            extraFormRequests: true,
          },
        },
      },
    });
    if (form.status === SafetyFormStatus.ARCHIVED && n.versions)
      throw refuse(
        `${form.title} was on the phones before, so it can't be deleted. It is archived: technicians don't see it.`,
      );
    const has = (count: number, one: string, many: string) =>
      count ? [count === 1 ? one : `${count} ${many}`] : [];
    const uses = [
      ...(n.versions ? ['it was on the phones before'] : []),
      ...has(n.submissions, 'one was started or filed on a phone', 'were started or filed on phones'),
      ...has(n.rules, 'a rule in Required forms names it', 'rules in Required forms name it'),
      ...has(n.jobs, 'a job asks for it', 'jobs ask for it'),
      ...has(n.extraFormRequests, 'a request for an extra form names it', 'requests for an extra form name it'),
    ];
    if (uses.length)
      throw refuse(
        `${form.title} can't be deleted: ${uses.join(', and ')}. ${form.status === SafetyFormStatus.ARCHIVED ? 'It stays archived.' : 'Archive it instead.'}`,
      );
    await this.prisma.$transaction(async (tx) => {
      const none = { none: {} };
      // Checked again in the same step: a filing or a rule that came in between is never deleted with it.
      const { count } = await tx.safetyForm.deleteMany({
        where: {
          id: form.id,
          status: form.status,
          updatedAt: form.updatedAt,
          versions: none,
          submissions: none,
          rules: none,
          jobs: none,
          extraFormRequests: none,
        },
      });
      if (!count) throw changedMeanwhile();
      await this.events.record(tx, {
        type: 'SAFETY_FORM',
        id: form.id,
        action: 'DRAFT_DELETED',
        old: {
          title: form.title,
          code: form.code,
          questions: asDefinition(form.definition).sections.flatMap(
            (section) => section.fields ?? [],
          ).length,
        },
        user,
      });
    });
    return { data: { id: form.id, deleted: true } };
  }

  /** What is wrong with questions that are not saved yet, while somebody works on them. */
  check(sections: unknown[]) {
    return { data: { phoneCheck: phoneProblems(sections) } };
  }

  /** Nothing goes on the phones that they could not show or send in. */
  private refuseUnreadable(definition: unknown) {
    const problems = phoneProblems(definition);
    if (problems.length)
      throw new ConflictException({
        code: 'NOT_PUBLISHABLE',
        message: [
          ...problems.slice(0, 3).map((one) => one.message),
          ...(problems.length > 3 ? [`And ${problems.length - 3} more.`] : []),
        ].join(' '),
        details: { problems },
      });
  }

  /** Writes a version down once; one that is there already is never changed. */
  private async keepVersion(
    tx: Prisma.TransactionClient,
    form: Pick<SafetyForm, 'id' | 'version' | 'title'> & { definition: unknown },
    actor?: string,
  ) {
    await tx.safetyFormVersion.createMany({
      data: [
        {
          formId: form.id,
          version: form.version,
          title: form.title,
          definition: form.definition as Prisma.InputJsonValue,
          ...(actor
            ? { publishedAt: new Date(), publishedByName: actor }
            : {}),
        },
      ],
      skipDuplicates: true,
    });
  }

  /** As it was read and checked: a save or a second click in between is refused. */
  private async change(
    tx: Prisma.TransactionClient,
    form: SafetyForm,
    data: Prisma.SafetyFormUpdateManyMutationInput,
  ) {
    const { count } = await tx.safetyForm.updateMany({
      where: { id: form.id, status: form.status, updatedAt: form.updatedAt },
      data,
    });
    if (!count) throw changedMeanwhile();
  }

  /** Puts a draft on the phones, or an archived form back on them. */
  async publish(id: string, user: AuthUser, actor: string) {
    const form = await this.findForm(id);
    if (isClientForm(form.code)) throw new ConflictException(CLIENT_READ_ONLY);
    if (form.status === SafetyFormStatus.ACTIVE)
      throw new ConflictException({
        code: 'ALREADY_PUBLISHED',
        message: `${form.title} is already on the phones.`,
      });
    this.refuseUnreadable(form.definition);
    const version = this.versionToPublish(
      form,
      await this.versionsOf(this.prisma, form.id),
    );
    return this.setStatus(
      form,
      SafetyFormStatus.ACTIVE,
      'PUBLISHED',
      user,
      { version, actor },
    );
  }

  /**
   * Takes a form off the phones, or puts a draft aside. Forms already filed stay as they are, and a returned one can still
   * be corrected.
   */
  async archive(id: string, user: AuthUser) {
    const form = await this.findForm(id);
    if (isClientForm(form.code)) throw new ConflictException(CLIENT_READ_ONLY);
    if (form.status === SafetyFormStatus.ARCHIVED)
      throw new ConflictException({
        code: 'NOT_PUBLISHED',
        message: `${form.title} is archived already.`,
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
      form.status === SafetyFormStatus.DRAFT
        ? 'DRAFT_ARCHIVED'
        : 'TAKEN_OFF_PHONES',
      user,
    );
  }

  private async setStatus(
    form: SafetyForm,
    status: SafetyFormStatus,
    action: string,
    user: AuthUser,
    published?: { version: string; actor: string },
  ) {
    const version = published?.version ?? form.version;
    await this.prisma.$transaction(async (tx) => {
      await this.change(tx, form, { status, version });
      if (published)
        await this.keepVersion(tx, { ...form, version }, published.actor);
      await this.events.record(tx, {
        type: 'SAFETY_FORM',
        id: form.id,
        action,
        old: { status: form.status },
        new: { status, version },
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
        where: { formId: form.id, ...ACTIVE_RULE },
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
    const and: Prisma.SafetyFormSubmissionWhereInput[] = [
      { formId: form.id, ...FILED },
    ];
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
    if (query.version)
      and.push({ meta: { path: ['formVersion'], equals: query.version } });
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
        FROM "SafetyFormSubmission" WHERE "formId" = ${form.id} AND status <> 'DRAFT' GROUP BY 1 ORDER BY 2 DESC, 1`,
    ]);
    // Apart from the rest of the meta, which holds the whole form.
    const filledInOn = isClientForm(form.code)
      ? []
      : await this.prisma.$queryRaw<Array<{ id: string; version: string | null }>>`
          SELECT id, meta->>'formVersion' AS version FROM "SafetyFormSubmission" WHERE id = ANY(${rows.map((row) => row.id)})`;
    const versionOf = new Map(filledInOn.map((row) => [row.id, row.version]));
    return {
      data: {
        items: rows.map((row) => ({
          ...row,
          type: jsa
            ? row.submissionNumber?.endsWith('-JSA')
              ? 'JSA'
              : 'JSA-NEW'
            : row.formName,
          /** The version it was filled in on; null on the client's forms. */
          version: versionOf.get(row.id) ?? null,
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
      // As the form was when it was filled in; later versions may ask other things.
      const asked = definitionOf(submission.meta, form);
      detail = appDetail(asked.sections.flatMap((one) => one.fields), values);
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
