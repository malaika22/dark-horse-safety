import {
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma, SafetyFormStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  SafetyFormListQueryDto,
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


function asDefinition(v: unknown): SafetyFormDefinition {
  if (v && typeof v === 'object' && Array.isArray((v as any).sections)) {
    return v as SafetyFormDefinition;
  }
  return { sections: [] };
}

function formatPreviewDate(d: Date) {
  return d
    .toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'America/Chicago',
    })
    .toUpperCase();
}

@Injectable()
export class SafetyFormsService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    try {
      await this.prisma.safetyFormSubmission.deleteMany({ where: { code: DEMO_SUBMISSION_CODE } });
      // Delete the sample form only if nobody filed against it; otherwise archive it.
      await this.prisma.safetyForm.deleteMany({ where: { code: DEMO_FORM_CODE, submissions: { none: {} } } });
      await this.prisma.safetyForm.updateMany({
        where: { code: DEMO_FORM_CODE, status: { not: SafetyFormStatus.ARCHIVED } },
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
      orderBy: { updatedAt: 'desc' },
      include: { _count: { select: { submissions: true } } },
    });

    return {
      data: {
        items: items.map((f) => ({
          id: f.id,
          code: f.code,
          title: f.title,
          version: f.version,
          status: f.status,
          submissionCount: f._count.submissions,
          updatedAt: f.updatedAt.toISOString(),
        })),
        total: items.length,
        fieldLibrary: FIELD_LIBRARY,
      },
    };
  }

  async getOne(id: string) {
    const form = await this.prisma.safetyForm.findFirst({
      where: {
        OR: [{ id }, { code: id }],
      },
    });
    if (!form) throw new NotFoundException('Form not found');

    const definition = asDefinition(form.definition);
    return {
      data: {
        id: form.id,
        code: form.code,
        title: form.title,
        version: form.version,
        status: form.status,
        sections: definition.sections,
        definition,
        fieldLibrary: FIELD_LIBRARY,
        updatedAt: form.updatedAt.toISOString(),
        createdAt: form.createdAt.toISOString(),
      },
    };
  }

  async update(id: string, dto: UpdateSafetyFormDto) {
    const form = await this.prisma.safetyForm.findFirst({
      where: { OR: [{ id }, { code: id }] },
    });
    if (!form) throw new NotFoundException('Form not found');

    const current = asDefinition(form.definition);
    const nextDefinition: SafetyFormDefinition = dto.sections
      ? { sections: dto.sections as SafetyFormSection[] }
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
      },
    });

    const definition = asDefinition(updated.definition);
    return {
      data: {
        id: updated.id,
        code: updated.code,
        title: updated.title,
        version: updated.version,
        status: updated.status,
        sections: definition.sections,
        definition,
        fieldLibrary: FIELD_LIBRARY,
        updatedAt: updated.updatedAt.toISOString(),
        createdAt: updated.createdAt.toISOString(),
      },
    };
  }

  async preview(id: string, submissionId?: string) {
    const form = await this.prisma.safetyForm.findFirst({
      where: { OR: [{ id }, { code: id }] },
    });
    if (!form) throw new NotFoundException('Form not found');

    const submission = submissionId
      ? await this.prisma.safetyFormSubmission.findFirst({
          where: {
            formId: form.id,
            OR: [{ id: submissionId }, { code: submissionId }],
          },
        })
      : await this.prisma.safetyFormSubmission.findFirst({
          where: { formId: form.id },
          orderBy: { submittedAt: 'desc' },
        });

    if (!submission) throw new NotFoundException('Submission not found');

    const definition = asDefinition(form.definition);
    const meta = (submission.meta ?? {}) as Record<string, unknown>;
    const values = (submission.values ?? {}) as Record<string, unknown>;

    return {
      data: {
        form: {
          id: form.id,
          code: form.code,
          title: form.title,
          version: form.version,
          sections: definition.sections,
        },
        submission: {
          id: submission.id,
          code: submission.code,
          status: submission.status,
          workOrderCode: submission.workOrderCode,
          customerName: submission.customerName,
          locationLabel: submission.locationLabel,
          submittedByName: submission.submittedByName,
          submittedAt: submission.submittedAt?.toISOString() ?? null,
          lockedAt: submission.lockedAt?.toISOString() ?? null,
          values,
          meta,
        },
        printTitle: `${form.title} · PRINT PREVIEW`,
        previewDate: formatPreviewDate(
          submission.submittedAt ?? submission.createdAt,
        ),
      },
    };
  }
}
