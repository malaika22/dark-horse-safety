import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CrmRecordStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

@Injectable()
export class CompliancePacketsService {
  constructor(private readonly prisma: PrismaService) {}

  private currentPeriod() {
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    return { start, end, label: `${MONTHS[start.getUTCMonth()]} ${start.getUTCFullYear()}` };
  }

  private async primaryEmail(customerId: string): Promise<string | null> {
    const link = await this.prisma.contactCustomer.findFirst({
      where: { customerId, contact: { email: { not: null } } },
      orderBy: { isPrimary: 'desc' },
      select: { contact: { select: { email: true } } },
    });
    return link?.contact.email ?? null;
  }

  /** One monthly packet per active customer for the current period. */
  private async ensureCurrentPeriod() {
    const period = this.currentPeriod();
    const customers = await this.prisma.customer.findMany({
      where: { status: CrmRecordStatus.ACTIVE },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take: 200,
    });
    const existing = await this.prisma.compliancePacket.findMany({
      where: { packetType: 'Monthly Safety', periodLabel: period.label },
      select: { customerId: true },
    });
    const have = new Set(existing.map((e) => e.customerId));
    for (const c of customers) {
      if (have.has(c.id)) continue;
      await this.prisma.compliancePacket.create({
        data: {
          customerId: c.id,
          customerName: c.name,
          packetType: 'Monthly Safety',
          periodLabel: period.label,
          periodStart: period.start,
          periodEnd: period.end,
          recipientEmail: await this.primaryEmail(c.id),
        },
      });
    }
  }

  private present(p: {
    id: string;
    customerId: string;
    customerName: string;
    packetType: string;
    periodLabel: string;
    periodEnd: Date;
    itemCount: number;
    format: string;
    status: string;
    recipientEmail: string | null;
    generatedAt: Date | null;
    sentAt: Date | null;
  }) {
    const overdue = p.status === 'PENDING' && p.periodEnd.getTime() < Date.now();
    return {
      id: p.id,
      customerId: p.customerId,
      customerName: p.customerName,
      packetType: p.packetType,
      periodLabel: p.periodLabel,
      itemCount: p.itemCount,
      format: p.format,
      status: overdue ? 'OVERDUE' : p.status,
      recipientEmail: p.recipientEmail,
      generatedAt: p.generatedAt,
      sentAt: p.sentAt,
    };
  }

  async list(q?: string, status?: string) {
    await this.ensureCurrentPeriod();
    const rows = await this.prisma.compliancePacket.findMany({
      where: q ? { customerName: { contains: q, mode: 'insensitive' } } : {},
      orderBy: [{ periodStart: 'desc' }, { customerName: 'asc' }],
    });
    let items = rows.map((r) => this.present(r));
    const kpi = {
      packets: items.length,
      customers: new Set(items.map((i) => i.customerId)).size,
      ready: items.filter((i) => i.status === 'READY').length,
      pending: items.filter((i) => i.status === 'PENDING').length,
      sent: items.filter((i) => i.status === 'SENT').length,
      overdue: items.filter((i) => i.status === 'OVERDUE').length,
    };
    if (status) items = items.filter((i) => i.status === status.toUpperCase());
    return { data: { items, kpi, syncedAt: new Date().toISOString() } };
  }

  async generate(id: string) {
    const p = await this.prisma.compliancePacket.findUnique({ where: { id } });
    if (!p) throw new NotFoundException('Packet not found');
    const itemCount = await this.prisma.workOrder.count({
      where: {
        customerId: p.customerId,
        archivedAt: null,
        serviceDate: { gte: p.periodStart, lt: p.periodEnd },
      },
    });
    const row = await this.prisma.compliancePacket.update({
      where: { id },
      data: {
        itemCount,
        status: 'READY',
        generatedAt: new Date(),
        sentAt: null,
        recipientEmail: p.recipientEmail ?? (await this.primaryEmail(p.customerId)),
      },
    });
    return { data: this.present(row) };
  }

  /** Records that the packet was sent to the customer. No email is dispatched here. */
  async markSent(id: string) {
    const p = await this.prisma.compliancePacket.findUnique({ where: { id } });
    if (!p) throw new NotFoundException('Packet not found');
    if (p.status !== 'READY' && p.status !== 'SENT') {
      throw new BadRequestException('Generate the packet before marking it sent');
    }
    if (!p.recipientEmail) throw new BadRequestException('No recipient email on file for this customer');
    const row = await this.prisma.compliancePacket.update({
      where: { id },
      data: { status: 'SENT', sentAt: new Date() },
    });
    return { data: this.present(row) };
  }
}
