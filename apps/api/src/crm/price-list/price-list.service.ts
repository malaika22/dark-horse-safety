import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { ExportService, isoDate, userLabel, type CsvColumn } from '../../common/services/export.service';
import { RecordEventsService } from '../../common/services/record-events.service';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import { yardTodayYmd } from '../../common/utils/yard-time.util';
import { PrismaService } from '../../prisma/prisma.service';
import { CreatePriceListItemDto, PriceListExportDto, PriceListQueryDto, UpdatePriceListItemDto } from './dto/price-list.dto';
import { joinPriceList, matchesFilter, priceKey, priceListFigures, sameItemIgnoringCode, sortPriceList, type PriceListRow } from './price-list.join';

const OWNER = { owner: { select: { firstName: true, lastName: true, email: true } } };
const LIVE = { archivedAt: null };

/** Names as the auto-match compares them: "&" is "and", other signs do not count. */
const matchName = (name: string) =>
  name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Codes of rows made here. The client's are NSI-H- and IRM-H-, and a new load never makes these. */
const newCode = (kind: 'NSI' | 'IRM') => `${kind}-A-${randomUUID().replace(/-/g, '').slice(0, 12)}`;

const shown = ({ item: _item, price: _price, ...row }: PriceListRow) => row;

/** What the history compares. */
const forHistory = (row: PriceListRow) => ({
  name: row.name,
  category: row.category,
  listPrice: row.listPrice,
  priceFrom: row.priceFrom,
  unit: row.price?.unit ?? null,
  netsuiteId: row.netsuiteId,
  netsuitePrice: row.netsuitePrice,
});

type Tx = Prisma.TransactionClient;

/**
 * CRM → Price List: the item table (name, category, NetSuite ID) and the price table (list price, NetSuite price) read
 * and written as one. Nothing else writes them after the client's files are loaded, so a change saves both or neither.
 */
