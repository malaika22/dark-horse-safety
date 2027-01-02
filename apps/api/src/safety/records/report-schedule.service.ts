import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { MailService } from '../../auth/mail.service';
import { ExportService, type CsvColumn } from '../../common/services/export.service';
import { yardYmd } from '../../common/utils/yard-time.util';
import { PrismaService } from '../../prisma/prisma.service';
import { QuoteVarianceService } from '../../reports/quote-variance.service';
import { RateAdjustmentsService } from '../../reports/rate-adjustments.service';
import { nextRunDay, reportDays, type CycleDays } from './report-calendar';
import type { HubReport } from './reports-hub.data';
import { addScheduledRun, emailsOf, scheduledReports, setNextRun } from './reports-hub.service';
import { readyForChanges, saveChanges } from './safety-store';
import { dayLabel } from './safety-input';

type Cell = string | number | null;
type Table = { title: string; columns: string[]; rows: Cell[][] };
/** Reports go out from 7 AM yard time. */
const SEND_HOUR = 7;

/** Sends the scheduled reports to their recipients, once per period. */
@Injectable()
export class ReportScheduleService {
  private readonly log = new Logger(ReportScheduleService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly files: ExportService,
    private readonly quotes: QuoteVarianceService,
    private readonly adjustments: RateAdjustmentsService,
  ) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async tick() {
    if (process.env.NODE_ENV === 'test' || this.running || !scheduledReports().length) return;
    this.running = true;
    try {
      await this.sendDue();
    } catch (error) {
      this.log.warn(`Scheduled reports skipped: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /** Works out the next day after a schedule changed. */
  async plan(hub: HubReport, now = new Date()) {
    const on = scheduledReports().includes(hub);
    setNextRun(hub, on ? nextRunDay(hub.cadence, yardYmd(now), await this.cycles()) : null);
    return hub;
  }

  async sendDue(now = new Date()) {
    await readyForChanges();
    const today = yardYmd(now);
    const hour = Number(now.toLocaleString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hourCycle: 'h23' }));
    const cycles = await this.cycles();
    for (const hub of scheduledReports()) {
      const day = hub.nextRunOn;
      if (day && (day > today || (day === today && hour < SEND_HOUR))) continue;
      // A schedule saved before reports were sent has no day yet: it starts with its next one.
      if (day) {
        // Taken first: a stop halfway, or a second server, never sends the same report twice.
        const { count } = await this.prisma.sentMark.createMany({ data: [{ key: `report:${hub.id}:${day}` }], skipDuplicates: true });
        if (count) await this.send(hub, day, cycles);
      }
      setNextRun(hub, nextRunDay(hub.cadence, today, cycles));
      await saveChanges(this.prisma);
    }
  }

  private async send(hub: HubReport, day: string, cycles: CycleDays[]) {
    const days = reportDays(hub.cadence, day, cycles);
    const period = `${days.from === days.to ? '' : `${dayLabel(days.from)} – `}${dayLabel(days.to)}, ${days.to.slice(0, 4)}`;
    let rows = 0;
    const problems: string[] = [];
    const to = emailsOf(hub);
    try {
      const table = await this.table(hub.id, days);
      rows = table.rows.length;
      const attachments = rows ? [await this.file(hub.format, table, days)] : undefined;
      for (const address of to) {
        const result = await this.mail.sendCrmEmail({
          to: address,
          subject: `${table.title} · ${period}`,
          title: table.title,
          bodyHtml: `<p>${period}</p><p>${rows ? `${rows} row${rows === 1 ? '' : 's'}. The report is attached.` : 'There is nothing to report for these days.'}</p>`,
          kind: 'scheduled-report',
          attachments,
        });
        if (!result.sent) problems.push(result.reason);
      }
    } catch (error) {
      this.log.warn(`${hub.id}: ${(error as Error).message}`);
      problems.push('The report could not be made.');
    }
    const sent = to.length - problems.length;
    addScheduledRun(hub, {
      period,
      rows: String(rows),
      status: problems.length ? 'FAILED' : 'READY',
      delivery: problems.length ? (sent > 0 ? `EMAILED TO ${sent} OF ${to.length}` : 'NOT SENT') : `EMAILED TO ${to.length}`,
      ...(problems.length ? { message: [...new Set(problems)].join(' ') } : {}),
    });
  }

  private async table(id: string, days: { from: string; to: string }): Promise<Table> {
    if (id === 'RPT-15') {
      const { data } = await this.adjustments.report(days);
      return {
        title: 'Ticket adjustments',
        columns: ['Date', 'Ticket', 'Customer', 'Technician', 'Type', 'Amount', 'Reason', 'By', 'Taken off'],
        rows: data.rows.map((r) => [r.dateLabel, r.ticketCode, r.customerName, r.technician, r.kind, r.deltaLabel, r.reason, r.adjustedBy, r.takenOffAt ? yardYmd(new Date(r.takenOffAt)) : '']),
      };
    }
    const { data } = await this.quotes.report(days, { id: '' } as Parameters<QuoteVarianceService['report']>[1]);
    return {
      title: 'Quote variance',
      columns: ['Quote', 'Customer', 'Rep', 'Quoted', 'Invoiced', 'Variance', 'Variance %', 'Reason'],
      rows: data.rows.map((r) => [r.quoteNumber, r.customerName, r.repName, r.quoted, r.invoiced, r.varianceAmount, r.variancePct, r.reason]),
    };
  }

  private async file(format: string, { title, columns, rows }: Table, days: { from: string; to: string }) {
    const name = `${title.toLowerCase().replace(/ /g, '-')}-${days.from}-to-${days.to}`;
    const fields: CsvColumn<Cell[]>[] = columns.map((header, i) => ({ key: `c${i}`, header, value: (row: Cell[]) => row[i] }));
    if (format === 'CSV') return { filename: `${name}.csv`, content: Buffer.from(`\ufeff${this.files.toCsv(rows, fields)}`), contentType: 'text/csv' };
    if (format === 'PDF') return { filename: `${name}.pdf`, content: Buffer.from(await this.files.toPdfBase64(title, rows, fields), 'base64'), contentType: 'application/pdf' };
    return {
      filename: `${name}.xlsx`,
      content: Buffer.from(await this.files.toXlsxBase64(title, rows, fields), 'base64'),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  private async cycles(): Promise<CycleDays[]> {
    const rows = await this.prisma.payCycle.findMany({ orderBy: { startDate: 'desc' }, take: 60, select: { startDate: true, endDate: true } });
    return rows.map((row) => ({ start: row.startDate.toISOString().slice(0, 10), end: row.endDate.toISOString().slice(0, 10) }));
  }
}
