import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { QuotesService } from './quotes.service';

/** Sends scheduled quotes when their time comes. */
@Injectable()
export class QuoteScheduleService {
  private readonly log = new Logger(QuoteScheduleService.name);
  private running = false;

  constructor(private readonly quotes: QuotesService) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async tick() {
    if (process.env.NODE_ENV === 'test' || this.running) return;
    this.running = true;
    try {
      const { data } = await this.quotes.sendDueScheduled();
      if (data.processed) this.log.log(`Scheduled quotes: ${data.results.filter((one) => one.ok).length} of ${data.processed} sent`);
    } catch (error) {
      this.log.warn(`Scheduled quotes skipped: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
