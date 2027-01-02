import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { MobileNotification } from '@prisma/client';
import { JWT } from 'google-auth-library';
import { sessionMayContinue } from '../auth/session-user';
import { PrismaService } from '../prisma/prisma.service';

type Account = {
  project_id: string;
  client_email: string;
  private_key: string;
};
/** GONE: this install no longer exists. RETRY: Firebase had a problem. REFUSED: trying again gives the same answer. */
type Outcome = 'SENT' | 'GONE' | 'RETRY' | 'REFUSED';

/** Older news is in the list already; a pop-up about it would only confuse. */
const LATE_MS = 60 * 60_000;
const BATCH = 100;
const AT_ONCE = 10;

/** FIREBASE_SERVICE_ACCOUNT holds the key file Firebase gives you, as it is or in base64. */
export function firebaseAccount(raw: string | undefined): Account | null {
  const text = raw?.trim();
  if (!text) return null;
  let account: Partial<Account>;
  try {
    account = JSON.parse(
      text.startsWith('{')
        ? text
        : Buffer.from(text, 'base64').toString('utf8'),
    ) as Partial<Account>;
  } catch {
    throw new Error(
      'FIREBASE_SERVICE_ACCOUNT is not the JSON key file from Firebase',
    );
  }
  const { project_id, client_email, private_key } = account ?? {};
  if (!project_id || !client_email || !private_key)
    throw new Error(
      'FIREBASE_SERVICE_ACCOUNT misses project_id, client_email or private_key',
    );
  // Some env screens keep the line breaks of the key as the two characters \n.
  return {
    project_id,
    client_email,
    private_key: private_key.replace(/\\n/g, '\n'),
  };
}

/** Firebase accepts only text in `data`. The phone opens the notice from it, like a row of GET /notifications. */
export function pushMessage(
  token: string,
  notice: Pick<
    MobileNotification,
    'id' | 'type' | 'title' | 'body' | 'reference'
  >,
) {
  return {
    message: {
      token,
      notification: { title: notice.title, body: notice.body },
      data: {
        notificationId: notice.id,
        type: notice.type,
        ...(notice.reference
          ? { reference: JSON.stringify(notice.reference) }
          : {}),
      },
      android: { priority: 'HIGH' },
      apns: {
        headers: { 'apns-priority': '10' },
        payload: { aps: { sound: 'default' } },
      },
    },
  };
}

