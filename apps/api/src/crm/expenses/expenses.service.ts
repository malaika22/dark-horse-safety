import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ExpenseStatus, Prisma } from '@prisma/client';
import { assertNotClientRecord, isClientRecord } from '../../common/client-record';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import { ExportService, userLabel, type CsvColumn } from '../../common/services/export.service';
import { RecordEventsService } from '../../common/services/record-events.service';
import { UploadsService } from '../../common/services/uploads.service';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import { periodCalendar, periodInfo, resolvePeriod } from '../../common/utils/period.util';
import { yardTodayYmd, yardYmd } from '../../common/utils/yard-time.util';
import { PrismaService } from '../../prisma/prisma.service';
import type {
  CreateExpenseDto,
  ExpenseExportDto,
  ExpenseListQueryDto,
  ExpenseReceipt,
  ExpenseState,
  UpdateExpenseDto,
} from './dto/expense.dto';
import { DAY_COUNTS, filteredRows, sortedBy, type ExpenseFacet } from './expense-rows';

const PERSON = { select: { id: true, firstName: true, lastName: true, displayName: true, userId: true } } as const;
const INCLUDE = {
  customer: { select: { id: true, name: true, code: true } },
  location: { select: { id: true, name: true, code: true, city: true, state: true } },
  workOrder: { select: { id: true, code: true } },
  employee: PERSON,
  rep: { select: { id: true, firstName: true, lastName: true, email: true, employeeProfile: PERSON } },
  salesActivity: { select: { id: true, activityCode: true, subject: true, type: true } },
} satisfies Prisma.ExpenseInclude;
type ExpenseRow = Prisma.ExpenseGetPayload<{ include: typeof INCLUDE }>;

/** Dollars. An expense at or under this, with a receipt, needs no manager. */
export const EXPENSE_AUTO_APPROVAL_LIMIT = 50;

/** What the history calls each step. */
export const EXPENSE_EVENT = {
  added: 'EXPENSE_ADDED',
  changed: 'EXPENSE_CHANGED',
  approved: 'EXPENSE_APPROVED',
  approvedAlone: 'EXPENSE_AUTO_APPROVED',
  returned: 'EXPENSE_RETURNED',
  archived: 'EXPENSE_ARCHIVED',
} as const;

const isManager = (user: AuthUser) => user.role === 'ADMIN' || user.role === 'SUPERVISOR';
const fullName = (person: { firstName: string; lastName: string; displayName?: string | null }) =>
  person.displayName?.trim() || `${person.firstName} ${person.lastName}`.trim();
/** "STATEMENT FORM HAS 12 RECEIPT IMAGES" → 12. */
const statementPictures = (text: string | null) => Number(/(\d+) RECEIPT IMAGE/i.exec(text ?? '')?.[1] ?? 0) || null;

function stateOf(row: { code: string; status: ExpenseStatus }): ExpenseState {
  if (isClientRecord('EXPENSE', row)) return 'client';
  if (row.status === 'DRAFT') return 'draft';
  if (row.status === 'NEEDS_REVIEW') return 'returned';
  return row.status === 'APPROVED' ? 'approved' : 'waiting';
}

/** What the history compares: the fields a person reads. */
const facts = (row: ExpenseRow) => ({
  date: row.expenseDate.toISOString().slice(0, 10),
  vendor: row.merchant,
  category: row.category,
  amount: Number(row.amount),
  person: row.employee ? fullName(row.employee) : row.repName,
  // "card" in the name: the value holds the last 4 digits, so the history only says that it changed.
  paidWithCard: row.paymentMethod,
  payBack: row.reimbursable,
  customer: row.customer?.name ?? null,
  site: row.location?.name ?? null,
  job: row.workOrder?.code ?? null,
  notes: row.notes,
  receipt: row.receiptUrl ? row.receiptFileName || 'Attached' : null,
  noReceiptBecause: row.noReceipt ? row.missingReceiptReason : null,
  attendees: Array.isArray(row.attendees) ? (row.attendees as { label?: string }[]).map((a) => a.label).join(', ') || null : null,
});

