-- Invoices the office makes from approved tickets. Two new tables; no existing row changes.
-- "liveTicketId" is unique: a ticket is never on two invoices that stand.

-- CreateTable
CREATE TABLE "Invoice" (
    "id" TEXT NOT NULL,
    "number" TEXT,
    "customerId" TEXT NOT NULL,
    "invoiceDate" DATE NOT NULL,
    "dueDate" DATE,
    "terms" TEXT,
    "poNumber" TEXT,
    "total" DECIMAL(14,2) NOT NULL,
    "recipient" TEXT,
    "sentOn" DATE,
    "sentByName" TEXT,
    "undoneAt" TIMESTAMP(3),
    "undoneByName" TEXT,
    "undoneReason" TEXT,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceTicket" (
    "invoiceId" TEXT NOT NULL,
    "salesTicketId" TEXT NOT NULL,
    "liveTicketId" TEXT,

    CONSTRAINT "InvoiceTicket_pkey" PRIMARY KEY ("invoiceId","salesTicketId")
);

-- CreateIndex
CREATE INDEX "Invoice_customerId_idx" ON "Invoice"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceTicket_liveTicketId_key" ON "InvoiceTicket"("liveTicketId");

-- CreateIndex
CREATE INDEX "InvoiceTicket_salesTicketId_idx" ON "InvoiceTicket"("salesTicketId");

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceTicket" ADD CONSTRAINT "InvoiceTicket_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceTicket" ADD CONSTRAINT "InvoiceTicket_salesTicketId_fkey" FOREIGN KEY ("salesTicketId") REFERENCES "SalesTicket"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceTicket" ADD CONSTRAINT "InvoiceTicket_liveTicketId_fkey" FOREIGN KEY ("liveTicketId") REFERENCES "SalesTicket"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
