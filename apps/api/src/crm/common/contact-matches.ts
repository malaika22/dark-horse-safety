import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import { splitQuoteContact } from '../quotes/quote-contact.util';

// The client's work orders and quotes hold their contact as a typed name, not as a link. These find the ones of a contact.

type LinkedContact = {
  id: string;
  isPrimary: boolean;
  primaryCustomerId: string | null;
  customers: { customerId: string }[];
};

/**
 * The customers whose work orders under this contact's name belong to this contact: per customer, the primary contact
 * among same-name contacts wins, else the lowest id. Without this each same-name copy counted all of them.
 */
export function ownedCustomerIds(me: LinkedContact, twins: LinkedContact[], customerIds: string[]) {
  const rank = (c: LinkedContact, cid: string) => [c.isPrimary && c.primaryCustomerId === cid ? 0 : 1, c.id] as const;
  const linkedTo = (c: LinkedContact, cid: string) =>
    c.primaryCustomerId === cid || c.customers.some((l) => l.customerId === cid);
  return customerIds.filter((cid) => {
    const [mine, myId] = rank(me, cid);
    return !twins.some((t) => {
      if (!linkedTo(t, cid)) return false;
      const [theirs, theirId] = rank(t, cid);
      return theirs < mine || (theirs === mine && theirId < myId);
    });
  });
}

/** The contact's name, and the customers at which that name means this contact. */
async function nameAt(prisma: PrismaService, id: string) {
  const select = { id: true, fullName: true, isPrimary: true, primaryCustomerId: true, customers: { select: { customerId: true } } };
  const contact = await prisma.contact.findUnique({ where: { id }, select });
  if (!contact) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Contact not found' });
  const linked = [...new Set([contact.primaryCustomerId, ...contact.customers.map((link) => link.customerId)])].filter((cid) => cid !== null);
  // The handoff made several same-name contacts under one customer; that name's rows go to one of them only.
  const twins = linked.length
    ? await prisma.contact.findMany({
        where: {
          id: { not: id },
          archivedAt: null,
          fullName: { equals: contact.fullName.trim(), mode: 'insensitive' },
          OR: [{ primaryCustomerId: { in: linked } }, { customers: { some: { customerId: { in: linked } } } }],
        },
        select,
      })
    : [];
  return { name: contact.fullName, customerIds: ownedCustomerIds(contact, twins, linked) };
}

/** The jobs of a contact: picked on a job made in the app, or named on the client's work order of one of its customers. */
export async function contactJobIds(prisma: PrismaService, id: string) {
  const { name, customerIds } = await nameAt(prisma, id);
  // The handoff record key is the submission number (unique index), so this reads only the customers' work orders.
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM "WorkOrder" WHERE "contactId" = ${id}
    UNION
    SELECT w.id FROM "WorkOrder" w
    JOIN "HandoffRecord" h ON h.dataset = 'work_order' AND h."recordKey" = w."submissionNumber"
    WHERE w."contactId" IS NULL AND w."customerId" = ANY(${customerIds})
      AND lower(trim(h.payload->>'contact_name')) = lower(trim(${name}))`;
  return rows.map((row) => row.id);
}

/** The same for quotes: the contact picked on the quote, or the name typed on the client's quote form. */
export async function contactQuoteIds(prisma: PrismaService, id: string) {
  const { name, customerIds } = await nameAt(prisma, id);
  const plain = (value?: string | null) => (value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const rows = await prisma.$queryRaw<{ id: string; linked: boolean; typed: string | null }[]>`
    SELECT q.id, q."contactId" IS NOT NULL AS linked, h.payload->'fields'->>'CONTACT NAME & PHONE NUMBER' AS typed FROM "Quote" q
    LEFT JOIN "HandoffRecord" h ON h.dataset = 'supp_customer_quotes' AND h.payload->>'submission_number' = q."quoteNumber"
    WHERE q."contactId" = ${id} OR (q."contactId" IS NULL AND q."customerId" = ANY(${customerIds}))`;
  return [...new Set(rows.filter((row) => row.linked || plain(splitQuoteContact(row.typed).name) === plain(name)).map((row) => row.id))];
}
