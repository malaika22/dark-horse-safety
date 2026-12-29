import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsQuery } from './dto/mobile.dto';
import { MobileContext } from './mobile-context.service';

/** The technician's list, as it was saved when things were decided (notices.ts). Reading it works nothing out. */
@Injectable()
export class MobileNotificationsService {
  constructor(private readonly ctx: MobileContext, private readonly prisma: PrismaService) {}

  private shape(n: Prisma.MobileNotificationGetPayload<object>) {
    return {
      id: n.id, type: n.type, title: n.title, body: n.body, actionLabel: n.actionLabel, reference: n.reference,
      requiresAction: n.requiresAction, resolved: n.resolved || (!n.requiresAction && n.readAt != null),
      read: n.readAt != null, createdAt: n.createdAt,
    };
  }

  /** NT-1 */
  async list(userId: string, q: NotificationsQuery) {
    await this.ctx.actor(userId);
    const tab = q.tab ?? 'ALL';
    const where: Prisma.MobileNotificationWhereInput = { userId };
    if (tab === 'UNREAD') where.readAt = null;
    if (tab === 'ACTION_REQUIRED') Object.assign(where, { requiresAction: true, resolved: false });
    if (tab === 'RESOLVED') where.OR = [{ resolved: true }, { requiresAction: false, readAt: { not: null } }];
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const [rows, total, unread] = await Promise.all([
      this.prisma.mobileNotification.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.mobileNotification.count({ where }),
      this.prisma.mobileNotification.count({ where: { userId, readAt: null } }),
    ]);
    return { data: { items: rows.map((r) => this.shape(r)), page, pageSize, total, unreadCount: unread } };
  }

  /** NT-2 */
  async unreadCount(userId: string) {
    await this.ctx.actor(userId);
    const [unread, action] = await Promise.all([
      this.prisma.mobileNotification.count({ where: { userId, readAt: null } }),
      this.prisma.mobileNotification.count({ where: { userId, requiresAction: true, resolved: false } }),
    ]);
    return { data: { unreadCount: unread, actionRequiredCount: action } };
  }

  /** NT-3 */
  async markRead(userId: string, id: string) {
    await this.ctx.actor(userId);
    const n = await this.ctx.mustFind(this.prisma.mobileNotification.findFirst({ where: { id, userId } }), 'Notification');
    await this.prisma.mobileNotification.update({ where: { id }, data: { readAt: n.readAt ?? new Date() } });
    return { data: { id, read: true } };
  }

  /** NT-4 */
  async markAllRead(userId: string) {
    await this.ctx.actor(userId);
    const r = await this.prisma.mobileNotification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });
    return { data: { updated: r.count } };
  }
}
