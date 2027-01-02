/**
 * What history-fingerprint.cjs hashes. One entry per table that holds the client's imported rows:
 *
 *   history  SQL that is true for an imported row (the table is `t`). Rows made by the app or by a test are not hashed.
 *   columns  the columns hashed, in this order. A new column is reported until it is listed here or in `ignored`.
 *            Adding, removing or moving a name changes the table's checksum: take a new fingerprint first.
 *   ignored  columns the app or a server start sets on imported rows by itself, so they prove nothing.
 *            `updatedAt` is ignored everywhere.
 *   living   the office may edit these rows, so a difference on live is not always a fault.
 *   key      the primary key, when it is not `id`.
 */
const { PAY_FIELDS, PAY_INSIDE } = require('./handoff-trim.cjs');

const tables = {
  ArchivedCanvas: {
    history: "reason = 'IMPORTED FROM THE GOCANVAS HANDOFF'",
    columns: `id name category version subs lastLabel reason window restored sortOrder`,
  },
  Contact: {
    history: "code LIKE 'CON-H-%'",
    living: true,
    columns: `id code fullName roleTitle email mobile officePhone preferredMethod isPrimary notes linkedFromScan status
      lastActivityAt archivedAt assignedRepId primaryCustomerId locationLabel createdAt photoUrl linkedIn timeZone
      doNotContact howWeMet`,
  },
  ContactCustomer: {
    history: `EXISTS (SELECT 1 FROM "Contact" p WHERE p.id = t."contactId" AND p.code LIKE 'CON-H-%' AND p."primaryCustomerId" = t."customerId")`,
    living: true,
    columns: `id contactId customerId roleAtCustomer isPrimary createdAt`,
  },
  Customer: {
    history: "code ~ '^([0-9]+|NM-.+|UNASSIGNED)$'",
    living: true,
    ignored: 'openJobs',
    columns: `id code name legalEntityName status industry website phone email billingAddress mailingAddress paymentTerms
      creditLimit taxExempt taxId pricingTier netsuiteId isnId veriforceId msaOnFile msaExpiry coiExpiry w9OnFile
      clockInRadius requiresPo defaultRequiredForms lastActivityAt archivedAt assignedRepId createdAt
      minBillableBlock autoFlagNoShow accountNotes customerType source logoUrl parentCompanyId netsuiteLastSyncAt
      netsuiteLastResult netsuiteSyncError netsuiteAutoExport accountOwnerName`,
  },
  CustomerOwnedEquipment: {
    history: "code LIKE 'COE-H-%'",
    columns: `id code description customerId customerName wellSite county lastInspectionResult lastInspectionAt nextDueAt
      status customerOwned type model serial reviewedAt reviewedBy archivedAt createdAt deviceCount formName
      submissionNumber`,
  },
  DispatchAssignment: {
    history: `EXISTS (SELECT 1 FROM "WorkOrder" p WHERE p.id = t."workOrderId" AND p."recordKind" IS NOT NULL)`,
    // Set in the app only, and refused on a client job (P4-S7).
    ignored: 'truckName mileage extraCosts respondBy reassignedAt replacedById',
    columns: `id workOrderId employeeId scheduledDate startTime endTime jobType status conflictKind conflictLabel
      declineReason notes postedAt acceptedAt declinedAt responseMinutes overrideReason overrideByName
      overriddenAt notifyTechnician createdAt`,
  },
  Employee: {
    history: "code ~ '^(PAY|TRN|EXT)-'",
    living: true,
    ignored: 'hasOpenTimeEdit userId',
    columns: `id code firstName lastName roleTitle status assignedTruck hoursThisCycle certExpiringLabel certExpiringTone
      bbsThisWeek crew certificationHeld missingBbs onLeave archivedAt supervisorId createdAt displayName email
      phone homeAddress hireDate employmentType payType directReportsCount maxClockInRadiusEnabled
      maxClockInRadius minBillableBlock autoFlagNoShow ptoBalance ptoAnnual ptoUsed ptoScheduled sickBalance
      sickAnnual sickUsed holidayBalance holidayObserved holidayTaken cycleRt cycleOt cyclePto lastDay
      terminatedAt offboardingStartedAt timeEntries trainingCerts equipment auditHistory offboardingTasks
      outstandingItems notes dateOfBirth emergencyContactName emergencyContactPhone jobTitle payRate
      overtimeEligible adpEmployeeId defaultTimeCategory roleTemplate moduleOverrides mobileAppAccess sendInvite
      sseEnabled sseMentorId ssePeriodDays sseEvaluationSchedule companyCreditCard cardLast4 ppeIssued
      assignedEquipment certReminderLeadDays certIssuingBody certIssueDate certExpiryDate payHistory`,
  },
  EodActivityLine: {
    history: `EXISTS (SELECT 1 FROM "EodReport" p WHERE p.id = t."eodReportId" AND p."reportCode" ~ '^EOD-[0-9]{4}-[0-9]+-DAR$')`,
    columns: `id eodReportId summary sortOrder`,
  },
  EodReport: {
    history: `"reportCode" ~ '^EOD-[0-9]{4}-[0-9]+-DAR$'`,
    columns: `id reportCode reportDate submittedAt activitiesCount callsCount callsDetail visitsCount visitsDetail
      meetingsCount meetingsNote quotesNote pipelineNote notes status pipelineValue quotesSent closedToday
      nextDayPlan repId createdAt repName`,
  },
  Expense: {
    history: "code LIKE 'EXP-H-%'",
    // The data step expense-people fills employeeId from the payroll name in HandoffRecord, which stays hashed there.
    ignored: 'employeeId workOrderId',
    columns: `id code expenseDate merchant category paymentMethod amount status receiptUrl notes archivedAt customerId
      locationId repId salesActivityId createdAt reimbursable receiptFileName receiptFileSizeBytes
      receiptCaptureMethod receiptLat receiptLng receiptCapturedAt flaggedAt approvedAt attendees noReceipt
      missingReceiptReason repName`,
  },
  FleetAssetProfile: {
    history: `EXISTS (SELECT 1 FROM "HandoffRecord" h WHERE h.dataset = 'fleet_asset' AND h."recordKey" = t."assetCode") AND "assetCode" !~ '^QA-'`,
    living: true,
    columns: `id assetCode profile`,
  },
  FleetCalibration: {
    history: "code LIKE 'CAL-H-%'",
    ignored: 'status',
    columns: `id code assetCode assetLabel model parentTruck lastCalAt nextDueAt result serial frequencyDays archivedAt
      createdAt supersededAt`,
  },
  FleetCalibrationExtra: {
    history: `EXISTS (SELECT 1 FROM "FleetCalibration" p WHERE p.id = t."calibrationId" AND p.code LIKE 'CAL-H-%')`,
    key: 'calibrationId',
    columns: `calibrationId extra`,
  },
  FleetInspection: {
    history: "code LIKE 'INS-H-%'",
    columns: `id code assetCode assetLabel parentTruck inspectorName inspectedAt dueAt result status type flags
      failedItems payrollBlocking hasLinkedRepair reviewedBy reviewedAt customerName locationLabel workOrderCode
      workOrderId repairCode archivedAt createdAt serial source findingsSummary checklistItems photos actionsTaken
      version parentInspectionId reInspectionId reInspectionDueAt editReason editDetails editedBy editedAt
      originalSnapshot formName submissionNumber`,
  },
  FleetLocation: {
    history: `EXISTS (SELECT 1 FROM "HandoffRecord" h WHERE h.dataset = 'supp_yards' AND lower(h.payload->>'name') = lower(t.name))`,
    living: true,
    columns: `id name type address city state latitude longitude responsibleName accessHours maxCapacity bayCount
      emergencyContact status notes archivedAt createdAt`,
  },
  FleetRepairDetail: {
    history: `EXISTS (SELECT 1 FROM "FleetRepairRequest" p WHERE p.id = t."repairId" AND p.code LIKE 'REP-H-%')`,
    key: 'repairId',
    columns: `repairId detail`,
  },
  FleetRepairRequest: {
    history: "code LIKE 'REP-H-%'",
    columns: `id code assetCode assetLabel issue priority vendorName assignedName etaAt etaLabel status parentTruck
      reportedAt inspectionCode purchaseOrder contactPhone archivedAt createdAt`,
  },
  FleetTruckProfile: {
    history: "documents = '[]' AND audit = '[]' AND movements = '[]' AND name !~ '^QA-'",
    living: true,
    columns: `id name documents inventory audit movements`,
  },
  ItemRateMapping: {
    history: "code LIKE 'IRM-H-%'",
    living: true,
    columns: `id code name dhsRate netsuiteItemId netsuiteRate unit duration effectiveFrom effectiveDetail autoSync
      archivedAt ownerId createdAt`,
  },
  Location: {
    history: "code ~ '^LOC-[0-9a-f]{12}$'",
    living: true,
    columns: `id code name wellPadNumber apiNumber county state latitude longitude siteType status accessNotes siteContact
      geofenceRadius gpsRequired nearestHospital openJobs gpsStatus city archivedAt customerId createdAt
      geofenceOverride hospitalPhone hospitalAddress hospitalDriveTime fireEmergency fireNonEmergency
      policeEmergency policeNonEmergency ambulance musterPoint sitePhotos evacuationMapUrl siteContactId
      emergencySource emsEmergency`,
  },
  NetSuiteCustomerDirectory: {
    history: "id LIKE 'nsdir\\_%'",
    living: true,
    columns: `id netsuiteId name legalName customerType createdAt`,
  },
  NetSuiteItemDirectory: {
    history: "id LIKE 'nsitem\\_%'",
    living: true,
    columns: `id netsuiteItemId name category createdAt rate`,
  },
  NetSuiteItemMapping: {
    history: "code LIKE 'NSI-H-%'",
    living: true,
    columns: `id code name category netsuiteItemId direction directionDetail health autoSync lastSyncAt lastResult
      syncError archivedAt ownerId createdAt`,
  },
  PayCycle: {
    history: `"endDate" <= DATE '2026-10-03'`,
    columns: `id code label cycleNumber startDate endDate createdAt status lockAt totalHours totalAmount closedAt
      payrollApprovedAt payrollReportAt payrollApprovedBy`,
  },
  PricingRule: {
    history: "code LIKE 'PR-H-%'",
    living: true,
    columns: `id code serviceItem rateType rate unit minimumCharge overtimeMultiplier effectiveFrom effectiveTo notes
      status archivedAt customerId ownerId createdAt overtimeThreshold halfDayRate minimumQuantity netsuiteItem
      appliesTo appliesToWells approvalStatus approvedBy approvedAt`,
  },
  PurchaseOrder: {
    history: "code LIKE '%|%'",
    columns: `id code poKind poNumber poDate vendorName purchaseType itemDescription quantity unitPrice lineTotal
      invoiceOrSalesOrder approvedBy billedBackToCustomer salesTicketNumber assetNumber employeeName
      submissionNumber workOrderId customerId createdAt`,
  },
  Quote: {
    history: `"quoteNumber" LIKE '%-CQ'`,
    columns: `id quoteNumber amount status approvalStatus expiresAt sentAt terms notes archivedAt customerId contactId
      ownerId createdAt revision hasPo poNumber scheduledSendAt scheduledTo scheduledSubject scheduledMessage
      convertedAt conversionOverrideReason convertedById ownerName`,
  },
  QuoteLineItem: {
    history: `EXISTS (SELECT 1 FROM "Quote" p WHERE p.id = t."quoteId" AND p."quoteNumber" LIKE '%-CQ')`,
    columns: `id quoteId item quantity rate amount sortOrder`,
  },
  RestrictedRecord: {
    history: "dataset NOT LIKE 'app.%'",
    ignored: 'id createdAt',
    columns: `dataset recordKey personKey keyId iv tag data`,
  },
  SafetyForm: {
    history: "code LIKE 'SF-HANDOFF-%'",
    // How the app handles a form filed on it; nobody files on these any more.
    ignored: 'needsApproval managersOnly createdById',
    columns: `id code title version status definition createdAt updatedByName`,
  },
  SafetyFormSubmission: {
    history: "code ~ '^(JSA|PTW)-H-'",
    ignored: 'needsApproval',
    columns: `id code formId workOrderId workOrderCode customerName locationLabel status values meta submittedById
      submittedByName submittedAt lockedAt createdAt formName submissionNumber`,
  },
  SalesActivity: {
    history: `"activityCode" ~ '^SA-[0-9]{4}-[0-9]+-'`,
    // True only on the app's own notes; the migration that marked them leaves the client's log out.
    ignored: 'automatic',
    columns: `id activityCode type subject outcome duration notes followUpAt status activityAt archivedAt customerId
      contactId repId linkedQuoteId createdAt createFollowUpTask logExpense attendees locationId nextAction
      repName`,
  },
  SalesTicket: {
    history: `"netsuiteStatus" = 'PRE_PLATFORM'`,
    columns: `id code workOrderId customerId employeeId serviceItem status submittedRate submittedHours hoursLocked
      rateSource submittedValue adjustedRate adjustedValue rateDifference rateAdjustReason rateAdjustedAt
      rateAdjustedByName rateAdjustedById corrections returnNote dueBackBy notifyPush notifyEmail returnedAt
      returnedByName returnedById archivedAt createdAt locationLabel jobDateLabel workedHours billedHours
      deltaHours amount reconciliation issueLabel approvalStatus netsuiteStatus techStatus techExtraCount
      stMissing billingFlag workflowStep detailPacket formName submissionNumber invoicedTotal`,
  },
  TimeEntry: {
    history: `"importKey" IS NOT NULL`,
    // clockInAt, clockOutAt, code: set by the mobile clock only. workOrderId: the link the data step time-jobs puts
    // beside the client's typed code (workOrderCode, which stays hashed).
    ignored: 'clockInAt clockOutAt code workOrderId',
    columns: `id employeeId workDate cycleLabel workOrderShort workOrderCode category clockIn clockOut source hours
      workHours travelHours billable gpsFlagged gpsLabel status locked correctionRequested notes gpsTrail
      archivedAt createdAt systemSuggestedHours correctionApplied correctionReason jobLocation jobType
      salesTicketId customerName missingDocs docsSubmitted docsRequired payrollBlockCount gpsStatusLabel
      clockInLat clockInLng clockInDistanceMi clockOutLat clockOutLng clockOutDistanceMi jobLat jobLng
      jobSiteLabel payrollHours billableHours nonBillableReason nonBillableHours nonBillableContext adminNote
      requiredDocuments editHistory importKey importFlags duplicateOfId`,
  },
  TimeOffRequest: {
    history: `"adminNote" LIKE 'HANDOFF%'`,
    columns: `id employeeId type status startDate endDate startLabel endLabel dayCount hoursRequested balanceAfter
      coverage requestedAt requestedLabel reason adminNote crossesPayCycle archivedAt createdAt onCallDates
      assignedJobs durationMode partialHours coveragePersonId coveragePersonName allowOverride overrideRoles
      requireOverrideReason notifySupervisor attachments submissionNumber returnDate partDayDetail formType
      formStatus formFlags decisionNote decidedById decidedAt`,
  },
  TrainingCertificate: {
    history: `EXISTS (SELECT 1 FROM "TrainingRecord" r WHERE r."employeeId" = t."employeeId" AND r."topicCode" LIKE 'HO-%' AND r.topic = t.label AND r."expiryAt" IS NOT DISTINCT FROM t."expiryAt" AND (t."fileName" IS NULL OR r."submissionNumber" = t."fileName"))`,
    columns: `id employeeId label expiryAt verification issuingBody fileName fileSize renewalReminder createdAt fileUrl`,
  },
  TrainingCourse: {
    history: `EXISTS (SELECT 1 FROM "TrainingRecord" r WHERE r."courseId" = t.id AND r."topicCode" LIKE 'HO-%')`,
    columns: `id name kind createdAt`,
  },
  TrainingRecord: {
    history: `"topicCode" LIKE 'HO-%'`,
    columns: `id employeeId courseId topic topicCode kind completedAt expiryAt mentorId mentorName score cost issuingBody
      instructor verification status certificateName certificateSize reminderLead notes createdAt certificateUrl
      submissionNumber scoreValue certType`,
  },
  UnaccountedAsset: {
    history: "history->0->>'entry' LIKE 'CLIENT REGISTER:%'",
    columns: `id assetLabel assetCode replacementValue lastTruck lastHolder markedMissingAt locateDays status chargeMethod
      chargeReason notifyTechnician chargedAmount history archivedAt createdAt lastSeenBy`,
  },
  WorkOrder: {
    history: `"recordKind" IS NOT NULL`,
    // The loaders never wrote these on a client row. The data steps job-contacts and job-po fill contactId, poRequired
    // and poNumber from the client's own form (which stays hashed in HandoffRecord); the rest is the app's. The client's
    // files hold no link between a quote and a job: the office makes it (crm/quotes/quote-link.service.ts).
    ignored: 'poNumber poRequired poDate poFileName poFileUrl poRequestedAt poReceivedAt contactId scope highPriority quoteId quoteLinkSource seriesId seriesDay',
    columns: `id code title category status serviceDate scheduledStart scheduledEnd notes amount lineItemsSnapshot
      crewAssignedAt equipmentAssignedAt formsCompletedAt eligibilityVerifiedAt customerId locationId
      assignedRepId archivedAt createdAt revenueSource submissionNumber isTest jobType recordKind serviceEndDate`,
  },
  WorkOrderAsset: {
    history: `EXISTS (SELECT 1 FROM "WorkOrder" p WHERE p.id = t."workOrderId" AND p."recordKind" IS NOT NULL)`,
    columns: `id workOrderId assetCode createdAt`,
  },
  WorkOrderPhoto: {
    history: `EXISTS (SELECT 1 FROM "WorkOrder" p WHERE p.id = t."workOrderId" AND p."recordKind" IS NOT NULL) AND t."storageKey" NOT LIKE 'uploads/%'`, // uploads/ = taken in the mobile app
    ignored: 'capturedAt lat lng takenById',
    columns: `id workOrderId storageKey mediaId kind formName columnName createdAt`,
  },
};