/** Sends the saved notices (notices.ts) to the technicians' phones through Firebase Cloud Messaging. */
@Injectable()
export class PushService implements OnModuleInit {
  private readonly log = new Logger(PushService.name);
  private running = false;
  private account: Account | null = null;
  private google: JWT | null = null;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    try {
      this.account = firebaseAccount(process.env.FIREBASE_SERVICE_ACCOUNT);
    } catch (error) {
      // Push is an extra: a wrong key must not keep the whole API from starting.
      this.log.error(`Push is off: ${(error as Error).message}`);
      return;
    }
    if (!this.account)
      return this.log.warn('Push is off: FIREBASE_SERVICE_ACCOUNT is not set');
    this.google = new JWT({
      email: this.account.client_email,
      key: this.account.private_key,
      scopes: ['https://www.googleapis.com/auth/firebase.messaging'],
    });
    this.log.log(`Push is on: Firebase project ${this.account.project_id}`);
  }

  @Cron(CronExpression.EVERY_10_SECONDS)
  async tick() {
    if (process.env.NODE_ENV === 'test' || this.running || !this.account)
      return;
    this.running = true;
    try {
      await this.sendWaiting();
    } catch (error) {
      this.log.warn(`Push skipped: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  async sendWaiting(now = new Date()) {
    const since = new Date(now.getTime() - LATE_MS);
    await this.prisma.mobileNotification.updateMany({
      where: { push: 'WAITING', createdAt: { lt: since } },
      data: { push: 'LATE' },
    });
    const waiting = await this.prisma.mobileNotification.findMany({
      where: { push: 'WAITING' },
      orderBy: { createdAt: 'asc' },
      take: BATCH,
    });
    if (!waiting.length) return;
    // First, so that a refused key leaves every notice waiting.
    const access = await this.accessToken();
    const phones = await this.phonesOf([
      ...new Set(waiting.map((notice) => notice.userId)),
    ]);
    for (let i = 0; i < waiting.length; i += AT_ONCE) {
      await Promise.all(
        waiting
          .slice(i, i + AT_ONCE)
          .map((notice) =>
            this.sendOne(notice, phones.get(notice.userId) ?? [], access),
          ),
      );
    }
  }

  protected async accessToken() {
    const { token } = await this.google!.getAccessToken();
    if (!token) throw new Error('Google gave no access token');
    return token;
  }

  /** Only phones of people who may still use the app. */
  private async phonesOf(userIds: string[]) {
    const [devices, people] = await Promise.all([
      this.prisma.mobileDevice.findMany({
        where: {
          userId: { in: userIds },
          pushEnabled: true,
          pushToken: { not: null },
        },
        select: { userId: true, pushToken: true },
      }),
      this.prisma.employee.findMany({
        where: {
          userId: { in: userIds },
          mobileAppAccess: true,
          archivedAt: null,
        },
        select: { userId: true, user: { select: { status: true } } },
      }),
    ]);
    const allowed = new Set(
      people
        .filter(
          (person) => person.user && sessionMayContinue(person.user.status),
        )
        .map((person) => person.userId),
    );
    const phones = new Map<string, string[]>();
    for (const { userId, pushToken } of devices) {
      const own = phones.get(userId) ?? [];
      if (pushToken && allowed.has(userId) && !own.includes(pushToken))
        phones.set(userId, [...own, pushToken]);
    }
    return phones;
  }

  private async sendOne(
    notice: MobileNotification,
    tokens: string[],
    access: string,
  ) {
    const finish = (push: string) =>
      this.prisma.mobileNotification.updateMany({
        where: { id: notice.id, push: 'SENDING' },
        data: { push },
      });
    // Taken by one server only, so nobody's phone rings twice.
    const { count } = await this.prisma.mobileNotification.updateMany({
      where: { id: notice.id, push: 'WAITING' },
      data: { push: 'SENDING' },
    });
    if (!count) return;
    if (notice.readAt || notice.resolved) return finish('SEEN');
    if (!tokens.length) return finish('NO_PHONE');

    const outcomes = await Promise.all(
      tokens.map((token) => this.post(token, notice, access)),
    );
    const gone = tokens.filter((_, i) => outcomes[i] === 'GONE');
    if (gone.length)
      await this.prisma.mobileDevice.updateMany({
        where: { pushToken: { in: gone } },
        data: { pushToken: null },
      });
    // One phone that got it is enough: a second try would ring that one again.
    if (outcomes.includes('SENT')) return finish('SENT');
    if (outcomes.includes('RETRY')) return finish('WAITING');
    return finish(outcomes.includes('REFUSED') ? 'FAILED' : 'NO_PHONE');
  }

  private async post(
    token: string,
    notice: MobileNotification,
    access: string,
  ): Promise<Outcome> {
    try {
      const res = await fetch(
        `https://fcm.googleapis.com/v1/projects/${this.account!.project_id}/messages:send`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${access}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(pushMessage(token, notice)),
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (res.ok) return 'SENT';
      const { error } = (await res.json().catch(() => ({}))) as {
        error?: { status?: string; details?: { errorCode?: string }[] };
      };
      const code =
        error?.details?.find((detail) => detail.errorCode)?.errorCode ??
        error?.status ??
        '';
      if (code === 'UNREGISTERED') return 'GONE';
      // The token is not logged: whoever has it can be sent messages.
      this.log.warn(
        `Firebase answered ${res.status} ${code} for notice ${notice.id}`,
      );
      return res.status === 401 || res.status === 429 || res.status >= 500
        ? 'RETRY'
        : 'REFUSED';
    } catch {
      this.log.warn(`Firebase did not answer for notice ${notice.id}`);
      return 'RETRY';
    }
  }
}
