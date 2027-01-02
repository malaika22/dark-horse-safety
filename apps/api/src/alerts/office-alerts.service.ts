import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { MailService } from '../auth/mail.service';
import { yardInstant, yardYmd } from '../common/utils/yard-time.util';
import { TO_APPROVE } from '../hr/time-entries/time-entries.service';
import { saveNotices } from '../mobile/notices';
import { billingOverview } from '../operations/finance/billing-list';
import { PrismaService } from '../prisma/prisma.service';
import { appPermits } from '../safety/records/safety-live.sync';
import { withForms } from '../safety/records/safety-ops.service';

/** What one switch of Settings → Notifications is about right now: a key per thing, so each is emailed once. */
export type AlertState = { keys: string[]; title: string; href: string };
type Alert = { code: string; id: string; now?: boolean; read: () => Promise<AlertState> };

const SOON_DAYS = 30;
const s = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const LAST = 'alerts:last';

/** Settings → Notifications: "In-app" shows an event in the bell, "Email" mails it to the admins and supervisors. */
@Injectable()
export class OfficeAlertsService {
  private readonly log = new Logger(OfficeAlertsService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  private readonly alerts: Alert[] = [
    { code: 'NP-01', id: 'billing-discrepancies', read: () => this.billing() },
    { code: 'NP-02', id: 'time-edits', now: true, read: () => this.timeEdits() },
    { code: 'NP-03', id: 'time-to-approve', read: () => this.timesheets() },
    { code: 'NP-04', id: 'sync-failed', read: () => this.syncFailed() },
    { code: 'NP-05', id: 'expiring-soon', read: () => this.expiring() },
    { code: 'NP-06', id: 'cycle-ready', read: () => this.cycle() },
    { code: 'NP-07', id: 'permits-expiring', now: true, read: () => this.permits() },
  ];

  private async switchedOn(channel: 'inApp' | 'email') {
    const rows = await this.prisma.notificationPreference.findMany({ where: { [channel]: true }, select: { code: true } });
    const codes = new Set(rows.map((row) => row.code));
    return this.alerts.filter((alert) => codes.has(alert.code));
  }

  /** The bell's lines. One that can't be read is left out, so it never takes the others with it. */
  async bell() {
    const items = await Promise.all(
      (await this.switchedOn('inApp')).map(async (alert) => {
        try {
          const { keys, title, href } = await alert.read();
          return keys.length ? { id: alert.id, title, href } : null;
        } catch (error) {
          this.log.warn(`${alert.code} not read: ${(error as Error).message}`);
          return null;
        }
      }),
    );
    return items.filter((item) => item !== null);
  }

  /** Why the last alert email did not reach somebody; null when it did, or none was sent yet. */
  async emailProblem() {
    return (await this.prisma.sentMark.findUnique({ where: { key: LAST } }))?.problem ?? null;
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async tick() {
    if (process.env.NODE_ENV === 'test' || this.running) return;
    this.running = true;
    try {
      await this.emailNew();
      await this.tellTechnicians();
    } catch (error) {
      this.log.warn(`Alerts skipped: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /** Emails what is new since the last time: at once for what can't wait, the rest once a day after 7 AM yard time. */
  async emailNew(now = new Date()) {
    const today = yardYmd(now);
    for (const alert of await this.switchedOn('email')) {
      if (!alert.now) {
        if (now < yardInstant(today, 7 * 60)) continue;
        if (!(await this.claim([`alert-day:${alert.code}:${today}`])).length) continue;
      }
      const { keys, title, href } = await alert.read();
      const fresh = await this.claim(keys.map((key) => `alert:${alert.code}:${key}`));
      if (fresh.length) await this.email(title, href, fresh.length, keys.length);
    }
  }

  /** Takes the keys nobody took before: a second server, or the next round, gets none of them. */
  private async claim(keys: string[]) {
    if (!keys.length) return [];
    return this.prisma.sentMark.createManyAndReturn({ data: [...new Set(keys)].map((key) => ({ key })), skipDuplicates: true, select: { key: true } });
  }

  private async email(title: string, href: string, fresh: number, all: number) {
    const managers = await this.prisma.user.findMany({ where: { role: { in: ['ADMIN', 'SUPERVISOR'] }, status: 'ACTIVE', email: { not: null } }, select: { email: true } });
    const link = `${this.config.get<string>('FRONTEND_URL', 'http://localhost:3000').replace(/\/$/, '')}${href}`;
    let problem: string | null = null;
    for (const { email } of managers) {
      const result = await this.mail.sendCrmEmail({
        to: email!,
        subject: title,
        title,
        bodyHtml: `${fresh < all ? `<p>${fresh} new since the last email.</p>` : ''}<p><a href="${link}">Open the list</a></p><p>You get this because the alert is switched on in Settings, Notifications.</p>`,
        kind: 'office-alert',
      });
      if (!result.sent) problem = result.reason;
    }
    await this.prisma.sentMark.upsert({ where: { key: LAST }, create: { key: LAST, problem }, update: { problem, createdAt: new Date() } });
  }

  /** The permit alert is for the technician too: a line in the phone app's list. */
  async tellTechnicians() {
    if (!(await this.switchedOn('inApp')).some((alert) => alert.code === 'NP-07')) return;
    const permits = (await this.expiringPermits()).filter((permit) => permit.submissionId);
    if (!permits.length) return;
    const forms = await this.prisma.safetyFormSubmission.findMany({ where: { id: { in: permits.map((permit) => permit.submissionId!) } }, select: { id: true, submittedById: true } });
    const by = new Map(forms.map((form) => [form.id, form.submittedById]));
    await saveNotices(
      this.prisma,
      permits.flatMap((permit) => {
        const userId = by.get(permit.submissionId!);
        return userId
          ? [{ userId, thread: `permit-expiring:${permit.id}`, at: new Date(permit.expiresAt!), type: 'PERMIT_EXPIRING', title: 'Permit expires soon', body: `${permit.id} expires ${permit.expiry}. Stop or renew it before then.`, reference: { type: 'FORM_SUBMISSION', id: permit.submissionId } }]
          : [];
      }),
    );
  }

  private async billing(): Promise<AlertState> {
    const [lines, hours] = await Promise.all((['lines', 'hours'] as const).map((view) => billingOverview(this.prisma, { view, pageSize: 500 })));
    const ids = (list: typeof lines) => list.data.items.filter((ticket) => !ticket.client).map((ticket) => ticket.id);
    const [a, b] = [ids(lines), ids(hours)];
    const keys = [...new Set([...a, ...b])];
    return { keys, title: `${s(keys.length, 'ticket')} with a billing difference this pay cycle`, href: `/operations/billing?view=${b.length ? 'hours' : 'lines'}` };
  }

  private async timeEdits(): Promise<AlertState> {
    // Waiting for the office: not the ones waiting for the technician's answer.
    const rows = await this.prisma.timeEditRequest.findMany({ where: { status: 'PENDING' }, select: { id: true } });
    return { keys: rows.map((row) => row.id), title: `${s(rows.length, 'time correction')} from technicians to decide`, href: '/hr/time-entries?tab=edit-requests&status=OPEN' };
  }

  private async timesheets(): Promise<AlertState> {
    const rows = await this.prisma.timeEntry.findMany({ where: TO_APPROVE, select: { id: true } });
    return { keys: rows.map((row) => row.id), title: `${s(rows.length, 'time entry', 'time entries')} to approve`, href: '/hr/time-entries?status=TO_APPROVE&cycle=all' };
  }

  private async syncFailed(): Promise<AlertState> {
    const rows = await this.prisma.fieldDevice.findMany({ where: { failed: { gt: 0 } }, select: { id: true } });
    return { keys: rows.map((row) => `${row.id}:${yardYmd(new Date())}`), title: `${s(rows.length, 'phone')} could not send everything`, href: '/settings/integrations?tab=mobile-sync' };
  }

  private async expiring(): Promise<AlertState> {
    const from = new Date(`${yardYmd(new Date())}T00:00:00Z`);
    const within = { gte: from, lte: new Date(from.getTime() + SOON_DAYS * 864e5) };
    const [calibrations, certificates] = await Promise.all([
      this.prisma.fleetCalibration.findMany({ where: { archivedAt: null, supersededAt: null, nextDueAt: within }, select: { id: true } }),
      this.prisma.trainingCertificate.findMany({ where: { expiryAt: within, employee: { archivedAt: null } }, select: { id: true } }),
    ]);
    const parts = [calibrations.length && s(calibrations.length, 'calibration'), certificates.length && s(certificates.length, 'certificate')].filter(Boolean);
    return {
      keys: [...calibrations, ...certificates].map((row) => row.id),
      title: `${parts.join(' and ')} due within ${SOON_DAYS} days`,
      href: calibrations.length ? '/fleet/calibration' : '/hr/training',
    };
  }

  private async cycle(): Promise<AlertState> {
    const rows = await this.prisma.payCycle.findMany({
      where: { status: 'OPEN', closedAt: null, endDate: { lt: new Date(`${yardYmd(new Date())}T00:00:00Z`) } },
      select: { id: true },
    });
    return { keys: rows.map((row) => row.id), title: `${s(rows.length, 'pay cycle')} ended and can be closed`, href: '/hr/payroll' };
  }

  private async expiringPermits() {
    const now = Date.now();
    return withForms(await appPermits(this.prisma)).filter((permit) => {
      const left = permit.expiresAt ? Date.parse(permit.expiresAt) - now : NaN;
      return left > 0 && left <= 2 * 3_600_000 && permit.type === 'PTW' && permit.status !== 'REJECTED' && permit.status !== 'RETURNED';
    });
  }

  private async permits(): Promise<AlertState> {
    const rows = await this.expiringPermits();
    return { keys: rows.map((row) => `${row.id}:${row.expiresAt}`), title: `${s(rows.length, 'permit')} expiring within 2 hours`, href: rows.length === 1 ? `/safety/permits/${encodeURIComponent(rows[0].id)}` : '/safety/filed-forms?kind=permit&due=ending' };
  }
}
