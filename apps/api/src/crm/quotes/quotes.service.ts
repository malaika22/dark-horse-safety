import { Injectable, BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { CrmRecordStatus, Prisma, QuoteApprovalStatus } from '@prisma/client';
import { refuseUnlessManager } from '../../auth/guards/admin.guard';
import { MailService } from '../../auth/mail.service';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import {
  ExportService,
  isoDate,
  userLabel,
} from '../../common/services/export.service';
import { UploadsService } from '../../common/services/uploads.service';
import {
  containsCi,
  orderByFrom,
  paginate,
  parsePage,
} from '../../common/utils/pagination.util';
import { parseCrmRecordStatus } from '../../common/utils/crm-status.util';
import { yardDayRangeWhere } from '../../common/utils/yard-time.util';
import { PrismaService } from '../../prisma/prisma.service';
import { REAL_WORK_ORDER } from '../common/open-jobs.util';
import { quoteOwnerWhere } from '../common/rep.util';
import { loadBook } from '../common/customer-book';
import { quotesToFollowUp } from './quote-follow-up';
import { splitQuoteContact } from './quote-contact.util';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { WorkOrdersService } from '../work-orders/work-orders.service';
import {
  AddQuoteAttachmentDto,
  ConvertQuoteToWorkOrderDto,
  CreateQuoteDto,
  QuoteLineItemInputDto,
  QuoteListQueryDto,
  SendQuoteDto,
  UpdateQuoteDto,
  UpdateQuoteLineItemDto,
} from './dto/quote.dto';

const SORT_MAP: Record<string, string> = {
  quoteNumber: 'quoteNumber',
  amount: 'amount',
  createdAt: 'createdAt',
  status: 'status',
  expiresAt: 'expiresAt',
};

function moneyLabel(value: number | null | undefined) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  return Number(value).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** The tax the quote form stored in its notes ("Tax: 8.25%"); quotes without one have no tax. */
export function quoteTaxRate(notes?: string | null) {
  const pct = Number(notes?.match(/Tax:\s*([\d.]+)%/i)?.[1]);
  return Number.isFinite(pct) ? pct / 100 : 0;
}

type StoredQuoteLine = { item: string; quantity: unknown; rate: unknown; amount: unknown };
const lineKey = (item: string, quantity: unknown, rate: unknown) =>
  `${item.replace(/\s+/g, ' ').trim().toUpperCase()}|${Number(quantity)}|${Number(rate)}`;
const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * Lines from an edit save. A line whose item, quantity and rate match a stored line keeps that line's text and
 * amount (imported amounts can differ from qty × rate); other lines are qty × rate. The new total keeps the
 * client's other charges (stored total minus its lines). `changed` is false when the edit left every line as it was.
 */
export function mergeQuoteLines(
  storedAmount: unknown,
  stored: StoredQuoteLine[],
  incoming: { item: string; quantity?: number; rate: number }[],
) {
  const unused = stored.map((line) => ({ line, key: lineKey(line.item, line.quantity, line.rate) }));
  const lines = incoming.map((line, sortOrder) => {
    const quantity = line.quantity ?? 1;
    const at = unused.findIndex((u) => u.key === lineKey(line.item, quantity, line.rate));
    const match = at >= 0 ? unused.splice(at, 1)[0]!.line : null;
    return {
      item: match ? match.item : line.item,
      quantity,
      rate: line.rate,
      amount: match ? Number(match.amount) : cents(quantity * line.rate),
      sortOrder,
    };
  });
  const changed =
    lines.length !== stored.length ||
    lines.some((l, i) => lineKey(l.item, l.quantity, l.rate) !== lineKey(stored[i]!.item, stored[i]!.quantity, stored[i]!.rate));
  const sum = (rows: { amount: unknown }[]) => rows.reduce((total, row) => total + Number(row.amount), 0);
  const amount = cents(Number(storedAmount) - sum(stored) + sum(lines));
  return { lines, changed, amount };
}

@Injectable()
export class QuotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodeGeneratorService,
    private readonly exportService: ExportService,
    private readonly mail: MailService,
    private readonly workOrders: WorkOrdersService,
    private readonly uploads: UploadsService,
  ) {}

  private async where(query: QuoteListQueryDto): Promise<Prisma.QuoteWhereInput> {
    const and: Prisma.QuoteWhereInput[] = [{ archivedAt: null }];
    if (query.followUp === 'yes') {
      const quotes = await quotesToFollowUp(this.prisma, await loadBook(this.prisma));
      and.push({ id: { in: quotes.map((q) => q.id) } });
    }
    if (query.customerId) and.push({ customerId: query.customerId });
    if (query.ownerId === 'unassigned') and.push({ ownerId: null, ownerName: null });
    else if (query.ownerId) and.push(quoteOwnerWhere(query.ownerId));
    const status = parseCrmRecordStatus(query.status);
    if (status) and.push({ status });
    if (query.hasPo === 'true' || query.hasPo === '1') {
      and.push({ hasPo: true });
    }
    if (query.hasPo === 'false' || query.hasPo === '0') {
      and.push({ hasPo: false });
    }
    const valueMin = query.valueMin ? Number(query.valueMin) : NaN;
    const valueMax = query.valueMax ? Number(query.valueMax) : NaN;
    if (Number.isFinite(valueMin) || Number.isFinite(valueMax)) {
      and.push({
        amount: {
          ...(Number.isFinite(valueMin) ? { gte: valueMin } : {}),
          ...(Number.isFinite(valueMax) ? { lte: valueMax } : {}),
        },
      });
    }
    // Yard (Texas) days; valid-until is date-only and keeps its UTC day.
    if (query.createdMin || query.createdMax) {
      and.push(yardDayRangeWhere('createdAt', query.createdMin?.slice(0, 10) || '1900-01-01', query.createdMax?.slice(0, 10) || '2999-12-31'));
    }
    if (query.expiresMin || query.expiresMax) {
      and.push(yardDayRangeWhere('expiresAt', query.expiresMin?.slice(0, 10) || '1900-01-01', query.expiresMax?.slice(0, 10) || '2999-12-31'));
    }
    if (query.q?.trim()) {
      const q = query.q.trim();
      and.push({
        OR: [
          { quoteNumber: containsCi(q) },
          { notes: containsCi(q) },
          { terms: containsCi(q) },
          { customer: { name: containsCi(q) } },
        ],
      });
    }
    return { AND: and };
  }

  private buildSnapshot(quote: {
    amount: unknown;
    lineItems?: { item: string; amount: unknown; quantity: unknown; rate: unknown }[];
    terms?: string | null;
    notes?: string | null;
  }) {
    const lines = quote.lineItems ?? [];
    const subtotal = lines.reduce((sum, line) => sum + Number(line.amount), 0);
    const taxRate = quoteTaxRate(quote.notes);
    const discountPct = 0;
    const discountAmt = subtotal * (discountPct / 100);
    const taxable = Math.max(0, subtotal - discountAmt);
    const tax = taxable * taxRate;
    // amount is the saved total before tax (imported quotes have no tax).
    const total = Number(quote.amount) + tax;
    return {
      subtotal,
      discount: discountPct,
      taxRate,
      tax,
      total,
      lineItems: lines.map((line) => ({
        item: line.item,
        quantity: Number(line.quantity),
        rate: Number(line.rate),
        amount: Number(line.amount),
      })),
      terms: quote.terms ?? null,
    };
  }

  private async captureVersion(
    quoteId: string,
    opts?: { status?: string; sentAt?: Date | null; bump?: boolean },
  ) {
    const quote = await this.prisma.quote.findUnique({
      where: { id: quoteId },
      include: {
        lineItems: { orderBy: { sortOrder: 'asc' } },
      },
    });
    if (!quote) return null;

    let revision = quote.revision ?? 1;
    if (opts?.bump) {
      revision = revision + 1;
      await this.prisma.quote.update({
        where: { id: quoteId },
        data: { revision },
      });
    }

    const snapshot = this.buildSnapshot(quote);
    const status = opts?.status ?? quote.status;
    const sentAt =
      opts?.sentAt !== undefined
        ? opts.sentAt
        : quote.sentAt ?? (status === CrmRecordStatus.SENT ? new Date() : null);

    return this.prisma.quoteVersion.upsert({
      where: {
        quoteId_revision: { quoteId, revision },
      },
      create: {
        quoteId,
        revision,
        status,
        amount: quote.amount,
        snapshot,
        sentAt,
        createdById: quote.ownerId,
      },
      update: {
        status,
        amount: quote.amount,
        snapshot,
        sentAt,
      },
    });
  }

  private lineAmount(quantity: number, rate: number) {
    return quantity * rate;
  }

  /** Moves the saved total by a line's change, so an imported quote's other charges (total minus lines) stay. */
  private shiftAmount(quoteId: string, delta: number) {
    return this.prisma.quote.update({
      where: { id: quoteId },
      data: { amount: { increment: delta } },
    });
  }

  async list(query: QuoteListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const where = await this.where(query);
    const dir = query.direction === 'asc' ? ('asc' as const) : ('desc' as const);
    // Imported quotes carry the rep's name only (ownerName); id breaks ties so pages never repeat or skip rows.
    const orderBy: Prisma.QuoteOrderByWithRelationInput[] =
      query.sort === 'customer'
        ? [{ customer: { name: dir } }, { id: 'asc' }]
        : query.sort === 'owner'
          ? [{ ownerName: { sort: dir, nulls: 'last' } }, { owner: { firstName: dir } }, { owner: { lastName: dir } }, { id: 'asc' }]
          : (orderByFrom(query.sort, query.direction, SORT_MAP, { createdAt: 'desc' }) as Prisma.QuoteOrderByWithRelationInput[]);
    const [total, items] = await this.prisma.$transaction([
      this.prisma.quote.count({ where }),
      this.prisma.quote.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          customer: { select: { id: true, name: true, code: true } },
          contact: {
            select: { id: true, fullName: true, code: true, email: true },
          },
          owner: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
          workOrders: {
            where: { AND: [{ archivedAt: null }, REAL_WORK_ORDER] },
            orderBy: [{ serviceDate: 'desc' }, { id: 'asc' }],
            select: { id: true, code: true },
          },
          _count: { select: { lineItems: true } },
        },
      }),
    ]);
    const typed = await this.sourceContacts(items.filter((q) => !q.contact).map((q) => q.quoteNumber));
    return {
      data: paginate(
        items.map((q) => ({ ...q, sourceContact: typed.get(q.quoteNumber) ?? null })),
        total,
        page,
        pageSize,
      ),
    };
  }

  /** KPI strip for the list's current search and filters. */
  async kpi(query: QuoteListQueryDto = {} as QuoteListQueryDto) {
    const base = await this.where(query);
    const w = (extra: Prisma.QuoteWhereInput): Prisma.QuoteWhereInput => ({ AND: [base, extra] });
    const openStatuses = [
      CrmRecordStatus.DRAFT,
      CrmRecordStatus.SENT,
      CrmRecordStatus.OPEN,
    ];
    const [draft, sent, approved, expired, converted, openAgg] =
      await Promise.all([
        this.prisma.quote.count({
          where: w({ status: CrmRecordStatus.DRAFT }),
        }),
        this.prisma.quote.count({
          where: w({ status: CrmRecordStatus.SENT }),
        }),
        this.prisma.quote.count({
          where: w({
            OR: [
              { status: CrmRecordStatus.OPEN },
              { approvalStatus: QuoteApprovalStatus.APPROVED },
            ],
          }),
        }),
        this.prisma.quote.count({
          where: w({ status: CrmRecordStatus.EXPIRED }),
        }),
        this.prisma.quote.count({
          where: w({ status: CrmRecordStatus.WON }),
        }),
        this.prisma.quote.aggregate({
          where: w({ status: { in: openStatuses } }),
          _sum: { amount: true },
          _count: true,
        }),
      ]);
    return {
      data: {
        draft,
        sent,
        approved,
        expired,
        converted,
        openCount: openAgg._count,
        openAmount: Number(openAgg._sum.amount ?? 0),
      },
    };
  }

  async getById(id: string) {
    const quote = await this.prisma.quote.findUnique({
      where: { id },
      include: {
        lineItems: { orderBy: { sortOrder: 'asc' } },
        attachments: { orderBy: { createdAt: 'desc' } },
        customer: {
          select: {
            id: true,
            name: true,
            code: true,
            email: true,
            phone: true,
            billingAddress: true,
            paymentTerms: true,
          },
        },
        contact: {
          select: {
            id: true,
            fullName: true,
            code: true,
            email: true,
            roleTitle: true,
            officePhone: true,
            mobile: true,
          },
        },
        owner: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        workOrders: {
          where: { archivedAt: null },
          take: 1,
          orderBy: { createdAt: 'desc' },
          select: { id: true, code: true, status: true },
        },
        versions: {
          orderBy: { revision: 'desc' },
          take: 5,
          select: {
            id: true,
            revision: true,
            status: true,
            createdAt: true,
            sentAt: true,
          },
        },
      },
    });
    if (!quote) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Quote not found',
      });
    }
    const currentRevision =
      quote.versions[0]?.revision ?? quote.revision ?? 1;
    // The company's address on the quote is its yard (client data: Andrews HQ is the only yard).
    const yard = await this.prisma.fleetLocation.findFirst({
      where: { type: 'YARD', archivedAt: null },
      orderBy: { createdAt: 'asc' },
      select: { name: true, address: true, city: true, state: true },
    });
    return {
      data: {
        ...quote,
        companyYard: yard,
        sourceContact: quote.contact ? null : (await this.sourceContacts([quote.quoteNumber])).get(quote.quoteNumber) ?? null,
        currentRevision,
        convertedWorkOrder: quote.workOrders[0] ?? null,
      },
    };
  }

  /** Handoff quotes have no contact record, only the form's typed contact (supp_customer_quotes, one row per line). */
  private async sourceContacts(quoteNumbers: string[]) {
    const found = new Map<string, { name: string | null; phone: string | null; email: string | null }>();
    if (!quoteNumbers.length) return found;
    const all = await this.prisma.$queryRaw<{ quote: string; contact: string | null; email: string | null }[]>`
      SELECT payload->>'submission_number' AS quote, payload->'fields'->>'CONTACT NAME & PHONE NUMBER' AS contact,
        payload->'fields'->>'EMAIL ADDRESS' AS email
      FROM "HandoffRecord" WHERE dataset = 'supp_customer_quotes' AND payload->>'submission_number' IN (${Prisma.join(quoteNumbers)})`;
    for (const quoteNumber of new Set(quoteNumbers)) {
      const rows = all.filter((r) => r.quote === quoteNumber);
      const typed = rows.map((r) => splitQuoteContact(r.contact));
      const name = typed.find((t) => t.name)?.name ?? null;
      const phone = typed.find((t) => t.phone)?.phone ?? null;
      const email =
        rows.map((r) => r.email?.trim()).find((e) => e && e.includes('@')) ?? typed.find((t) => t.email)?.email ?? null;
      if (name || phone || email) found.set(quoteNumber, { name, phone, email });
    }
    return found;
  }

  async create(dto: CreateQuoteDto) {
    const quoteNumber = await this.codes.next('quote');
    const lineItems = (dto.lineItems ?? []).map((line, index) => {
      const quantity = line.quantity ?? 1;
      const amount = this.lineAmount(quantity, line.rate);
      return {
        item: line.item,
        quantity,
        rate: line.rate,
        amount,
        sortOrder: index,
      };
    });
    const amount = lineItems.reduce((sum, line) => sum + line.amount, 0);
    const quote = await this.prisma.quote.create({
      data: {
        quoteNumber,
        customerId: dto.customerId,
        contactId: dto.contactId,
        ownerId: dto.ownerId,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
        terms: dto.terms,
        notes: dto.notes,
        amount,
        status: CrmRecordStatus.DRAFT,
        ...(lineItems.length
          ? { lineItems: { create: lineItems } }
          : {}),
      },
      include: { lineItems: true },
    });
    await this.captureVersion(quote.id, { status: CrmRecordStatus.DRAFT });
    return { data: quote };
  }

  async update(id: string, dto: UpdateQuoteDto, user?: AuthUser) {
    const existing = await this.ensureEditable(id);
    // These statuses have their own managers-only routes; the edit form resends the one it loaded.
    refuseUnlessManager(
      user,
      dto.status !== existing.status &&
        ['WON', 'LOST', 'CONVERTED', 'ARCHIVED'].includes(dto.status ?? ''),
    );

    // Saving the edit form resends every line; unchanged lines must keep the client's stored amounts and total.
    const merged =
      dto.lineItems === undefined
        ? null
        : mergeQuoteLines(
            existing.amount,
            await this.prisma.quoteLineItem.findMany({ where: { quoteId: id }, orderBy: { sortOrder: 'asc' } }),
            dto.lineItems,
          );
    const hasLines = merged?.changed ?? false;
    const lineItems = merged?.lines ?? [];

    const quote = await this.prisma.$transaction(async (tx) => {
      if (hasLines) {
        await tx.quoteLineItem.deleteMany({ where: { quoteId: id } });
        if (lineItems.length) {
          await tx.quoteLineItem.createMany({
            data: lineItems.map((line) => ({ ...line, quoteId: id })),
          });
        }
      }

      const amount = hasLines ? merged?.amount : undefined;

      return tx.quote.update({
        where: { id },
        data: {
          ...(dto.customerId !== undefined
            ? { customerId: dto.customerId }
            : {}),
          ...(dto.contactId !== undefined ? { contactId: dto.contactId } : {}),
          ...(dto.ownerId !== undefined ? { ownerId: dto.ownerId } : {}),
          ...(dto.expiresAt !== undefined
            ? { expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null }
            : {}),
          ...(dto.terms !== undefined ? { terms: dto.terms } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          ...(dto.status !== undefined
            ? { status: dto.status as CrmRecordStatus }
            : {}),
          ...(amount !== undefined ? { amount } : {}),
        },
        include: { lineItems: { orderBy: { sortOrder: 'asc' } } },
      });
    });

    if (hasLines) {
      await this.captureVersion(id, { bump: true, status: quote.status });
    } else {
      await this.captureVersion(id, { status: quote.status });
    }

    return { data: quote };
  }

  async listAttachments(quoteId: string) {
    await this.ensureExists(quoteId);
    const attachments = await this.prisma.quoteAttachment.findMany({
      where: { quoteId },
      orderBy: { createdAt: 'desc' },
    });
    return { data: attachments };
  }

  async addAttachment(quoteId: string, dto: AddQuoteAttachmentDto) {
    await this.ensureExists(quoteId);
    const saved = await this.uploads.saveBase64({
      folder: `quotes/${quoteId}`,
      fileName: dto.fileName,
      contentBase64: dto.contentBase64,
    });

    const attachment = await this.prisma.quoteAttachment.create({
      data: {
        quoteId,
        fileName: dto.fileName,
        mimeType: dto.mimeType,
        sizeBytes: saved.sizeBytes,
        storagePath: saved.storagePath,
      },
    });
    return { data: attachment };
  }

  async deleteAttachment(quoteId: string, attachmentId: string) {
    await this.ensureExists(quoteId);
    const attachment = await this.prisma.quoteAttachment.findFirst({
      where: { id: attachmentId, quoteId },
    });
    if (!attachment) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Quote attachment not found',
      });
    }
    await this.prisma.quoteAttachment.delete({ where: { id: attachmentId } });
    await this.uploads.deleteIfExists(attachment.storagePath);
    return { data: { deleted: true } };
  }

  async listVersions(id: string) {
    const quote = await this.prisma.quote.findUnique({
      where: { id },
      include: {
        customer: { select: { id: true, name: true } },
        owner: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        lineItems: { orderBy: { sortOrder: 'asc' } },
      },
    });
    if (!quote) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Quote not found',
      });
    }

    const versions = await this.versionRows(quote);

    const currentRev = versions[0]?.revision ?? quote.revision;
    const items = versions.map((v) => {
      const isCurrent = v.revision === currentRev;
      let badge: 'CURRENT' | 'SUPERSEDED' | 'DRAFT' = 'SUPERSEDED';
      if (isCurrent && v.status === CrmRecordStatus.DRAFT) badge = 'DRAFT';
      else if (isCurrent) badge = 'CURRENT';
      else if (v.status === CrmRecordStatus.DRAFT) badge = 'DRAFT';
      const author = v.createdBy ?? quote.owner;
      const authorLabel = author
        ? [author.firstName?.[0], author.lastName].filter(Boolean).join('. ') ||
          author.email
        : quote.ownerName ?? '—';
      return {
        id: v.id,
        revision: v.revision,
        label: `V${v.revision}`,
        status: v.status,
        badge,
        amount: Number(v.amount),
        sentAt: v.sentAt,
        // V1 is the quote itself; imported quotes have no version rows, so theirs is built on read.
        createdAt: v.revision === 1 ? quote.createdAt : v.createdAt,
        author: authorLabel,
        isCurrent,
      };
    });

    return {
      data: {
        quoteId: quote.id,
        quoteNumber: quote.quoteNumber,
        customer: quote.customer?.name ?? '—',
        currentRevision: currentRev,
        versions: items,
      },
    };
  }

  /** Stored versions, newest first. A quote with none (every imported quote) reads as its own V1, built here and not saved. */
  private async versionRows(
    quote: Parameters<QuotesService['buildSnapshot']>[0] & {
      id: string;
      revision: number;
      status: string;
      sentAt: Date | null;
      createdAt: Date;
    },
  ) {
    const rows = await this.prisma.quoteVersion.findMany({
      where: { quoteId: quote.id },
      include: {
        createdBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
      orderBy: { revision: 'desc' },
    });
    if (rows.length) return rows;
    const virtual: (typeof rows)[number] = {
      id: `${quote.id}-v${quote.revision}`,
      quoteId: quote.id,
      revision: quote.revision,
      status: quote.status,
      amount: new Prisma.Decimal(Number(quote.amount)),
      snapshot: this.buildSnapshot(quote),
      sentAt: quote.sentAt,
      createdById: null,
      createdBy: null,
      createdAt: quote.createdAt,
    };
    return [virtual];
  }

  async compareVersions(
    id: string,
    leftRevision?: number,
    rightRevision?: number,
  ) {
    const listed = await this.listVersions(id);
    const quote = await this.prisma.quote.findUnique({
      where: { id },
      include: { lineItems: { orderBy: { sortOrder: 'asc' } } },
    });
    // The only stored tax is the form's "Tax: x%" note; older snapshots carry a made-up 8.25%, so recompute from it.
    const taxRate = quoteTaxRate(quote?.notes);
    const versions = quote ? (await this.versionRows(quote)).reverse() : [];
    if (versions.length < 1) {
      throw new BadRequestException({
        code: 'NO_VERSIONS',
        message: 'No versions available to compare',
      });
    }
    const right =
      versions.find((v) => v.revision === rightRevision) ??
      versions[versions.length - 1]!;
    const left =
      versions.find((v) => v.revision === leftRevision) ??
      versions.filter((v) => v.revision < right.revision).slice(-1)[0] ??
      versions[0]!;

    type Snap = {
      subtotal?: number;
      discount?: number;
      tax?: number;
      taxRate?: number;
      total?: number;
      lineItems?: { item: string; amount: number }[];
    };
    const withTax = (v: typeof left): Snap => {
      const snap = (v.snapshot ?? {}) as Snap;
      const subtotal = snap.subtotal ?? Number(v.amount);
      const tax = subtotal * taxRate;
      return { ...snap, subtotal, taxRate, tax, total: Number(v.amount) + tax };
    };
    const leftSnap = withTax(left);
    const rightSnap = withTax(right);
    const leftLines = new Map(
      (leftSnap.lineItems ?? []).map((l) => [l.item.toUpperCase(), l.amount]),
    );
    const rightLines = new Map(
      (rightSnap.lineItems ?? []).map((l) => [l.item.toUpperCase(), l.amount]),
    );
    const lineKeys = Array.from(
      new Set([...leftLines.keys(), ...rightLines.keys()]),
    );

    const rows: {
      field: string;
      left: string | null;
      right: string | null;
      change: 'same' | 'changed' | 'added' | 'removed';
    }[] = [
      {
        field: 'Subtotal',
        left: moneyLabel(leftSnap.subtotal ?? Number(left.amount)),
        right: moneyLabel(rightSnap.subtotal ?? Number(right.amount)),
        change:
          Number(leftSnap.subtotal ?? left.amount) ===
          Number(rightSnap.subtotal ?? right.amount)
            ? 'same'
            : 'changed',
      },
      {
        field: 'Discount',
        left: `${leftSnap.discount ?? 0}%`,
        right: `${rightSnap.discount ?? 0}%`,
        change:
          (leftSnap.discount ?? 0) === (rightSnap.discount ?? 0)
            ? 'same'
            : 'changed',
      },
      {
        field: `Tax (${+(taxRate * 100).toFixed(3)}%)`,
        left: moneyLabel(leftSnap.tax ?? 0),
        right: moneyLabel(rightSnap.tax ?? 0),
        change:
          Number(leftSnap.tax ?? 0) === Number(rightSnap.tax ?? 0)
            ? 'same'
            : 'changed',
      },
    ];
    // The client's saved total minus its lines (5 imported quotes), shown so the totals add up.
    const other = (snap: Snap, v: typeof left) => cents(Number(v.amount) - (snap.subtotal ?? Number(v.amount)));
    const [leftOther, rightOther] = [other(leftSnap, left), other(rightSnap, right)];
    if (leftOther || rightOther) {
      rows.push({
        field: 'Other charges / adjustment',
        left: moneyLabel(leftOther),
        right: moneyLabel(rightOther),
        change: leftOther === rightOther ? 'same' : 'changed',
      });
    }

    for (const key of lineKeys) {
      const l = leftLines.get(key);
      const r = rightLines.get(key);
      if (l == null && r != null) {
        rows.push({
          field: key,
          left: null,
          right: `+ ${moneyLabel(r)}`,
          change: 'added',
        });
      } else if (l != null && r == null) {
        rows.push({
          field: key,
          left: moneyLabel(l),
          right: null,
          change: 'removed',
        });
      } else {
        rows.push({
          field: key,
          left: moneyLabel(l),
          right: moneyLabel(r),
          change: Number(l) === Number(r) ? 'same' : 'changed',
        });
      }
    }

    rows.push({
      field: 'Total',
      left: moneyLabel(leftSnap.total ?? Number(left.amount)),
      right: moneyLabel(rightSnap.total ?? Number(right.amount)),
      change:
        Number(leftSnap.total ?? left.amount) ===
        Number(rightSnap.total ?? right.amount)
          ? 'same'
          : 'changed',
    });

    return {
      data: {
        quoteId: id,
        quoteNumber: listed.data.quoteNumber,
        left: {
          revision: left.revision,
          label: `V${left.revision}`,
          date: left.sentAt ?? listed.data.versions.find((v) => v.revision === left.revision)?.createdAt ?? left.createdAt,
        },
        right: {
          revision: right.revision,
          label: `V${right.revision}`,
          date: right.sentAt ?? listed.data.versions.find((v) => v.revision === right.revision)?.createdAt ?? right.createdAt,
          isCurrent: right.revision === listed.data.currentRevision,
        },
        rows,
      },
    };
  }

  async convertEligibility(quoteId: string, user?: AuthUser) {
    return this.workOrders.convertEligibility(quoteId, user);
  }

  async convertToWorkOrder(
    quoteId: string,
    dto: ConvertQuoteToWorkOrderDto,
    user?: AuthUser,
  ) {
    return this.workOrders.convertFromQuote(quoteId, dto, user);
  }

  async send(id: string, dto?: SendQuoteDto) {
    const existing = await this.prisma.quote.findUnique({
      where: { id },
      include: {
        customer: {
          select: { id: true, name: true, code: true, email: true },
        },
        contact: {
          select: { id: true, fullName: true, email: true },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Quote not found',
      });
    }

    const to =
      dto?.to?.trim() ||
      existing.contact?.email?.trim() ||
      existing.customer?.email?.trim();
    if (!to) {
      throw new BadRequestException({
        code: 'NO_RECIPIENT',
        message:
          'No email recipient — provide to, or set contact/customer email',
      });
    }

    const subject =
      dto?.subject?.trim() || `Quote ${existing.quoteNumber}`;

    if (dto?.schedule === 'later') {
      if (!dto.scheduledAt) {
        throw new BadRequestException({
          code: 'SCHEDULE_REQUIRED',
          message: 'scheduledAt is required when schedule is later',
        });
      }
      const when = new Date(dto.scheduledAt);
      if (Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) {
        throw new BadRequestException({
          code: 'SCHEDULE_INVALID',
          message: 'scheduledAt must be a future date/time',
        });
      }
      const quote = await this.prisma.quote.update({
        where: { id },
        data: {
          scheduledSendAt: when,
          scheduledTo: to,
          scheduledSubject: subject,
          scheduledMessage: dto.message?.trim() || null,
        },
      });
      return { data: quote };
    }

    const mailAttachments: {
      filename: string;
      content: Buffer;
      contentType?: string;
    }[] = [];
    if (dto?.attachmentIds?.length) {
      const rows = await this.prisma.quoteAttachment.findMany({
        where: { quoteId: id, id: { in: dto.attachmentIds } },
      });
      if (rows.length !== dto.attachmentIds.length) {
        throw new BadRequestException({
          code: 'INVALID_ATTACHMENTS',
          message: 'One or more attachmentIds are invalid for this quote',
        });
      }
      for (const row of rows) {
        const content = await this.uploads.read(row.storagePath);
        mailAttachments.push({
          filename: row.fileName,
          content,
          contentType: row.mimeType ?? undefined,
        });
      }
    }

    const attachPdf =
      dto?.attachPdf === true ||
      dto?.attachPdf === 'true' ||
      dto?.attachPdf === '1';
    if (attachPdf) {
      const body = [
        `Quote ${existing.quoteNumber}`,
        `Customer: ${existing.customer?.name ?? '—'}`,
        `Amount: ${Number(existing.amount)}`,
        `Generated: ${new Date().toISOString()}`,
      ].join('\n');
      mailAttachments.push({
        filename: `${existing.quoteNumber}.txt`,
        content: Buffer.from(body, 'utf8'),
        contentType: 'text/plain',
      });
    }

    const amount = Number(existing.amount);
    const amountLabel = Number.isFinite(amount)
      ? amount.toLocaleString('en-US', {
          style: 'currency',
          currency: 'USD',
        })
      : String(existing.amount);
    const messageHtml = dto?.message?.trim()
      ? `<p style="margin:0 0 16px;color:#d1d5db">${dto.message.trim()}</p>`
      : '';

    await this.mail.sendCrmEmail({
      to,
      subject,
      title: `Quote ${existing.quoteNumber}`,
      bodyHtml: `${messageHtml}
        <p style="margin:0 0 8px;color:#d1d5db">Customer: <strong style="color:#fff">${existing.customer?.name ?? '—'}</strong></p>
        <p style="margin:0 0 8px;color:#d1d5db">Quote #: <strong style="color:#fff">${existing.quoteNumber}</strong></p>
        <p style="margin:0 0 16px;color:#d1d5db">Amount: <strong style="color:#fff">${amountLabel}</strong></p>
        <p style="margin:0;color:#9ca3af;font-size:13px">Please review this quote and reply with any questions.</p>`,
      kind: 'crm-quote-send',
      attachments: mailAttachments.length ? mailAttachments : undefined,
    });

    const quote = await this.prisma.quote.update({
      where: { id },
      data: {
        sentAt: new Date(),
        status: CrmRecordStatus.SENT,
        scheduledSendAt: null,
        // Kept after sending: the only record of who the quote went to ("Sent To").
        scheduledTo: to,
        scheduledSubject: null,
        scheduledMessage: null,
      },
    });
    await this.captureVersion(id, {
      status: CrmRecordStatus.SENT,
      sentAt: quote.sentAt,
    });
    return { data: quote };
  }

  async sendDueScheduled() {
    const due = await this.prisma.quote.findMany({
      where: {
        archivedAt: null,
        sentAt: null,
        scheduledSendAt: { lte: new Date() },
      },
      take: 50,
      select: { id: true },
    });
    const results: { id: string; ok: boolean; error?: string }[] = [];
    for (const row of due) {
      try {
        const full = await this.prisma.quote.findUnique({ where: { id: row.id } });
        await this.send(row.id, {
          to: full?.scheduledTo ?? undefined,
          subject: full?.scheduledSubject ?? undefined,
          message: full?.scheduledMessage ?? undefined,
          schedule: 'now',
        });
        results.push({ id: row.id, ok: true });
      } catch (err) {
        results.push({
          id: row.id,
          ok: false,
          error: err instanceof Error ? err.message : 'Send failed',
        });
      }
    }
    return { data: { processed: results.length, results } };
  }

  async duplicate(id: string) {
    const existing = await this.prisma.quote.findUnique({
      where: { id },
      include: { lineItems: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Quote not found',
      });
    }
    const quoteNumber = await this.codes.next('quote');
    const copy = await this.prisma.quote.create({
      data: {
        quoteNumber,
        customerId: existing.customerId,
        contactId: existing.contactId,
        ownerId: existing.ownerId,
        expiresAt: existing.expiresAt,
        terms: existing.terms,
        notes: existing.notes,
        amount: existing.amount,
        status: CrmRecordStatus.DRAFT,
        lineItems: {
          create: existing.lineItems.map((line, index) => ({
            item: line.item,
            quantity: line.quantity,
            rate: line.rate,
            amount: line.amount,
            sortOrder: index,
          })),
        },
      },
      include: { lineItems: true },
    });
    return { data: copy };
  }

  async markWon(id: string) {
    await this.ensureExists(id);
    const quote = await this.prisma.quote.update({
      where: { id },
      data: { status: CrmRecordStatus.WON },
    });
    return { data: quote };
  }

  async markLost(id: string) {
    await this.ensureExists(id);
    const quote = await this.prisma.quote.update({
      where: { id },
      data: { status: CrmRecordStatus.LOST },
    });
    return { data: quote };
  }

  /** Only drafts can be deleted: sent and imported client quotes are kept. */
  async archive(id: string) {
    const found = await this.ensureExists(id);
    if (found.status !== CrmRecordStatus.DRAFT) throw this.notDraft();
    const quote = await this.prisma.quote.update({
      where: { id, status: CrmRecordStatus.DRAFT },
      data: { archivedAt: new Date(), status: CrmRecordStatus.ARCHIVED },
    });
    return { data: quote };
  }

  async bulkArchive(ids: string[]) {
    const notDrafts = await this.prisma.quote.count({
      where: { id: { in: ids }, status: { not: CrmRecordStatus.DRAFT } },
    });
    if (notDrafts) throw this.notDraft();
    const result = await this.prisma.quote.updateMany({
      where: { id: { in: ids }, status: CrmRecordStatus.DRAFT },
      data: { archivedAt: new Date(), status: CrmRecordStatus.ARCHIVED },
    });
    return { data: { updated: result.count } };
  }

  private notDraft() {
    return new ConflictException({
      code: 'QUOTE_NOT_DRAFT',
      message: 'Only draft quotes can be deleted',
    });
  }

  async addLineItem(id: string, dto: QuoteLineItemInputDto) {
    await this.ensureEditable(id);
    const count = await this.prisma.quoteLineItem.count({
      where: { quoteId: id },
    });
    const quantity = dto.quantity ?? 1;
    const amount = this.lineAmount(quantity, dto.rate);
    await this.prisma.quoteLineItem.create({
      data: {
        quoteId: id,
        item: dto.item,
        quantity,
        rate: dto.rate,
        amount,
        sortOrder: count,
      },
    });
    await this.shiftAmount(id, amount);
    return this.getById(id);
  }

  async updateLineItem(
    id: string,
    lineId: string,
    dto: UpdateQuoteLineItemDto,
  ) {
    await this.ensureEditable(id);
    const line = await this.prisma.quoteLineItem.findFirst({
      where: { id: lineId, quoteId: id },
    });
    if (!line) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Quote line item not found',
      });
    }
    const quantity =
      dto.quantity !== undefined ? dto.quantity : Number(line.quantity);
    const rate = dto.rate !== undefined ? dto.rate : Number(line.rate);
    // An imported amount stays unless the quantity or rate changes.
    const amount =
      quantity === Number(line.quantity) && rate === Number(line.rate)
        ? Number(line.amount)
        : this.lineAmount(quantity, rate);
    await this.prisma.quoteLineItem.update({
      where: { id: lineId },
      data: {
        ...(dto.item !== undefined ? { item: dto.item } : {}),
        quantity,
        rate,
        amount,
      },
    });
    await this.shiftAmount(id, amount - Number(line.amount));
    return this.getById(id);
  }

  async deleteLineItem(id: string, lineId: string) {
    await this.ensureEditable(id);
    const line = await this.prisma.quoteLineItem.findFirst({
      where: { id: lineId, quoteId: id },
    });
    if (!line) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Quote line item not found',
      });
    }
    await this.prisma.quoteLineItem.delete({ where: { id: lineId } });
    await this.shiftAmount(id, -Number(line.amount));
    return this.getById(id);
  }

  async exportCsv(
    query: QuoteListQueryDto & {
      ids?: string;
      format?: 'csv' | 'pdf' | 'xlsx';
    },
  ) {
    const ids = this.exportService.parseIds(query.ids);
    const where: Prisma.QuoteWhereInput = ids?.length
      ? { id: { in: ids } }
      : await this.where(query);
    const rows = await this.prisma.quote.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 5000,
      include: {
        customer: { select: { id: true, name: true, code: true } },
        contact: { select: { id: true, fullName: true, code: true } },
        owner: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });
    type Row = (typeof rows)[number];
    const columns = [
      {
        key: 'quoteNumber',
        header: 'Quote #',
        value: (r: Row) => r.quoteNumber,
      },
      {
        key: 'customer',
        header: 'Customer',
        value: (r: Row) => r.customer?.name,
      },
      {
        key: 'contact',
        header: 'Contact',
        value: (r: Row) => r.contact?.fullName,
      },
      { key: 'amount', header: 'Amount', value: (r: Row) => Number(r.amount) },
      { key: 'status', header: 'Status', value: (r: Row) => r.status },
      {
        key: 'approval',
        header: 'Approval',
        value: (r: Row) => r.approvalStatus,
      },
      {
        key: 'owner',
        header: 'Owner',
        value: (r: Row) => userLabel(r.owner) || r.ownerName || '',
      },
      {
        key: 'created',
        header: 'Created',
        value: (r: Row) => isoDate(r.createdAt),
      },
      {
        key: 'expires',
        header: 'Expires',
        value: (r: Row) => isoDate(r.expiresAt),
      },
      {
        key: 'sent',
        header: 'Sent',
        value: (r: Row) => isoDate(r.sentAt),
      },
      { key: 'terms', header: 'Terms', value: (r: Row) => r.terms },
      {
        key: 'createdAt',
        header: 'Created At',
        value: (r: Row) => isoDate(r.createdAt),
      },
    ];
    return this.exportService.buildExport(
      'Quotes',
      'quotes',
      rows,
      columns,
      query.format ?? 'csv',
    );
  }

  private async ensureExists(id: string) {
    const found = await this.prisma.quote.findUnique({ where: { id } });
    if (!found) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Quote not found',
      });
    }
    return found;
  }

  private async ensureEditable(id: string) {
    const found = await this.ensureExists(id);
    if (
      found.status === CrmRecordStatus.CONVERTED ||
      found.convertedAt
    ) {
      throw new ConflictException({
        code: 'QUOTE_READ_ONLY',
        message: 'Converted quotes are read-only',
      });
    }
    return found;
  }
}
