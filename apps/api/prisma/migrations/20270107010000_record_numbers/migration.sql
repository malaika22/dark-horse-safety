-- One number sequence per kind of record the app numbers (src/common/services/next-code.ts), so two saves at once or a
-- removed row can no longer give a number twice. Only reads the tables, changes no row, and never moves a sequence back,
-- so it can run again.
DO $$
DECLARE
  k RECORD;
  seq TEXT;
  source TEXT;
  top BIGINT;
BEGIN
  FOR k IN
    SELECT * FROM (VALUES
      ('customer', 'Customer', 'code', 'CUST', 0),
      ('contact', 'Contact', 'code', 'CON', 0),
      ('location', 'Location', 'code', 'LOC', 0),
      ('pricingRule', 'PricingRule', 'code', 'PR', 0),
      ('requirement', 'CustomerRequirement', 'code', 'REQ', 0),
      ('formRule', 'FormRule', 'code', 'FR', 0),
      ('routeRule', 'RouteRule', 'code', 'RR', 0),
      ('eodReport', 'EodReport', 'reportCode', 'EOD', 0),
      ('salesActivity', 'SalesActivity', 'activityCode', 'SA', 0),
      ('expense', 'Expense', 'code', 'EXP', 0),
      ('cardReconciliation', 'CardReconciliation', 'code', 'CR', 0),
      ('quote', 'Quote', 'quoteNumber', 'Q', 0),
      ('workOrder', 'WorkOrder', 'code', 'WO', 0),
      ('task', 'CrmTask', 'code', 'TASK', 0),
      ('employee', 'Employee', 'code', 'EMP', 1000),
      ('supervisorRoute', 'SupervisorRoute', 'code', 'SR', 0),
      ('recurringSeries', 'RecurringWorkOrderSeries', 'code', 'SER', 0),
      ('inspection', 'FleetInspection', 'code', 'INS', 0),
      ('correctiveAction', 'FleetCorrectiveAction', 'code', 'CA', 0),
      ('calibration', 'FleetCalibration', 'code', 'CAL', 0),
      ('repair', 'FleetRepairRequest', 'code', 'REP', 0),
      ('inspectionRepair', 'FleetRepairRequest', 'code', 'RR', 2000),
      ('equipmentRule', 'EquipmentRule', 'code', 'ER', 0),
      ('customerOwned', 'CustomerOwnedEquipment', 'code', 'COE', 0),
      ('assetGM', 'FleetAssetProfile', 'assetCode', 'GM', 1000),
      ('assetSC', 'FleetAssetProfile', 'assetCode', 'SC', 1000),
      ('assetFE', 'FleetAssetProfile', 'assetCode', 'FE', 1000),
      ('assetAT', 'FleetAssetProfile', 'assetCode', 'AT', 1000),
      ('assetSF', 'FleetAssetProfile', 'assetCode', 'SF', 1000),
      ('assetAS', 'FleetAssetProfile', 'assetCode', 'AS', 1000),
      ('purchaseOrder', 'SalesTicket', NULL, 'PO-APP', 0)
    ) AS v(kind, tbl, col, prefix, floor)
  LOOP
    seq := format('%I', k.kind || '_code_seq');
    EXECUTE 'CREATE SEQUENCE IF NOT EXISTS ' || seq;

    -- App-made POs are kept on the sales ticket.
    source := CASE WHEN k.col IS NULL
      THEN $q$(SELECT jsonb_path_query("detailPacket", '$.vendorPos.items[*].code') #>> '{}' AS c FROM "SalesTicket")$q$
      ELSE format('(SELECT %I AS c FROM %I)', k.col, k.tbl) END;
    -- At most 9 digits: a longer one is no count (some client sites have a 12-digit key, e.g. LOC-972728045699).
    EXECUTE format('SELECT max(substring(c from %L)::bigint) FROM %s t', '(?i)^' || k.prefix || '-([0-9]{1,9})$', source) INTO top;
    PERFORM setval(seq::regclass, GREATEST(nextval(seq::regclass), k.floor + 1, COALESCE(top, 0) + 1), false);
  END LOOP;
END $$;