type Decision = { action: 'approved' | 'approvedAlone' | 'returned'; by: string; at: Date; reason: string | null };

@Injectable()
export class ExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodeGeneratorService,
    private readonly uploads: UploadsService,
    private readonly events: RecordEventsService,
    private readonly exportService: ExportService,
  ) {}

  /** The period asked for. None is all dates, so a new expense never makes the older ones seem gone. "all" has no days. */
  private async period(query: ExpenseListQueryDto) {
    const rows = await this.prisma.$queryRaw<{ day: string; n: number; app: boolean }[]>(DAY_COUNTS);
    const today = yardTodayYmd();
    const calendar = periodCalendar(rows, today);
    // A few late client rows do not move the period, but one expense made in the app does.
    const app = periodCalendar(rows.filter((row) => row.app), today, 1);
    if (app.latestDay && app.latestDay > (calendar.latestDay ?? '')) Object.assign(calendar, { latestDay: app.latestDay, anchor: app.anchor });
    const all = query.period === 'all' || !(query.period || query.from || query.to);
    const period = resolvePeriod(all ? {} : query, calendar);
    const whole = { id: 'all', label: 'All dates', from: calendar.firstDay ?? today, to: rows.map((row) => row.day).sort().at(-1) ?? today };
    return { days: all ? null : { from: period.from, to: period.to }, info: { ...periodInfo(period, calendar), ...(all ? whole : {}) } };
  }

  async list(query: ExpenseListQueryDto, user: AuthUser) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const { days, info } = await this.period(query);
    const rows = filteredRows(query, days);
    /** What one filter may be set to, with the rows the other filters leave for it. */
    const choices = (facet: ExpenseFacet, value: string = facet, label: string = facet) =>
      this.prisma.$queryRaw<{ value: string | null; label: string | null; n: number; amount: number }[]>`
        SELECT ${Prisma.raw(value)} AS value, min(${Prisma.raw(label)}) AS label, count(*)::int AS n, sum(amount)::float8 AS amount
        FROM ${filteredRows(query, days, facet)} f GROUP BY 1 ORDER BY n DESC, label`;
    const [[sum], ids, person, category, state, receipt] = await Promise.all([
      this.prisma.$queryRaw<{ n: number; amount: number }[]>`SELECT count(*)::int AS n, COALESCE(sum(amount), 0)::float8 AS amount FROM ${rows} f`,
      this.prisma.$queryRaw<{ id: string }[]>`SELECT id FROM ${rows} f ORDER BY ${sortedBy(query.sort, query.direction)} LIMIT ${take} OFFSET ${skip}`,
      choices('person', 'person', '"personName"'),
      choices('category', 'lower(category)'),
      choices('state'),
      choices('receipt'),
    ]);
    const [customer, job] = await Promise.all([
      query.customer ? this.prisma.customer.findUnique({ where: { id: query.customer }, select: { id: true, name: true } }) : null,
      query.job ? this.prisma.workOrder.findUnique({ where: { id: query.job }, select: { id: true, code: true } }) : null,
    ]);
    return {
      data: {
        ...paginate(await this.load(ids.map(({ id }) => id), user), sum.n, page, pageSize),
        totalAmount: sum.amount,
        period: info,
        choices: { person, category, state, receipt },
        /** The names of the customer and the job the list is held to. */
        customer,
        job,
      },
    };
  }

  /** Every filtered row, in the order of the list. */
  async export(query: ExpenseExportDto, user: AuthUser) {
    const { days } = await this.period(query);
    const ids = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM ${filteredRows(query, days)} f ORDER BY ${sortedBy(query.sort, query.direction)}`;
    const rows = await this.load(ids.map(({ id }) => id), user);
    type Row = (typeof rows)[number];
    const column = (header: string, value: CsvColumn<Row>['value']): CsvColumn<Row> => ({ key: header, header, value });
    const states: Record<ExpenseState, string> = { waiting: 'Waiting', returned: 'Sent back', approved: 'Approved', draft: 'Draft', client: 'Client record' };
    const receipts: Record<ExpenseReceipt, string> = { yes: 'Yes', statement: 'On the card statement', no: 'No' };
    return this.exportService.buildExport(
      'Expenses',
      'expenses',
      rows,
      [
        column('Date', (row) => row.day),
        column('Number', (row) => row.code),
        column('Person', (row) => row.person.name),
        column('Vendor', (row) => row.merchant),
        column('Category', (row) => row.category),
        column('Amount', (row) => row.amount),
        column('Paid With', (row) => row.paymentMethod),
        column('Pay Back', (row) => (row.reimbursable ? 'Yes' : 'No')),
        column('Status', (row) => states[row.state]),
        column('Decided By', (row) => row.decision?.by),
        column('Decided On', (row) => (row.decision ? yardYmd(row.decision.at) : '')),
        column('Reason', (row) => row.decision?.reason),
        column('Receipt', (row) => receipts[row.receipt]),
        column('No Receipt Because', (row) => row.missingReceiptReason),
        column('Customer', (row) => row.customer?.name),
        column('Site', (row) => row.location?.name),
        column('Job', (row) => row.workOrder?.code),
        column('Attendees', (row) => (row.attendees as { label: string }[] | null)?.map((a) => a.label).join(', ')),
        column('Notes', (row) => row.notes),
        column('Statement From', (row) => row.statement?.from),
        column('Statement To', (row) => row.statement?.to),
        column('Statement Form', (row) => row.statement?.form),
      ],
      query.format ?? 'csv',
    );
  }

  async getById(id: string, user: AuthUser) {
    const [expense] = await this.load([id], user);
    if (!expense) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Expense not found' });
    return { data: expense };
  }

  /** The expenses with these ids, in this order, as every answer gives them. */
  private async load(ids: string[], user: AuthUser) {
    if (!ids.length) return [];
    const [rows, events] = await Promise.all([
      this.prisma.expense.findMany({ where: { id: { in: ids }, archivedAt: null }, include: INCLUDE }),
      this.prisma.recordEvent.findMany({
        where: { recordType: 'EXPENSE', recordId: { in: ids }, action: { in: [EXPENSE_EVENT.approved, EXPENSE_EVENT.approvedAlone, EXPENSE_EVENT.returned] } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { recordId: true, action: true, userName: true, createdAt: true, reason: true },
      }),
    ]);
    const lastEvent = new Map(events.map((event) => [event.recordId, event]));
    const statements = await this.statements(rows.filter((row) => isClientRecord('EXPENSE', row)).map((row) => row.code));
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.flatMap((id) => {
      const row = byId.get(id);
      if (!row) return [];
      const state = stateOf(row);
      const event = lastEvent.get(id);
      // An expense handed in again after it was sent back is waiting: the old decision is only history.
      const decided = event && (event.action === EXPENSE_EVENT.returned ? state === 'returned' : state === 'approved');
      const decision: Decision | null = decided
        ? {
            action: event.action === EXPENSE_EVENT.returned ? 'returned' : event.action === EXPENSE_EVENT.approvedAlone ? 'approvedAlone' : 'approved',
            by: event.userName,
            at: event.createdAt,
            reason: event.reason,
          }
        : null;
      const client = state === 'client';
      const { employee: named, rep, repName, ...rest } = row;
      const employee = named ?? rep?.employeeProfile;
      return [
        {
          ...rest,
          amount: Number(row.amount),
          /** The calendar day, whatever time is stored with it. */
          day: row.expenseDate.toISOString().slice(0, 10),
          merchant: row.merchant.trim(),
          // The client's one picklist, "reason for expense", is loaded as the note.
          category: row.category.trim() || (client ? row.notes : null),
          notes: client && !row.category.trim() ? null : row.notes,
          paymentMethod: user.role === 'ADMIN' ? row.paymentMethod : row.paymentMethod?.replace(/[^\p{L}\p{N}]*\d{4}$/u, '') || null,
          person: { id: employee?.id ?? null, name: employee ? fullName(employee) : repName?.trim() || userLabel(rep) || 'No name' },
          state,
          receipt: (row.receiptUrl?.trim() ? 'yes' : client ? 'statement' : 'no') as ExpenseReceipt,
          clientRecord: client,
          decision,
          statement: client ? { pictures: statementPictures(row.receiptCaptureMethod), ...statements.get(row.code) } : null,
          canEdit: !client && (isManager(user) || (row.repId === user.id && state !== 'approved')),
        },
      ];
    });
  }

  /** The card statement form each client row came from: its period and number. */
  private async statements(codes: string[]) {
    const rows = codes.length
      ? await this.prisma.$queryRaw<{ code: string; from: string | null; to: string | null; form: string | null }[]>`
          SELECT payload->>'code' AS code, left(NULLIF(payload->>'statement_start_date', ''), 10) AS "from",
            left(NULLIF(payload->>'statement_end_date', ''), 10) AS "to", NULLIF(payload->>'submission_number', '') AS form
          FROM "HandoffRecord" WHERE dataset = 'supp_expenses' AND payload->>'code' = ANY(${codes})`
      : [];
    return new Map(rows.map(({ code, ...statement }) => [code, statement]));
  }

  /**
   * The status of an expense that is handed in, decided here and never by the request. A receipt counts only when
   * it is a file uploaded through the app.
   */
  private submittedStatus(expense: { amount: Prisma.Decimal | number; noReceipt?: boolean; receiptUrl?: string | null }) {
    if (expense.noReceipt) return ExpenseStatus.MISSING_RECEIPT;
    return this.isUpload(expense.receiptUrl) && Number(expense.amount) <= EXPENSE_AUTO_APPROVAL_LIMIT
      ? ExpenseStatus.APPROVED
      : ExpenseStatus.PENDING;
  }

  private isUpload(url?: string | null) {
    return Boolean(url?.trim().startsWith(this.uploads.urlFor('expenses/')));
  }

  /** What the request says, checked and as it is stored. A field it does not name stays as it is. */
  private async fields(dto: UpdateExpenseDto, user: AuthUser, before?: { receiptUrl: string | null }) {
    const text = (value?: string | null) => (value === undefined ? undefined : value?.trim() || null);
    const receiptUrl = text(dto.receiptUrl);
    if (receiptUrl && receiptUrl !== before?.receiptUrl && !this.isUpload(receiptUrl))
      throw new BadRequestException('Attach the receipt as a file');
    // Stored as the bare day, so it is the same day in every time zone.
    const day = dto.expenseDate?.slice(0, 10);
    if (day && day > yardTodayYmd()) throw new BadRequestException('The date cannot be after today');
    const [job, person] = await Promise.all([
      dto.workOrderId ? this.prisma.workOrder.findFirst({ where: { id: dto.workOrderId, archivedAt: null }, select: { customerId: true, locationId: true } }) : null,
      dto.employeeId && isManager(user) ? this.prisma.employee.findFirst({ where: { id: dto.employeeId, archivedAt: null }, ...PERSON }) : null,
    ]);
    if (dto.workOrderId && !job) throw new BadRequestException('That job no longer exists');
    if (dto.employeeId && isManager(user) && !person) throw new BadRequestException('That employee no longer exists');
    return {
      expenseDate: day ? new Date(`${day}T00:00:00Z`) : undefined,
      merchant: dto.merchant?.trim(),
      category: dto.category?.trim(),
      paymentMethod: text(dto.paymentMethod),
      amount: dto.amount === undefined ? undefined : new Prisma.Decimal(dto.amount),
      reimbursable: dto.reimbursable,
      attendees: dto.attendees as unknown as Prisma.InputJsonValue | undefined,
      noReceipt: dto.noReceipt,
      missingReceiptReason: dto.noReceipt === false ? null : text(dto.missingReceiptReason),
      receiptUrl,
      receiptFileName: text(dto.receiptFileName),
      receiptFileSizeBytes: dto.receiptFileSizeBytes,
      receiptCaptureMethod: text(dto.receiptCaptureMethod),
      receiptLat: dto.receiptLat,
      receiptLng: dto.receiptLng,
      receiptCapturedAt: dto.receiptCapturedAt ? new Date(dto.receiptCapturedAt) : undefined,
      notes: text(dto.notes),
      workOrderId: dto.workOrderId,
      // The job says whose site it is.
      customerId: job ? job.customerId : dto.customerId,
      locationId: job ? job.locationId : dto.locationId,
      salesActivityId: dto.salesActivityId,
      ...(person ? { employeeId: person.id, repId: person.userId, repName: fullName(person) } : {}),
    };
  }

  private assertReason(expense: { noReceipt?: boolean; missingReceiptReason?: string | null }) {
    if (expense.noReceipt && !expense.missingReceiptReason?.trim())
      throw new BadRequestException('Write why there is no receipt');
  }

  /** The request may only ask for a draft. An operator adds expenses as their own. */
  async create(dto: CreateExpenseDto, user: AuthUser) {
    const fields = await this.fields(dto, user);
    if (!dto.draft) this.assertReason(fields);
    const status = dto.draft ? ExpenseStatus.DRAFT : this.submittedStatus(dto);
    const alone = status === ExpenseStatus.APPROVED;
    const code = await this.codes.next('expense');
    const id = await this.prisma.$transaction(async (tx) => {
      const own = fields.repName ? {} : await this.self(tx, user);
      const row = await tx.expense.create({
        data: {
          ...fields,
          ...own,
          code,
          expenseDate: fields.expenseDate!,
          merchant: fields.merchant!,
          category: fields.category!,
          amount: fields.amount!,
          status,
          approvedAt: alone ? new Date() : null,
        },
        include: INCLUDE,
      });
      await this.events.record(tx, { type: 'EXPENSE', id: row.id, action: EXPENSE_EVENT.added, new: { ...facts(row), draft: dto.draft || null }, user });
      if (alone) await this.events.record(tx, { type: 'EXPENSE', id: row.id, action: EXPENSE_EVENT.approvedAlone, user });
      return row.id;
    });
    return this.getById(id, user);
  }

  /** The person signed in: their login, and their employee record if they have one. */
  private async self(tx: Prisma.TransactionClient, user: AuthUser) {
    const [employee, login] = await Promise.all([
      tx.employee.findFirst({ where: { userId: user.id }, ...PERSON }),
      tx.user.findUnique({ where: { id: user.id }, select: { firstName: true, lastName: true, email: true } }),
    ]);
    return { employeeId: employee?.id ?? null, repId: user.id, repName: employee ? fullName(employee) : userLabel(login) || null };
  }

  /**
   * An operator edits only their own expense, until it is approved. A draft is handed in with draft: false. A change to
   * one that waits or was sent back puts it in front of a manager again; it never approves itself.
   */
  async update(id: string, dto: UpdateExpenseDto, user: AuthUser) {
    const found = await this.find(id);
    if (!isManager(user)) {
      if (found.repId !== user.id) throw new ForbiddenException('You can only edit your own expenses');
      if (found.status === ExpenseStatus.APPROVED) throw new ForbiddenException('Only admins and supervisors can edit an approved expense');
    }
    const wasDraft = found.status === ExpenseStatus.DRAFT;
    if (dto.draft && !wasDraft) throw new ConflictException({ code: 'CONFLICT', message: 'This expense was already handed in' });
    const fields = await this.fields(dto, user, found);
    const after = {
      amount: fields.amount ?? found.amount,
      noReceipt: fields.noReceipt ?? found.noReceipt,
      receiptUrl: fields.receiptUrl === undefined ? found.receiptUrl : fields.receiptUrl,
      missingReceiptReason: fields.missingReceiptReason === undefined ? found.missingReceiptReason : fields.missingReceiptReason,
    };
    const staysDraft = wasDraft && dto.draft !== false;
    if (!staysDraft) this.assertReason(after);
    let status: ExpenseStatus = found.status;
    if (wasDraft && !staysDraft) status = this.submittedStatus(after);
    else if (!wasDraft && found.status !== ExpenseStatus.APPROVED) status = after.noReceipt ? ExpenseStatus.MISSING_RECEIPT : ExpenseStatus.PENDING;
    const alone = wasDraft && status === ExpenseStatus.APPROVED;
    await this.save(found, { ...fields, status, flaggedAt: status === found.status ? undefined : null, ...(alone ? { approvedAt: new Date() } : {}) }, async (tx, row) => {
      const old = { ...facts(found), draft: wasDraft || null };
      await this.events.record(tx, { type: 'EXPENSE', id, action: EXPENSE_EVENT.changed, old, new: { ...facts(row), draft: staysDraft || null }, user });
      if (alone) await this.events.record(tx, { type: 'EXPENSE', id, action: EXPENSE_EVENT.approvedAlone, user });
    });
    return this.getById(id, user);
  }

  async approve(id: string, user: AuthUser) {
    const found = await this.find(id);
    if (found.status === ExpenseStatus.DRAFT) throw new ConflictException({ code: 'CONFLICT', message: 'This is a draft: it was not handed in yet' });
    if (found.status === ExpenseStatus.APPROVED) throw new ConflictException({ code: 'CONFLICT', message: 'This expense is already approved' });
    await this.save(found, { status: ExpenseStatus.APPROVED, approvedAt: new Date(), flaggedAt: null }, (tx) =>
      this.events.record(tx, { type: 'EXPENSE', id, action: EXPENSE_EVENT.approved, user }),
    );
    return this.getById(id, user);
  }

  /** Back to the person, with what must be fixed. Also takes an approval back. */
  async sendBack(id: string, reason: string, user: AuthUser) {
    const found = await this.find(id);
    if (found.status === ExpenseStatus.DRAFT) throw new ConflictException({ code: 'CONFLICT', message: 'This is a draft: it was not handed in yet' });
    await this.save(found, { status: ExpenseStatus.NEEDS_REVIEW, flaggedAt: new Date(), approvedAt: null }, (tx) =>
      this.events.record(tx, { type: 'EXPENSE', id, action: EXPENSE_EVENT.returned, reason, user }),
    );
    return this.getById(id, user);
  }

  async archive(id: string, user: AuthUser) {
    const found = await this.find(id);
    await this.save(found, { archivedAt: new Date() }, (tx) => this.events.record(tx, { type: 'EXPENSE', id, action: EXPENSE_EVENT.archived, user }));
    return { data: { id } };
  }

  /** The change and its line in the history together, and only if nobody changed the expense since it was read. */
  private async save(
    found: ExpenseRow,
    data: Prisma.ExpenseUncheckedUpdateInput,
    log: (tx: Prisma.TransactionClient, row: ExpenseRow) => Promise<unknown>,
  ) {
    await this.prisma
      .$transaction(async (tx) => {
        const row = await tx.expense.update({ where: { id: found.id, updatedAt: found.updatedAt }, data, include: INCLUDE });
        await log(tx, row);
      })
      .catch((error: unknown) => {
        if ((error as { code?: string }).code !== 'P2025') throw error;
        throw new ConflictException({ code: 'CONFLICT', message: 'This expense was just changed or decided; reload it' });
      });
  }

  /** An expense that may be changed: not archived, and not one of the client's records. */
  private async find(id: string) {
    const found = await this.prisma.expense.findFirst({ where: { id, archivedAt: null }, include: INCLUDE });
    if (!found) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Expense not found' });
    assertNotClientRecord('EXPENSE', found);
    return found;
  }
}
