-- How a work order got its quote: OFFICE = linked by hand, DATA = matched from the client's data. Empty: made from the quote, or no quote.
ALTER TABLE "WorkOrder" ADD COLUMN "quoteLinkSource" TEXT;
