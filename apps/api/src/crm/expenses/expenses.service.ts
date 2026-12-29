import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ExpenseStatus, Prisma } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import { UploadsService } from '../../common/services/uploads.service';
import {
  containsCi,
  orderByFrom,
  paginate,
  parsePage,
} from '../../common/utils/pagination.util';
import { PrismaService } from '../../prisma/prisma.service';
import { expenseRepWhere } from '../common/rep.util';
import {
  CreateExpenseDto,
  ExpenseListQueryDto,
  UpdateExpenseDto,
} from './dto/expense.dto';

const SORT_MAP: Record<string, string> = {
  expenseDate: 'expenseDate',
  merchant: 'merchant',
  category: 'category',
  amount: 'amount',
  status: 'status',
  createdAt: 'createdAt',
  code: 'code',
};

const INCLUDE = {
  customer: { select: { id: true, name: true, code: true } },
  location: {
    select: { id: true, name: true, code: true, city: true, state: true },
  },
  rep: {
    select: { id: true, firstName: true, lastName: true, email: true },
  },
  salesActivity: {
    select: { id: true, activityCode: true, subject: true, type: true },
  },
} satisfies Prisma.ExpenseInclude;

/** Dollars. An expense at or under this, with a receipt, needs no manager. */
export const EXPENSE_AUTO_APPROVAL_LIMIT = 50;

const isManager = (user: AuthUser) =>
  user.role === 'ADMIN' || user.role === 'SUPERVISOR';