/** HandoffRecord datasets: the client's raw rows, by dataset and record key. */
const datasets = `
  air_report audit bbs customer_name_alias customer_name_ambiguous customer_pricing equipment_inspection
  fleet_asset incident location media_record media_wo payroll_check payroll_name_alias person_name_map
  supp_asset_hydro_6yr_dates supp_calibration_gas_readings supp_calibration_next_due_v83 supp_contact_extras
  supp_customer_extras supp_customer_quotes supp_customer_receivables supp_document_submittals
  supp_employee_extras supp_employee_pto_by_type supp_eod_activity_lines supp_eod_reports supp_expenses
  supp_extra_forms_v8 supp_fleet_inspection_details supp_form_gps supp_item_catalog supp_jsa_calibration_due_dates
  supp_jsa_details supp_login_users supp_off_cycle_runs supp_pay_cycles supp_permit_to_work_details
  supp_price_list_v83 supp_profile supp_purchase_orders_v8 supp_ref_items918 supp_ref_register_asset_register
  supp_register_truck_summary supp_sales_activity supp_sales_reps supp_sales_ticket_derived
  supp_sales_ticket_extras supp_site_emergency_contacts supp_sse_mentor_ratings supp_supervisor_by_timesheet_row
  supp_truck_assignments supp_truck_consumables supp_vehicle_inspections supp_vendor_purchase_orders
  supp_work_order_extras supp_yards time_correction work_order`;

