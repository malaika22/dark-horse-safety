/**
 * Purchase order lines in the forms' "INTERNAL CONSUMABLE RESTOCK" / "CAPITAL ASSET" sections: the client's v7.11
 * supplement (supp_vendor_purchase_orders) keeps them as QUANTITY.1 / UNIT PRICE.1 / TOTAL.1 (and .2), but the v8
 * table (supp_purchase_orders_v8) has no amount for them, so those PurchaseOrder rows load with no quantity, price or
 * total (21 POs, e.g. 2026 36000848-PO showed $0 instead of 3 x $45).
 * Fills only rows that have none of the three, from the supplement row with the same record key, so a second run
 * changes 0 and nothing the app wrote is touched. Nothing is deleted. `run(prisma)` returns counts.
 */
// "$5,632.2" / "9,058" -> numeric; anything else stays NULL.
const num = (field) => `CASE WHEN regexp_replace(s.payload->'fields'->>'${field}', '[$,[:space:]]', '', 'g') ~ '^-?[0-9]+(\\.[0-9]+)?$'
  THEN regexp_replace(s.payload->'fields'->>'${field}', '[$,[:space:]]', '', 'g')::numeric END`;
const field = (name) => `NULLIF(trim(s.payload->'fields'->>'${name}'), '')`;

async function run(prisma) {
  // .1 is the restock section (item in ITEM NUMBER OR DESCRIPTION), .2 the capital asset section (ITEM DESCRIPTION.1).
  const changed = await prisma.$executeRawUnsafe(`
    UPDATE "PurchaseOrder" po SET
      quantity = COALESCE(${num('QUANTITY.1')}, ${num('QUANTITY.2')}),
      "unitPrice" = COALESCE(${num('UNIT PRICE.1')}, ${num('UNIT PRICE.2')}),
      "lineTotal" = COALESCE(${num('TOTAL.1')}, ${num('TOTAL.2')}),
      "itemDescription" = COALESCE(po."itemDescription", ${field('ITEM DESCRIPTION.1')}, ${field('ITEM NUMBER OR DESCRIPTION')}, ${field('ITEM NUMBER')}),
      "updatedAt" = now()
    FROM "HandoffRecord" s
    WHERE s.dataset = 'supp_vendor_purchase_orders' AND s."recordKey" = po.code
      AND po.quantity IS NULL AND po."unitPrice" IS NULL AND po."lineTotal" IS NULL
      AND COALESCE(${num('TOTAL.1')}, ${num('TOTAL.2')}) IS NOT NULL`);
  return { poSectionLinesFilled: changed };
}

module.exports = { run };