@Injectable()
export class ExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodeGeneratorService,
    private readonly uploads: UploadsService,
  ) {}

  private where(query: ExpenseListQueryDto): Prisma.ExpenseWhereInput {
    const and: Prisma.ExpenseWhereInput[] = [{ archivedAt: null }];
    if (query.customerId) and.push({ customerId: query.customerId });
    if (query.locationId) and.push({ locationId: query.locationId });
    if (query.repId) and.push(expenseRepWhere(query.repId));
    if (query.status) and.push({ status: query.status });
    if (query.from || query.to) {
      const expenseDate: Prisma.DateTimeFilter = {};
      if (query.from) {
        const from = new Date(`${query.from}T00:00:00`);
        if (!Number.isNaN(from.getTime())) expenseDate.gte = from;
      }
      if (query.to) {
        const to = new Date(`${query.to}T23:59:59.999`);
        if (!Number.isNaN(to.getTime())) expenseDate.lte = to;
      }
      if (Object.keys(expenseDate).length > 0) {
        and.push({ expenseDate });
      }
    }
    if (query.q?.trim()) {
      const q = query.q.trim();
      and.push({
        OR: [
          { merchant: containsCi(q) },
          { category: containsCi(q) },
          { code: containsCi(q) },
          { paymentMethod: containsCi(q) },
          { notes: containsCi(q) },
          { location: { name: containsCi(q) } },
        ],
      });
    }
    return { AND: and };
  }

  private serialize(row: {
    amount: Prisma.Decimal | number | string;
    [key: string]: unknown;
  }) {
    return {
      ...row,
      amount:
        typeof row.amount === 'object' && row.amount != null && 'toString' in row.amount
          ? Number(row.amount.toString())
          : Number(row.amount),
    };
  }

  async list(query: ExpenseListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const where = this.where(query);
    const [total, items, sumAgg] = await this.prisma.$transaction([
      this.prisma.expense.count({ where }),
      this.prisma.expense.findMany({
        where,
        skip,
        take,
        orderBy: orderByFrom(query.sort, query.direction, SORT_MAP, {
          expenseDate: 'desc',
        }),
        include: INCLUDE,
      }),
      this.prisma.expense.aggregate({
        where,
        _sum: { amount: true },
      }),
    ]);
    const totalAmount =
      sumAgg._sum.amount == null ? 0 : Number(sumAgg._sum.amount.toString());
    return {
      data: {
        ...paginate(
          items.map((item) => this.serialize(item)),
          total,
          page,
          pageSize,
        ),
        totalAmount,
        from: query.from ?? null,
        to: query.to ?? null,
      },
    };
  }

  async listForCustomer(customerId: string, query: ExpenseListQueryDto) {
    return this.list({ ...query, customerId });
  }

  async getById(id: string) {
    const expense = await this.prisma.expense.findUnique({
      where: { id },
      include: INCLUDE,
    });
    if (!expense || expense.archivedAt) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Expense not found',
      });
    }
    return { data: this.serialize(expense) };
  }

  /**
   * The status of an expense that is handed in, decided here and never by the request. A receipt counts only when
   * it is a file uploaded through the app.
   */
  private submittedStatus(expense: {
    amount: Prisma.Decimal | number;
    noReceipt?: boolean;
    receiptUrl?: string | null;
  }) {
    if (expense.noReceipt) return ExpenseStatus.MISSING_RECEIPT;
    const receipted = expense.receiptUrl
      ?.trim()
      .startsWith(this.uploads.urlFor('expenses/'));
    return receipted && Number(expense.amount) <= EXPENSE_AUTO_APPROVAL_LIMIT
      ? ExpenseStatus.APPROVED
      : ExpenseStatus.PENDING;
  }

  /** The request may only ask for a draft. An operator adds expenses as their own. */
  async create(dto: CreateExpenseDto, user: AuthUser) {
    const code = await this.codes.next('expense');
    const expense = await this.prisma.expense.create({
      data: {
        code,
        expenseDate: new Date(dto.expenseDate),
        merchant: dto.merchant.trim(),
        category: dto.category.trim(),
        paymentMethod: dto.paymentMethod?.trim() || null,
        amount: new Prisma.Decimal(dto.amount),
        status:
          dto.status === ExpenseStatus.DRAFT
            ? ExpenseStatus.DRAFT
            : this.submittedStatus(dto),
        reimbursable: Boolean(dto.reimbursable),
        attendees: dto.attendees
          ? (dto.attendees as unknown as Prisma.InputJsonValue)
          : undefined,
        noReceipt: Boolean(dto.noReceipt),
        missingReceiptReason: dto.missingReceiptReason?.trim() || null,
        receiptUrl: dto.receiptUrl?.trim() || null,
        receiptFileName: dto.receiptFileName?.trim() || null,
        receiptFileSizeBytes:
          dto.receiptFileSizeBytes === undefined
            ? null
            : dto.receiptFileSizeBytes,
        receiptCaptureMethod: dto.receiptCaptureMethod?.trim() || null,
        receiptLat: dto.receiptLat ?? null,
        receiptLng: dto.receiptLng ?? null,
        receiptCapturedAt: dto.receiptCapturedAt
          ? new Date(dto.receiptCapturedAt)
          : null,
        notes: dto.notes?.trim() || null,
        customerId: dto.customerId,
        locationId: dto.locationId || null,
        repId: (isManager(user) && dto.repId) || user.id,
        salesActivityId: dto.salesActivityId || null,
      },
      include: INCLUDE,
    });
    return { data: this.serialize(expense) };
  }

  /** An operator edits only their own expense (repId) while it is a draft or pending; the one status change they make is handing in a draft. */
  async update(id: string, dto: UpdateExpenseDto, user: AuthUser) {
    const found = await this.ensureExists(id);
    const manager = isManager(user);
    if (!manager && found.repId !== user.id)
      throw new ForbiddenException('You can only edit your own expenses');
    if (
      !manager &&
      found.status !== ExpenseStatus.DRAFT &&
      found.status !== ExpenseStatus.PENDING
    )
      throw new ForbiddenException(
        'Only admins and supervisors can edit an expense that has been decided',
      );
    const submits =
      found.status === ExpenseStatus.DRAFT &&
      dto.status === ExpenseStatus.PENDING;
    const update = this.prisma.expense.update({
      // An operator's edit counts only if nobody changed or decided the expense since it was read above.
      where: manager ? { id } : { id, updatedAt: found.updatedAt },
      data: {
        expenseDate: dto.expenseDate ? new Date(dto.expenseDate) : undefined,
        merchant: dto.merchant?.trim(),
        category: dto.category?.trim(),
        paymentMethod:
          dto.paymentMethod === undefined
            ? undefined
            : dto.paymentMethod?.trim() || null,
        amount:
          dto.amount === undefined
            ? undefined
            : new Prisma.Decimal(dto.amount),
        status: submits
          ? this.submittedStatus({
              amount: dto.amount ?? found.amount,
              noReceipt: dto.noReceipt ?? found.noReceipt,
              receiptUrl:
                dto.receiptUrl === undefined
                  ? found.receiptUrl
                  : dto.receiptUrl,
            })
          : manager
            ? dto.status
            : undefined,
        reimbursable:
          dto.reimbursable === undefined
            ? undefined
            : Boolean(dto.reimbursable),
        attendees:
          dto.attendees === undefined
            ? undefined
            : (dto.attendees as unknown as Prisma.InputJsonValue),
        noReceipt:
          dto.noReceipt === undefined ? undefined : Boolean(dto.noReceipt),
        missingReceiptReason:
          dto.missingReceiptReason === undefined
            ? undefined
            : dto.missingReceiptReason?.trim() || null,
        receiptUrl:
          dto.receiptUrl === undefined
            ? undefined
            : dto.receiptUrl?.trim() || null,
        receiptFileName:
          dto.receiptFileName === undefined
            ? undefined
            : dto.receiptFileName?.trim() || null,
        receiptFileSizeBytes:
          dto.receiptFileSizeBytes === undefined
            ? undefined
            : dto.receiptFileSizeBytes,
        receiptCaptureMethod:
          dto.receiptCaptureMethod === undefined
            ? undefined
            : dto.receiptCaptureMethod?.trim() || null,
        receiptLat:
          dto.receiptLat === undefined ? undefined : dto.receiptLat,
        receiptLng:
          dto.receiptLng === undefined ? undefined : dto.receiptLng,
        receiptCapturedAt:
          dto.receiptCapturedAt === undefined
            ? undefined
            : dto.receiptCapturedAt
              ? new Date(dto.receiptCapturedAt)
              : null,
        notes: dto.notes === undefined ? undefined : dto.notes?.trim() || null,
        customerId: dto.customerId,
        locationId:
          dto.locationId === undefined ? undefined : dto.locationId || null,
        repId:
          !manager || dto.repId === undefined ? undefined : dto.repId || null,
        salesActivityId:
          dto.salesActivityId === undefined
            ? undefined
            : dto.salesActivityId || null,
      },
      include: INCLUDE,
    });
    const expense = await update.catch((error: unknown) => {
      if ((error as { code?: string }).code !== 'P2025') throw error;
      throw new ConflictException({
        code: 'CONFLICT',
        message: 'This expense was just changed or decided; reload it',
      });
    });
    return { data: this.serialize(expense) };
  }

  async approve(id: string) {
    await this.ensureExists(id);
    const expense = await this.prisma.expense.update({
      where: { id },
      data: {
        status: ExpenseStatus.APPROVED,
        approvedAt: new Date(),
        flaggedAt: null,
      },
      include: INCLUDE,
    });
    return { data: this.serialize(expense) };
  }

  async flagForReview(id: string) {
    await this.ensureExists(id);
    const expense = await this.prisma.expense.update({
      where: { id },
      data: {
        status: ExpenseStatus.NEEDS_REVIEW,
        flaggedAt: new Date(),
        approvedAt: null,
      },
      include: INCLUDE,
    });
    return { data: this.serialize(expense) };
  }

  async archive(id: string) {
    await this.ensureExists(id);
    const expense = await this.prisma.expense.update({
      where: { id },
      data: { archivedAt: new Date() },
      include: INCLUDE,
    });
    return { data: this.serialize(expense) };
  }

  private async ensureExists(id: string) {
    const found = await this.prisma.expense.findFirst({
      where: { id, archivedAt: null },
      select: {
        repId: true,
        status: true,
        amount: true,
        noReceipt: true,
        receiptUrl: true,
        updatedAt: true,
      },
    });
    if (!found) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Expense not found',
      });
    }
    return found;
  }
}