@Injectable()
export class PriceListService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: RecordEventsService,
    private readonly exportService: ExportService,
  ) {}

  // shortcut: joins both tables in memory on every read (1,318 items); join in SQL if the list passes about 10,000.
  private async rows(db: Tx = this.prisma) {
    const [items, prices, directory, rules] = await Promise.all([
      db.netSuiteItemMapping.findMany({ where: LIVE, include: OWNER }),
      db.itemRateMapping.findMany({ where: LIVE, include: OWNER, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
      db.netSuiteItemDirectory.findMany({ select: { netsuiteItemId: true, rate: true } }),
      db.pricingRule.findMany({ where: { ...LIVE, status: { not: 'ARCHIVED' } }, select: { serviceItem: true, customerId: true } }),
    ]);
    const customers = new Map<string, Set<string>>();
    for (const rule of rules) {
      const key = priceKey(rule.serviceItem);
      customers.set(key, (customers.get(key) ?? new Set()).add(rule.customerId));
    }
    const netsuitePrices = new Map(directory.flatMap((entry) => (entry.rate == null ? [] : [[entry.netsuiteItemId, Number(entry.rate)] as const])));
    return joinPriceList(items, prices, netsuitePrices, customers);
  }

  private async find(id: string, db?: Tx) {
    const rows = await this.rows(db);
    const row = rows.find((one) => one.id === id || one.price?.id === id);
    if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'This item is not on the price list' });
    return { row, rows };
  }

  async list(query: PriceListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const rows = await this.rows();
    const found = sortPriceList(
      rows.filter((row) => matchesFilter(row, query)),
      query.sort,
      query.direction === 'desc',
    );
    return {
      data: {
        ...paginate(found.slice(skip, skip + take).map(shown), found.length, page, pageSize),
        figures: priceListFigures(rows, query),
      },
    };
  }

  async get(id: string) {
    const { row, rows } = await this.find(id);
    const { item, price } = row;
    const customerPrices = await this.prisma.pricingRule.findMany({
      where: { ...LIVE, serviceItem: { in: await this.ruleNames(this.prisma, row.name) } },
      orderBy: [{ customer: { name: 'asc' } }, { effectiveFrom: 'desc' }, { id: 'asc' }],
      select: {
        id: true, code: true, rate: true, rateType: true, unit: true, minimumCharge: true, effectiveFrom: true, effectiveTo: true,
        status: true, approvalStatus: true, notes: true, customer: { select: { id: true, name: true } },
      },
    });
    return {
      data: {
        ...shown(row),
        customerPrices,
        /** The other rows of the same NetSuite item (the client's list has many twice, with and without the item code). */
        sameNetsuiteItem: row.netsuiteId ? rows.filter((one) => one !== row && one.netsuiteId === row.netsuiteId).map(({ id: other, name }) => ({ id: other, name })) : [],
        duration: price?.duration ?? null,
        // What a NetSuite connection would fill; empty until there is one.
        lastSentAt: item?.lastSyncAt ?? null,
        lastResult: item?.lastResult ?? null,
        syncError: item?.syncError ?? null,
        syncNotes: [item?.directionDetail, item?.health].filter(Boolean).join(', ') || null,
        owner: userLabel(item?.owner ?? price?.owner) || null,
        createdAt: (item ?? price)!.createdAt,
        updatedAt: new Date(Math.max(+(item?.updatedAt ?? 0), +(price?.updatedAt ?? 0))),
      },
    };
  }

  /** The names customer prices use for this item: the same but for case and spaces. */
  private async ruleNames(db: Tx, name: string) {
    const names = await db.pricingRule.findMany({ where: LIVE, distinct: ['serviceItem'], select: { serviceItem: true } });
    return names.map((rule) => rule.serviceItem).filter((one) => priceKey(one) === priceKey(name));
  }

  /** One change at a time: the checks below (free name, free NetSuite ID) read the whole list. */
  private write<T>(run: (tx: Tx) => Promise<T>) {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('price-list'))`;
        return run(tx);
      },
      { timeout: 20_000 },
    );
  }

  private assertNameFree(rows: PriceListRow[], name: string, self?: PriceListRow) {
    if (rows.some((row) => row !== self && priceKey(row.name) === priceKey(name)))
      throw new ConflictException({ code: 'ITEM_EXISTS', message: `${priceKey(name)} is already on the price list` });
  }

  private assertNetsuiteIdFree(rows: PriceListRow[], netsuiteId: string, name: string, self?: PriceListRow) {
    const clash = rows.find((row) => row !== self && row.netsuiteId?.toUpperCase() === netsuiteId && !sameItemIgnoringCode(row.name, name));
    if (clash) throw new ConflictException({ code: 'NETSUITE_ID_TAKEN', message: `NetSuite ID ${netsuiteId} already belongs to ${clash.name}` });
  }

  private async netsuitePrice(tx: Tx, netsuiteId: string | null) {
    if (!netsuiteId) return null;
    return (await tx.netSuiteItemDirectory.findUnique({ where: { netsuiteItemId: netsuiteId }, select: { rate: true } }))?.rate ?? null;
  }

  async create(dto: CreatePriceListItemDto, user: AuthUser) {
    const id = await this.write(async (tx) => {
      const rows = await this.rows(tx);
      const name = priceKey(dto.name);
      const netsuiteItemId = dto.netsuiteId?.trim().toUpperCase() || null;
      this.assertNameFree(rows, name);
      if (netsuiteItemId) this.assertNetsuiteIdFree(rows, netsuiteItemId, name);
      if (dto.unit?.trim() && dto.listPrice === undefined) this.refuseUnit();
      const item = await tx.netSuiteItemMapping.create({
        data: { code: newCode('NSI'), name, category: this.category(dto.category), netsuiteItemId, autoSync: false, ownerId: user.id },
      });
      if (dto.listPrice !== undefined)
        await tx.itemRateMapping.create({
          data: {
            code: newCode('IRM'), name, dhsRate: dto.listPrice, unit: dto.unit?.trim().toUpperCase() || null, effectiveFrom: new Date(yardTodayYmd()),
            netsuiteItemId, netsuiteRate: await this.netsuitePrice(tx, netsuiteItemId), autoSync: false, ownerId: user.id,
          },
        });
      const { row } = await this.find(item.id, tx);
      await this.events.record(tx, { type: 'PRICE_ITEM', id: item.id, action: 'ITEM_ADDED', new: forHistory(row), user });
      return item.id;
    });
    return this.get(id);
  }

  private category = (category: string | null | undefined) => (category?.trim() ? priceKey(category) : 'UNCLASSIFIED');

  private refuseUnit(): never {
    throw new BadRequestException({ code: 'NO_LIST_PRICE', message: 'Give the item a list price first: the unit belongs to the price' });
  }

  async update(id: string, dto: UpdatePriceListItemDto, user: AuthUser) {
    return this.get(
      await this.write(async (tx) => {
        const { row, rows } = await this.find(id, tx);
        return this.save(tx, row, rows, dto, user);
      }),
    );
  }

  /** Writes one item to both tables; answers its id. */
  private async save(tx: Tx, row: PriceListRow, rows: PriceListRow[], dto: UpdatePriceListItemDto, user: AuthUser) {
    const name = dto.name === undefined || priceKey(dto.name) === priceKey(row.name) ? row.name : priceKey(dto.name);
    if (name !== row.name) {
      if (row.imported)
        throw new ConflictException({ code: 'CLIENT_ITEM', message: "This item came from the client's files, so its name stays: their tickets are written under it" });
      this.assertNameFree(rows, name, row);
    }
    const netsuiteItemId = dto.netsuiteId === undefined ? row.netsuiteId : dto.netsuiteId?.trim().toUpperCase() || null;
    const idChanged = netsuiteItemId !== row.netsuiteId;
    if (idChanged && netsuiteItemId) this.assertNetsuiteIdFree(rows, netsuiteItemId, name, row);
    if (dto.useNetsuitePrice && row.netsuitePrice == null)
      throw new ConflictException({ code: 'NO_NETSUITE_PRICE', message: 'NetSuite has no price for this item' });
    const listPrice = dto.useNetsuitePrice ? row.netsuitePrice! : dto.listPrice;
    const unit = dto.unit === undefined ? undefined : dto.unit?.trim().toUpperCase() || null;
    if (unit && !row.price && listPrice === undefined) this.refuseUnit();

    const both = { ...(name === row.name ? {} : { name }), netsuiteItemId };
    const category = dto.category === undefined ? undefined : this.category(dto.category);
    // A changed or cleared ID also clears what was noted about sending the old one.
    const item = row.item
      ? await tx.netSuiteItemMapping.update({
          where: { id: row.item.id },
          data: { ...both, category, ...(idChanged ? { lastSyncAt: null, lastResult: null, syncError: null, health: null, directionDetail: null } : {}) },
        })
      : await tx.netSuiteItemMapping.create({ data: { ...both, name, code: newCode('NSI'), category: category ?? 'UNCLASSIFIED', autoSync: false } });
    const priced = {
      ...both,
      ...(idChanged || !row.price ? { netsuiteRate: await this.netsuitePrice(tx, netsuiteItemId) } : {}),
      ...(unit === undefined ? {} : { unit }),
      // A new price is not from the client's 2023 list any more; the history keeps the old one and its year.
      ...(listPrice === undefined || listPrice === row.listPrice ? {} : { dhsRate: listPrice, effectiveDetail: null, effectiveFrom: new Date(yardTodayYmd()) }),
    };
    if (row.price) await tx.itemRateMapping.update({ where: { id: row.price.id }, data: priced });
    else if (listPrice !== undefined) await tx.itemRateMapping.create({ data: { ...priced, name, dhsRate: listPrice, code: newCode('IRM'), autoSync: false, ownerId: user.id } });
    if (name !== row.name)
      // Customer prices name the item in words: they follow it.
      await tx.pricingRule.updateMany({ where: { serviceItem: { in: await this.ruleNames(tx, row.name) } }, data: { serviceItem: name } });

    const { row: after } = await this.find(item.id, tx);
    const [old, next] = [forHistory(row), forHistory(after)];
    if (JSON.stringify(old) !== JSON.stringify(next)) await this.events.record(tx, { type: 'PRICE_ITEM', id: item.id, action: 'ITEM_CHANGED', old, new: next, user });
    return item.id;
  }

  async archive(id: string, user: AuthUser) {
    await this.write(async (tx) => {
      const { row } = await this.find(id, tx);
      if (row.imported) throw new ConflictException({ code: 'CLIENT_ITEM', message: "This item came from the client's files, so it stays on the list" });
      if (row.customerCount)
        throw new ConflictException({ code: 'HAS_CUSTOMER_PRICES', message: 'Customers still have their own price for this item: archive those prices first' });
      const data = { archivedAt: new Date() };
      if (row.item) await tx.netSuiteItemMapping.update({ where: { id: row.item.id }, data });
      if (row.price) await tx.itemRateMapping.update({ where: { id: row.price.id }, data });
      await this.events.record(tx, { type: 'PRICE_ITEM', id: row.id, action: 'ITEM_ARCHIVED', old: forHistory(row), user });
    });
    return { data: { id } };
  }

  /** `preview` counts the matches without writing, so the page can confirm the exact number first. */
  async autoMatch(preview: boolean, user: AuthUser) {
    const run = async (tx: Tx) => {
      const [rows, directory] = await Promise.all([this.rows(tx), tx.netSuiteItemDirectory.findMany({ select: { netsuiteItemId: true, name: true } })]);
      const byName = new Map<string, string[]>();
      for (const entry of directory) {
        const key = matchName(entry.name);
        if (key) byName.set(key, [...(byName.get(key) ?? []), entry.netsuiteItemId.toUpperCase()]);
      }
      const taken = new Set(rows.map((row) => row.netsuiteId?.toUpperCase()));
      const without = sortPriceList(rows.filter((row) => !row.netsuiteId));
      let matched = 0;
      for (const row of without) {
        const free = (byName.get(matchName(row.name)) ?? []).filter((netsuiteId) => !taken.has(netsuiteId));
        if (free.length !== 1) continue;
        if (!preview) await this.save(tx, row, rows, { netsuiteId: free[0] }, user);
        taken.add(free[0]);
        matched += 1;
      }
      return { preview, matched, remaining: without.length - matched };
    };
    return { data: preview ? await run(this.prisma) : await this.write(run) };
  }

  async export(query: PriceListExportDto) {
    const rows = sortPriceList(
      (await this.rows()).filter((row) => matchesFilter(row, query)),
      query.sort,
      query.direction === 'desc',
    );
    const column = (header: string, value: CsvColumn<PriceListRow>['value']): CsvColumn<PriceListRow> => ({ key: header, header, value });
    const compared = { SAME: 'Same', DIFFERS: 'Differs', NO_PRICE: 'No NetSuite price' };
    return this.exportService.buildExport(
      'Price List',
      'price-list',
      rows,
      [
        column('Item', (row) => row.name),
        column('Category', (row) => row.category),
        column('Unit', (row) => row.unit),
        column('List Price', (row) => row.listPrice ?? 'No list price'),
        column('Price From', (row) => row.priceFrom ?? isoDate(row.priceSince)),
        column('NetSuite ID', (row) => row.netsuiteId ?? 'No NetSuite ID'),
        column('NetSuite Price', (row) => row.netsuitePrice),
        column('Difference', (row) => row.difference),
        column('Compared With NetSuite', (row) => (row.compared ? compared[row.compared] : '')),
        column('Customers With Own Price', (row) => row.customerCount),
        column('Item Code', (row) => row.itemCode),
        column('Price Code', (row) => row.priceCode),
      ],
      query.format ?? 'csv',
    );
  }
}
