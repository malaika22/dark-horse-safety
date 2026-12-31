import type { Prisma } from '@prisma/client';

/** Read from the invoice's own dates; an undone invoice stays undone. */
export const INVOICE_STATES = ['prepared', 'sent', 'undone'] as const;
export type InvoiceState = (typeof INVOICE_STATES)[number];

export const invoiceState = (invoice: { sentOn: Date | null; undoneAt: Date | null }): InvoiceState => (invoice.undoneAt ? 'undone' : invoice.sentOn ? 'sent' : 'prepared');

export const STATE_IS: Record<InvoiceState, Prisma.InvoiceWhereInput> = {
  prepared: { undoneAt: null, sentOn: null },
  sent: { undoneAt: null, sentOn: { not: null } },
  undone: { undoneAt: { not: null } },
};