/** Tables with no client rows: settings, logins, logs and what people enter in the app. */
const appTables = `
  AccessAuditEvent AccessRole AccessTeam AccessUser AdditionalFormRequest BonusDeduction BookClubSubmission
  BusinessRule CalendarSettings CardReconException CardReconciliation CloseoutReview CompanyProfile
  CompliancePacket CrmDocument CrmSyncState CrmTask CustomerRequirement DataIntegration DeviceHistoryEvent
  DeviceReset EquipmentRule FieldDevice FieldDeviceQueueItem FleetCorrectiveAction FleetCustomerOwnedExtra
  FormCorrectionRequest FormDraft FormFiling FormLibraryStat FormReview FormRule FormSubmission FormTemplate GlobalDefaults GpsFlag
  HandoffLoad HomeLocationChangeRequest HrGpsFlag Invite Invoice InvoiceTicket LocationAccessRequest MobileDevice MobileNotification
  MobileOtpCode MobileProfile MobileRequestLog NotificationPreference NotificationRecipient ObservedHoliday
  OnCallAssignment OnCallRules OnCallSwapRequest PasswordResetToken PayCycleSettings PaymentCard PayrollExport PayrollExportPerson PayrollRules
  QuoteAttachment QuoteVersion RecordEvent RecordStatusMapping RecurringSeriesOccurrence RecurringSeriesTechnician RecurringWorkOrderSeries
  RetentionClass RetentionPolicy RouteRule RuleOverride SafetyFormVersion SafetyRecord SalesTicketOfficeLine SalesTicketVersion SavedView SettingsFormRule SsePairing
  SupervisorMessage SupervisorMessageReply SupervisorRoute SyncErrorCase SyncIncident SyncIncidentAttempt SyncIncidentItem
  SyncIncidentStep TimeCategory TimeEditRequest TimeEntryPause TrainingAssignment User WeeklyReport
  WorkOrderRequiredForm _prisma_migrations`;

/**
 * Where pay sits in plain rows until scripts/seal-pay.cjs seals it and removes it. These tables and datasets are
 * hashed a second time without those fields ("without pay"): the step changes their normal checksum, and must not
 * change this one.
 */
const withoutPay = {
  tables: { Employee: ['payRate', 'payHistory'], PayCycle: ['totalAmount'] },
  datasets: {
    ...Object.fromEntries(Object.entries(PAY_INSIDE).map(([dataset, { object, fields }]) => [dataset, { object, fields }])),
    ...Object.fromEntries(Object.entries(PAY_FIELDS).map(([dataset, fields]) => [dataset, { object: null, fields }])),
  },
};

const words = (text) => text.trim().split(/\s+/);

module.exports = {
  tables: Object.fromEntries(
    Object.entries(tables).map(([name, table]) => [
      name,
      { key: 'id', living: false, ...table, columns: words(table.columns), ignored: ['updatedAt', ...words(table.ignored ?? '')] },
    ]),
  ),
  datasets: words(datasets),
  appTables: words(appTables),
  withoutPay,
};
