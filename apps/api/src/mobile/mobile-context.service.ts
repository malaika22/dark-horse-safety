import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Employee, Prisma } from '@prisma/client';
import { UploadsService } from '../common/services/uploads.service';
import { ensureCycles } from '../hr/pay-cycle/cycle-calendar';
import { YARD_TZ, yardYmd } from '../common/utils/yard-time.util';
import { PrismaService } from '../prisma/prisma.service';
import { MobileSettingsLink } from './mobile-settings-link.service';
import { saveNotices, type NoticeText } from './notices';

export const MILES_PER_METER = 0.000621371;

export function pad(n: number) {
  return String(n).padStart(2, '0');
}

/** "HH:mm" on the yard (Texas) wall clock — the format TimeEntry.clockIn/clockOut use; the server runs in UTC. */
export function hhmm(d: Date) {
  return d.toLocaleTimeString('en-GB', { timeZone: YARD_TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

/** The yard day of `d` as a @db.Date value (UTC midnight). A value already at UTC midnight keeps its day. */
export function dateOnly(d: Date) {
  return new Date(`${yardYmd(d)}T00:00:00.000Z`);
}

export function isoDate(d: Date) {
  return d.toISOString().slice(0, 10);
}

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
) {
  const R = 6371000;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function num(v: unknown): number {
  if (v === null || v === undefined) return 0;
  return Number(v);
}

export const employeeName = (e: { firstName: string; lastName: string; displayName: string | null }) =>
  e.displayName ?? `${e.firstName} ${e.lastName}`;

/** Where an employee note came from. PUT .../notes replaces only its own note, which has no kind. */
export type NoteKind = 'CLOCK_IN' | 'CLOCK_OUT' | 'NOTE';

/** A technician's note on a time entry. `createdAt` is what the office page reads, `at` what the app reads. */
export function newNote(text: string, at: Date, kind?: NoteKind) {
  const when = at.toISOString();
  return { id: `n-${randomUUID()}`, text: text.trim(), at: when, createdAt: when, by: 'EMPLOYEE', ...(kind ? { kind } : {}) };
}

export type MobileActor = { userId: string; employee: Employee };

@Injectable()
export class MobileContext {
  constructor(
    readonly prisma: PrismaService,
    private readonly link: MobileSettingsLink,
    private readonly uploads: UploadsService,
  ) {}

  /**
   * A file field can arrive as a URL (already uploaded) or inline as base64.
   * Inline files are stored under uploads/mobile/<folder>/ and their URL is returned.
   */
  async fileUrl(
    folder: string,
    url?: string | null,
    file?: { fileName: string; contentBase64: string } | null,
  ): Promise<string | undefined> {
    if (file?.contentBase64) {
      const saved = await this.uploads.saveBase64({
        folder: `mobile/${folder}`,
        fileName: file.fileName,
        contentBase64: file.contentBase64,
      });
      return saved.url;
    }
    return url ?? undefined;
  }

  /** Store an inline file and keep its storage path (see fileUrl when only the URL is needed). */
  saveFile(folder: string, file: { fileName: string; contentBase64: string; mimeType?: string }) {
    return this.uploads.saveBase64({ ...file, folder: `mobile/${folder}` });
  }

  /**
   * Resolve the signed-in user to the Employee the office tied to it (Employee.userId).
   * Never matched by email or name: anyone can sign up with someone else's.
   */
  async actor(userId: string): Promise<MobileActor> {
    const employee = await this.prisma.employee.findUnique({
      where: { userId },
    });
    if (!employee || employee.archivedAt) {
      throw new ForbiddenException({
        code: 'EMPLOYEE_NOT_LINKED',
        message: 'Your login is not linked to an active employee record. Ask the office to link it.',
      });
    }
    if (!employee.mobileAppAccess) {
      throw new ForbiddenException({
        code: 'MOBILE_ACCESS_DISABLED',
        message: 'Mobile app access is disabled for this employee.',
      });
    }
    return { userId, employee };
  }

  /**
   * Idempotent write: the first call with a clientRequestId runs `fn` and stores
   * its response; replays return the stored response without running again.
   */
  async idempotent<T>(
    userId: string,
    clientRequestId: string | undefined,
    fn: () => Promise<T>,
  ): Promise<T> {
    if (!clientRequestId) return fn();
    const key = `${userId}:${clientRequestId}`;
    // Sent again while the first one still runs (the phone gave up waiting): it gets that one's answer.
    // shortcut: only within this server process; claim the key in the database when the API runs on more than one.
    const running = this.running.get(key);
    if (running) return running as Promise<T>;
    const answer = this.once(key, fn).finally(() => this.running.delete(key));
    this.running.set(key, answer);
    return answer;
  }

  private readonly running = new Map<string, Promise<unknown>>();

  private async once<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const hit = await this.prisma.mobileRequestLog.findUnique({
      where: { key },
    });
    if (hit) return hit.response as T;
    const result = await fn();
    try {
      await this.prisma.mobileRequestLog.create({
        data: { key, response: result as unknown as Prisma.InputJsonValue },
      });
    } catch {
      // concurrent duplicate; the first write wins
    }
    return result;
  }

  async cycleLabelFor(date: Date): Promise<string> {
    const d = dateOnly(date);
    const find = () => this.prisma.payCycle.findFirst({ where: { startDate: { lte: d }, endDate: { gte: d } } });
    // Cycles past the client's data are added lazily (Pay Cycle page): add them here too, so a clock-in gets its cycle.
    const cycle = (await find()) ?? ((await ensureCycles(this.prisma)) ? await find() : null);
    // No pay cycle set up for this day yet: no label rather than a made-up "YYYY-00".
    if (!cycle) return '';
    return cycle.code.includes('-')
      ? cycle.code
      : `${d.getUTCFullYear()}-${pad(cycle.cycleNumber)}`;
  }

  /** A notice about the phone's own step (a flagged clock-in, a failed sync). The office's decisions use `tell`. */
  async notify(tx: Prisma.TransactionClient, userId: string, notice: NoticeText) {
    await saveNotices(tx, [{ ...notice, userId }], !(await this.link.inAppAllowed(notice.type)));
  }

  async mustFind<T>(p: Promise<T | null>, what: string): Promise<T> {
    const row = await p;
    if (!row) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: `${what} not found`,
      });
    }
    return row;
  }
}
