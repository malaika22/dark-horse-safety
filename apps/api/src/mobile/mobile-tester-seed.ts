import {
  AccountStatus,
  AdditionalFormStatus,
  AdditionalFormUrgency,
  CloseoutStatus,
  CrmRecordStatus,
  DispatchAssignmentStatus,
  DispatchJobType,
  EmployeeStatus,
  FleetCalibrationResult,
  FleetCalibrationStatus,
  FleetInspectionResult,
  FleetInspectionStatus,
  FleetRepairPriority,
  FleetRepairStatus,
  FormCorrectionStatus,
  HrGpsFlagDecision,
  HrGpsFlagType,
  OnCallStatus,
  OnCallZone,
  PayCycleStatus,
  Prisma,
  PrismaClient,
  SafetyFormStatus,
  SafetySubmissionStatus,
  SalesTicketStatus,
  TimeEditRequestStatus,
  TimeEditRequestType,
  TimeEntryCategory,
  TimeEntrySource,
  TimeEntryStatus,
  TimeOffStatus,
  TimeOffType,
  TrainingVerification,
  UserRole,
} from '@prisma/client';

/**
 * Puts the mobile tester records on whatever database this API is connected to.
 * Runs in the API process (no second Node process) and does nothing once the rows exist.
 * Set SEED_ON_BOOT=false to skip.
 */

const section = (id: string, title: string, fields: object[]) => ({ id, title, required: true, fields });

const JSA = [
  section('job', 'Job details', [
    { id: 'site', type: 'TEXT', label: 'Site', placeholder: 'Well or pad name', required: true },
    { id: 'job_date', type: 'DATE', label: 'Date', required: true },
    { id: 'start_time', type: 'TIME', label: 'Start time', required: true },
    { id: 'location', type: 'GPS', label: 'Location', required: true },
    { id: 'h2s', type: 'CHECKBOX', label: 'H2S present' },
    { id: 'crew_size', type: 'NUMBER', label: 'Crew on site', required: true },
  ]),
  section('hazards', 'Hazards', [
    { id: 'hazard_types', type: 'MULTIPLE_CHOICES', label: 'Hazards identified', required: true, options: ['H2S', 'Pinch points', 'Overhead loads'] },
    { id: 'risk_level', type: 'SINGLE_CHOICE', label: 'Overall risk', required: true, options: ['Low', 'Medium', 'High'] },
    { id: 'controls', type: 'TEXT', label: 'Controls and notes' },
  ]),
  section('signoff', 'Sign off', [
    { id: 'site_photo', type: 'PHOTO', label: 'Site photo' },
    { id: 'technician_signature', type: 'SIGNATURE', label: 'Technician signature', required: true },
  ]),
];

const PERMIT = [
  section('permit', 'Permit', [
    { id: 'site', type: 'TEXT', label: 'Site', required: true },
    { id: 'work_type', type: 'DROPDOWN', label: 'Work type', required: true, options: ['Hot work', 'Confined space', 'Line break'] },
    { id: 'issuer_signature', type: 'SIGNATURE', label: 'Issuer signature', required: true },
  ]),
];

const BBS = [
  section('observation', 'Observation', [
    { id: 'site', type: 'TEXT', label: 'Site', required: true },
    { id: 'observed_behaviour', type: 'SINGLE_CHOICE', label: 'Behaviour observed', required: true, options: ['Safe', 'At risk'] },
  ]),
];

function utcDay(offset: number) {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + offset);
  return d;
}

let started = false;

export async function ensureMobileTesterData(prisma: PrismaClient) {
  if (started || process.env.SEED_ON_BOOT === 'false') return;
  started = true;
  try {
    if (await ready(prisma)) {
      console.log('Mobile tester data already present');
    } else {
      console.log('Seeding mobile tester data for sabih.sk1@gmail.com');
      await seed(prisma);
      console.log('Mobile tester data seeded');
    }
    await fillRemainingGets(prisma);
    await seedEveryMobileUser(prisma);
  } catch (error) {
    console.error('Mobile tester seed failed', error);
  }
}

const seededUsers = new Set<string>();

/** Give this login the same mobile GET records, whichever account it is. */
export async function ensureUserMobileGets(prisma: PrismaClient, userId: string) {
  if (seededUsers.has(userId)) return;
  try {
    const done = await seedOneUser(prisma, userId);
    if (done) seededUsers.add(userId);
  } catch (error) {
    throw error;
  }
}

async function seedEveryMobileUser(prisma: PrismaClient) {
  const users = await prisma.user.findMany({
    where: { status: { not: AccountStatus.DISABLED } },
    select: { id: true },
  });
  for (const user of users) {
    try {
      await ensureUserMobileGets(prisma, user.id);
    } catch (error) {
      console.error('Mobile seed skipped a user', user.id, error);
    }
  }
}

async function ready(prisma: PrismaClient) {
  const emp = await prisma.employee.findUnique({ where: { code: 'EMP-4602' }, select: { id: true, assignedTruck: true } });
  if (!emp?.assignedTruck) return false;
  const today = utcDay(0);
  const [posted, accepted, forms, openCycle, closedCycle, edits] = await Promise.all([
    prisma.dispatchAssignment.count({ where: { employeeId: emp.id, status: 'POSTED' } }),
    prisma.dispatchAssignment.count({ where: { employeeId: emp.id, status: 'ACCEPTED', scheduledDate: { gte: today } } }),
    prisma.safetyForm.count({ where: { code: 'SF-MOBILE-JSA', status: 'ACTIVE' } }),
    prisma.payCycle.count({ where: { status: 'OPEN', startDate: { lte: today }, endDate: { gte: today } } }),
    prisma.payCycle.count({ where: { status: 'CLOSED' } }),
    prisma.timeEditRequest.count({ where: { employeeId: emp.id, status: 'PENDING' } }),
  ]);
  return posted > 0 && accepted > 0 && forms > 0 && openCycle > 0 && closedCycle > 0 && edits > 0;
}

async function seed(prisma: PrismaClient) {
  const supervisor = await prisma.employee.upsert({
    where: { code: 'EMP-1001' },
    update: {
      firstName: 'Jose',
      lastName: 'Martinez',
      displayName: 'J. Martinez',
      roleTitle: 'Tech II · Lead',
      phone: '(701) 555-0142',
      status: EmployeeStatus.ACTIVE,
      archivedAt: null,
    },
    create: {
      code: 'EMP-1001',
      firstName: 'Jose',
      lastName: 'Martinez',
      displayName: 'J. Martinez',
      roleTitle: 'Tech II · Lead',
      phone: '(701) 555-0142',
      status: EmployeeStatus.ACTIVE,
      email: 'jmartinez@dhs.com',
    },
  });

  const user = await prisma.user.upsert({
    where: { email: 'sabih.sk1@gmail.com' },
    update: { status: AccountStatus.ACTIVE, role: UserRole.TECHNICIAN, firstName: 'Sabih', lastName: 'SK' },
    create: {
      email: 'sabih.sk1@gmail.com',
      firstName: 'Sabih',
      lastName: 'SK',
      role: UserRole.TECHNICIAN,
      status: AccountStatus.ACTIVE,
      phone: '14325554602',
    },
  });

  await prisma.employee.updateMany({ where: { userId: user.id, NOT: { code: 'EMP-4602' } }, data: { userId: null } });
  const employee = await prisma.employee.upsert({
    where: { code: 'EMP-4602' },
    update: {
      firstName: 'Sabih',
      lastName: 'SK',
      displayName: 'Sabih SK',
      roleTitle: 'Field Technician',
      status: EmployeeStatus.ACTIVE,
      email: user.email,
      phone: '(432) 555-4602',
      homeAddress: '410 W Texas Ave, Midland, TX 79701',
      assignedTruck: 'TRK-42',
      crew: 'Permian North Crew',
      supervisorId: supervisor.id,
      mobileAppAccess: true,
      userId: user.id,
      archivedAt: null,
      emergencyContactName: 'Site desk',
      emergencyContactPhone: '(432) 555-0190',
      ppeIssued: ['HARD HAT', 'FR COVERALLS', 'STEEL TOES'],
      assignedEquipment: ['4-GAS MONITOR', 'H2S MONITOR'],
    },
    create: {
      code: 'EMP-4602',
      firstName: 'Sabih',
      lastName: 'SK',
      displayName: 'Sabih SK',
      roleTitle: 'Field Technician',
      status: EmployeeStatus.ACTIVE,
      email: user.email,
      phone: '(432) 555-4602',
      homeAddress: '410 W Texas Ave, Midland, TX 79701',
      hireDate: new Date('2024-06-01T12:00:00.000Z'),
      assignedTruck: 'TRK-42',
      crew: 'Permian North Crew',
      supervisorId: supervisor.id,
      mobileAppAccess: true,
      userId: user.id,
      emergencyContactName: 'Site desk',
      emergencyContactPhone: '(432) 555-0190',
      ppeIssued: ['HARD HAT', 'FR COVERALLS', 'STEEL TOES'],
      assignedEquipment: ['4-GAS MONITOR', 'H2S MONITOR'],
      jobTitle: 'Field Technician',
      payRate: 32,
    },
  });

  await prisma.mobileProfile.upsert({
    where: { userId: user.id },
    update: {
      homeAddress: '410 W Texas Ave, Midland, TX 79701',
      homeLat: 31.8973,
      homeLng: -102.0779,
      homeLocationSetAt: utcDay(0),
      notificationsEnabled: true,
    },
    create: {
      userId: user.id,
      homeAddress: '410 W Texas Ave, Midland, TX 79701',
      homeLat: 31.8973,
      homeLng: -102.0779,
      homeLocationSetAt: utcDay(0),
      notificationsEnabled: true,
    },
  });

  const customer = await prisma.customer.upsert({
    where: { code: 'CUST-M-4602' },
    update: { name: 'Permian Basin Energy', status: CrmRecordStatus.ACTIVE },
    create: { code: 'CUST-M-4602', name: 'Permian Basin Energy', status: CrmRecordStatus.ACTIVE, industry: 'Oil & Gas' },
  });

  const sites = [
    { code: 'LOC-M-4602-A', name: 'Wolfcamp 12-4H', lat: 31.9973, lng: -102.0779, radius: '500' },
    { code: 'LOC-M-4602-B', name: 'Spraberry Pad 7', lat: 31.8457, lng: -102.3676, radius: '1000' },
    { code: 'LOC-M-4602-C', name: 'Avalon 9H', lat: 31.99, lng: -102.1, radius: '500' },
    { code: 'LOC-M-4602-D', name: 'Delaware', lat: 31.42, lng: -103.49, radius: '500' },
  ];
  const locations: Record<string, string> = {};
  for (const site of sites) {
    const row = await prisma.location.upsert({
      where: { code: site.code },
      update: {
        name: site.name,
        latitude: site.lat,
        longitude: site.lng,
        geofenceRadius: site.radius,
        county: 'Midland',
        state: 'TX',
        accessNotes: 'North gate. Call the board before entering.',
        musterPoint: 'Parking pad',
        siteContact: 'Site desk (432) 555-0190',
        gpsRequired: true,
        customerId: customer.id,
      },
      create: {
        code: site.code,
        name: site.name,
        latitude: site.lat,
        longitude: site.lng,
        geofenceRadius: site.radius,
        county: 'Midland',
        state: 'TX',
        accessNotes: 'North gate. Call the board before entering.',
        musterPoint: 'Parking pad',
        siteContact: 'Site desk (432) 555-0190',
        gpsRequired: true,
        customerId: customer.id,
      },
    });
    locations[site.code] = row.id;
  }

  const jobs = [
    { code: 'WO-46005950', title: 'Wireline logging – Wolfcamp 12-4H', category: 'Wireline', location: 'LOC-M-4602-A', offset: 0, status: DispatchAssignmentStatus.ACCEPTED },
    { code: 'WO-46005951', title: 'Pump down – Spraberry Pad 7', category: 'Pump Down', location: 'LOC-M-4602-B', offset: 1, status: DispatchAssignmentStatus.POSTED },
    { code: 'WO-46005952', title: 'Perforating – Avalon 9H', category: 'Perforating', location: 'LOC-M-4602-C', offset: -1, status: DispatchAssignmentStatus.ACCEPTED },
    { code: 'WO-46005953', title: 'H2S site prep – Delaware', category: 'H2S', location: 'LOC-M-4602-D', offset: -2, status: DispatchAssignmentStatus.ACCEPTED },
  ];
  const orders: Record<string, { id: string }> = {};
  for (const job of jobs) {
    const order = await prisma.workOrder.upsert({
      where: { code: job.code },
      update: {
        title: job.title,
        category: job.category,
        status: CrmRecordStatus.IN_PROGRESS,
        customerId: customer.id,
        locationId: locations[job.location],
        notes: 'H2S monitor required. Gate code 4412.',
      },
      create: {
        code: job.code,
        title: job.title,
        category: job.category,
        status: CrmRecordStatus.IN_PROGRESS,
        customerId: customer.id,
        locationId: locations[job.location],
        notes: 'H2S monitor required. Gate code 4412.',
        serviceDate: utcDay(job.offset),
      },
    });
    orders[job.code] = order;
  }

  await prisma.formRule.upsert({
    where: { code: 'FR-M-4602' },
    update: { formTemplate: 'JSA', required: true, status: CrmRecordStatus.ACTIVE, appliesTo: 'ALL', customerId: customer.id },
    create: { code: 'FR-M-4602', formTemplate: 'JSA', required: true, status: CrmRecordStatus.ACTIVE, appliesTo: 'ALL', customerId: customer.id, due: 'Before Closeout', version: 'V1' },
  });

  await prisma.dispatchAssignment.deleteMany({ where: { employeeId: employee.id, workOrder: { code: { in: jobs.map((job) => job.code) } } } });
  let postedId: string | null = null;
  const assignmentByCode: Record<string, string> = {};
  for (const job of jobs) {
    const row = await prisma.dispatchAssignment.create({
      data: {
        workOrderId: orders[job.code].id,
        employeeId: employee.id,
        scheduledDate: utcDay(job.offset),
        startTime: '07:00',
        endTime: '15:30',
        jobType: DispatchJobType.VISIT,
        status: job.status,
        postedAt: utcDay(0),
        notes: 'H2S monitor required. Gate code 4412.',
        acceptedAt: job.status === DispatchAssignmentStatus.ACCEPTED ? utcDay(0) : null,
      },
    });
    assignmentByCode[job.code] = row.id;
    if (job.status === DispatchAssignmentStatus.POSTED) postedId = row.id;
  }

  const openStart = utcDay(-6);
  const openEnd = utcDay(7);
  const closedEnd = utcDay(-7);
  const closedStart = utcDay(-20);
  await prisma.payCycle.upsert({
    where: { code: 'MOBILE-OPEN' },
    update: { label: 'Current cycle', cycleNumber: 9002, startDate: openStart, endDate: openEnd, status: PayCycleStatus.OPEN },
    create: { code: 'MOBILE-OPEN', label: 'Current cycle', cycleNumber: 9002, startDate: openStart, endDate: openEnd, status: PayCycleStatus.OPEN },
  });
  await prisma.payCycle.upsert({
    where: { code: 'MOBILE-CLOSED' },
    update: { label: 'Previous cycle', cycleNumber: 9001, startDate: closedStart, endDate: closedEnd, status: PayCycleStatus.CLOSED, closedAt: closedEnd },
    create: { code: 'MOBILE-CLOSED', label: 'Previous cycle', cycleNumber: 9001, startDate: closedStart, endDate: closedEnd, status: PayCycleStatus.CLOSED, closedAt: closedEnd },
  });

  await prisma.timeEntry.deleteMany({ where: { employeeId: employee.id, jobSiteLabel: 'MOBILE-SEED-4602' } });
  const mondayIndex = (utcDay(0).getUTCDay() + 6) % 7;
  const entryIds: string[] = [];
  for (let back = 0; back <= mondayIndex; back += 1) {
    const overtime = back === 1 || (mondayIndex === 0 && back === 0);
    const created = await prisma.timeEntry.create({
      data: {
        employeeId: employee.id,
        workDate: utcDay(-back),
        cycleLabel: 'MOBILE-OPEN',
        workOrderCode: 'WO-46005950',
        customerName: customer.name,
        category: overtime ? TimeEntryCategory.OVERTIME : back >= 2 ? TimeEntryCategory.NON_BILLABLE : TimeEntryCategory.REGULAR,
        clockIn: '07:00',
        clockOut: '15:30',
        source: TimeEntrySource.MOBILE,
        hours: 8.5,
        workHours: 7.5,
        travelHours: 1,
        billable: back < 2,
        gpsFlagged: overtime,
        gpsLabel: overtime ? '2MIN' : 'CLEAR',
        status: back === mondayIndex ? TimeEntryStatus.LOCKED : TimeEntryStatus.APPROVED,
        locked: back === mondayIndex,
        jobSiteLabel: 'MOBILE-SEED-4602',
      },
    });
    entryIds.push(created.id);
  }
  await prisma.timeEditRequest.deleteMany({ where: { employeeId: employee.id, workOrderCode: 'WO-46005950' } });
  if (entryIds[0]) {
    await prisma.timeEditRequest.create({
      data: {
        employeeId: employee.id,
        timeEntryId: entryIds[0],
        workDate: utcDay(0),
        dateLabel: utcDay(0).toISOString().slice(0, 10),
        cycleLabel: 'MOBILE-OPEN',
        workOrderCode: 'WO-46005950',
        customerName: customer.name,
        type: TimeEditRequestType.CLOCK_OUT_CHANGE,
        status: TimeEditRequestStatus.PENDING,
        deltaHours: 0.5,
        deltaLabel: '+0.5h',
        originalClockIn: '07:00',
        originalClockOut: '15:30',
        originalHours: 8.5,
        requestedClockIn: '07:00',
        requestedClockOut: '16:00',
        requestedHours: 9,
        technicianReason: 'Forgot to clock out at the pad gate',
      },
    });
  }

  await prisma.hrGpsFlag.deleteMany({ where: { employeeId: employee.id } });
  await prisma.hrGpsFlag.create({
    data: {
      employeeId: employee.id,
      type: HrGpsFlagType.OUTSIDE_GEOFENCE,
      eventAt: new Date(),
      distanceMi: 1.4,
      geofenceFt: 500,
      workOrder: 'WO-46005950',
      customer: customer.name,
      eventType: 'CLOCK-IN',
      decision: HrGpsFlagDecision.PENDING,
      jobLat: 31.9973,
      jobLng: -102.0779,
      clockLat: 32.0173,
      clockLng: -102.0579,
    },
  });

  const forms = [
    { code: 'SF-MOBILE-JSA', title: 'Job Safety Analysis', definition: JSA },
    { code: 'SF-MOBILE-PERMIT', title: 'Permit to Work', definition: PERMIT },
    { code: 'SF-MOBILE-BBS', title: 'Behavior Based Safety', definition: BBS },
  ];
  const formIds: Record<string, string> = {};
  for (const form of forms) {
    const row = await prisma.safetyForm.upsert({
      where: { code: form.code },
      update: { title: form.title, status: SafetyFormStatus.ACTIVE, definition: form.definition },
      create: { code: form.code, title: form.title, status: SafetyFormStatus.ACTIVE, version: 'V1.0', definition: form.definition },
    });
    formIds[form.code] = row.id;
  }

  const filed = orders['WO-46005953'];
  await prisma.safetyFormSubmission.upsert({
    where: { code: 'SFS-M-4602' },
    update: {
      formId: formIds['SF-MOBILE-JSA'],
      workOrderId: filed.id,
      workOrderCode: 'WO-46005953',
      status: SafetySubmissionStatus.SUBMITTED,
      submittedById: employee.id,
      submittedByName: 'Sabih SK',
      values: { site: 'Delaware', h2s: true, crew_size: 2 },
      submittedAt: utcDay(-2),
    },
    create: {
      code: 'SFS-M-4602',
      formId: formIds['SF-MOBILE-JSA'],
      workOrderId: filed.id,
      workOrderCode: 'WO-46005953',
      customerName: customer.name,
      locationLabel: 'Delaware',
      status: SafetySubmissionStatus.SUBMITTED,
      submittedById: employee.id,
      submittedByName: 'Sabih SK',
      values: { site: 'Delaware', h2s: true, crew_size: 2 },
      submittedAt: utcDay(-2),
    },
  });
  await prisma.safetyFormSubmission.upsert({
    where: { code: 'SFS-M-4602-DRAFT' },
    update: { formId: formIds['SF-MOBILE-PERMIT'], status: SafetySubmissionStatus.DRAFT, submittedById: employee.id, submittedByName: 'Sabih SK', values: { site: 'Wolfcamp 12-4H', work_type: 'Hot work' } },
    create: { code: 'SFS-M-4602-DRAFT', formId: formIds['SF-MOBILE-PERMIT'], status: SafetySubmissionStatus.DRAFT, submittedById: employee.id, submittedByName: 'Sabih SK', values: { site: 'Wolfcamp 12-4H', work_type: 'Hot work' } },
  });
  await prisma.safetyFormSubmission.upsert({
    where: { code: 'SFS-M-4602-JSA-DONE' },
    update: { formId: formIds['SF-MOBILE-JSA'], workOrderId: orders['WO-46005952'].id, workOrderCode: 'WO-46005952', status: SafetySubmissionStatus.SUBMITTED, submittedById: employee.id },
    create: { code: 'SFS-M-4602-JSA-DONE', formId: formIds['SF-MOBILE-JSA'], workOrderId: orders['WO-46005952'].id, workOrderCode: 'WO-46005952', customerName: customer.name, status: SafetySubmissionStatus.SUBMITTED, submittedById: employee.id, submittedByName: 'Sabih SK', values: { site: 'Avalon 9H' }, submittedAt: utcDay(-1) },
  });

  await prisma.formCorrectionRequest.upsert({
    where: { code: 'FCR-M-4602' },
    update: { workOrderId: filed.id, status: FormCorrectionStatus.OPEN, issueFlagged: 'Technician signature was not captured.', correctionInstruction: 'Re-sign the JSA and resubmit.' },
    create: {
      code: 'FCR-M-4602',
      formLabel: 'JSA',
      formTitle: 'Job Safety Analysis',
      workOrderId: filed.id,
      customerName: customer.name,
      locationLabel: 'Delaware',
      reasonShort: 'Signature missing',
      requestedBy: 'J. Martinez',
      status: FormCorrectionStatus.OPEN,
      issueFlagged: 'Technician signature was not captured.',
      correctionInstruction: 'Re-sign the JSA and resubmit.',
      rule: 'JSA required before closeout',
      submittedBy: 'Sabih SK',
    },
  });
  await prisma.additionalFormRequest.upsert({
    where: { code: 'AFR-M-4602' },
    update: { workOrderId: filed.id, technicianName: 'Sabih SK', status: AdditionalFormStatus.NEEDS_INFO },
    create: {
      code: 'AFR-M-4602',
      workOrderId: filed.id,
      customerName: customer.name,
      locationLabel: 'Delaware',
      technicianName: 'Sabih SK',
      formRequested: 'Hot Work Permit',
      reasonShort: 'Hot work started',
      reason: 'Hot work was required after the JSA.',
      urgency: AdditionalFormUrgency.HIGH,
      status: AdditionalFormStatus.NEEDS_INFO,
      history: [{ when: utcDay(0).toISOString(), text: 'Reviewer asked for a photo of the permit board.' }],
      rule: 'Hot work requires a permit',
    },
  });

  const returnedTicket = await prisma.salesTicket.upsert({
    where: { code: 'ST-M-4602' },
    update: { workOrderId: filed.id, customerId: customer.id, employeeId: employee.id, status: SalesTicketStatus.RETURNED, returnNote: 'Hours do not match the clock record. Please correct.', returnedAt: utcDay(0) },
    create: {
      code: 'ST-M-4602',
      workOrderId: filed.id,
      customerId: customer.id,
      employeeId: employee.id,
      serviceItem: 'H2S site prep',
      status: SalesTicketStatus.RETURNED,
      submittedRate: 185,
      submittedHours: 8,
      submittedValue: 1480,
      returnNote: 'Hours do not match the clock record. Please correct.',
      returnedAt: utcDay(0),
    },
  });
  await prisma.salesTicket.upsert({
    where: { code: 'ST-M-4602-OK' },
    update: { workOrderId: orders['WO-46005952'].id, customerId: customer.id, employeeId: employee.id, status: SalesTicketStatus.SUBMITTED },
    create: {
      code: 'ST-M-4602-OK',
      workOrderId: orders['WO-46005952'].id,
      customerId: customer.id,
      employeeId: employee.id,
      serviceItem: 'Field service',
      status: SalesTicketStatus.SUBMITTED,
      submittedRate: 185,
      submittedHours: 8,
      submittedValue: 1480,
    },
  });

  await prisma.closeoutReview.upsert({
    where: { workOrderId: orders['WO-46005952'].id },
    update: { status: CloseoutStatus.ACCEPTED, submittedById: employee.id, customerId: customer.id, decisionNote: 'Closeout accepted.' },
    create: { workOrderId: orders['WO-46005952'].id, customerId: customer.id, submittedById: employee.id, status: CloseoutStatus.ACCEPTED, serviceDate: utcDay(-1), decisionNote: 'Closeout accepted.' },
  });
  await prisma.closeoutReview.upsert({
    where: { workOrderId: filed.id },
    update: { status: CloseoutStatus.RETURNED, submittedById: employee.id, customerId: customer.id, salesTicketId: returnedTicket.id, decisionNote: 'Closeout returned. Correct the sales ticket and JSA.' },
    create: { workOrderId: filed.id, customerId: customer.id, submittedById: employee.id, status: CloseoutStatus.RETURNED, serviceDate: utcDay(-2), salesTicketId: returnedTicket.id, decisionNote: 'Closeout returned. Correct the sales ticket and JSA.' },
  });

  const day = utcDay(0);
  await prisma.fleetCalibration.upsert({
    where: { code: 'CAL-M-4602' },
    update: { parentTruck: 'TRK-42', result: FleetCalibrationResult.PASS, status: FleetCalibrationStatus.CURRENT, lastCalAt: day },
    create: { code: 'CAL-M-4602', assetCode: 'GAS-4602', assetLabel: '4-Gas Monitor', model: 'GX-3R', parentTruck: 'TRK-42', lastCalAt: day, nextDueAt: utcDay(180), result: FleetCalibrationResult.PASS, status: FleetCalibrationStatus.CURRENT },
  });
  await prisma.fleetInspection.upsert({
    where: { code: 'INS-M-4602' },
    update: { parentTruck: 'TRK-42', result: FleetInspectionResult.PASS, status: FleetInspectionStatus.COMPLETE },
    create: { code: 'INS-M-4602', assetCode: 'GAS-4602', assetLabel: '4-Gas Monitor', parentTruck: 'TRK-42', inspectorName: 'Sabih SK', inspectedAt: day, result: FleetInspectionResult.PASS, status: FleetInspectionStatus.COMPLETE, type: 'DAILY', source: 'MOBILE_APP' },
  });
  await prisma.fleetRepairRequest.upsert({
    where: { code: 'REP-M-4602' },
    update: { parentTruck: 'TRK-42', status: FleetRepairStatus.OPEN },
    create: { code: 'REP-M-4602', assetCode: 'GAS-4602', assetLabel: '4-Gas Monitor', issue: 'Sensor drift', priority: FleetRepairPriority.MEDIUM, status: FleetRepairStatus.OPEN, parentTruck: 'TRK-42', assignedName: 'Sabih SK' },
  });

  const todayShift = utcDay(0);
  const shiftToday = await prisma.onCallAssignment.findUnique({ where: { date: todayShift } });
  if (!shiftToday) {
    await prisma.onCallAssignment.create({
      data: { date: todayShift, employeeId: employee.id, backupId: supervisor.id, zone: OnCallZone.NORTH, status: OnCallStatus.CONFIRMED, notes: 'Call the supervisor before rolling a unit', published: true },
    });
  } else if (shiftToday.employeeId === employee.id || !shiftToday.employeeId) {
    await prisma.onCallAssignment.update({
      where: { id: shiftToday.id },
      data: { employeeId: employee.id, backupId: supervisor.id, zone: OnCallZone.NORTH, status: OnCallStatus.CONFIRMED, published: true },
    });
  }

  const shiftDate = utcDay(2);
  const existingShift = await prisma.onCallAssignment.findUnique({ where: { date: shiftDate } });
  if (!existingShift) {
    await prisma.onCallAssignment.create({
      data: { date: shiftDate, employeeId: employee.id, backupId: supervisor.id, zone: OnCallZone.NORTH, status: OnCallStatus.CONFIRMED, notes: 'Call the supervisor before rolling a unit', published: true },
    });
  } else if (existingShift.employeeId === employee.id || !existingShift.employeeId) {
    await prisma.onCallAssignment.update({
      where: { id: existingShift.id },
      data: { employeeId: employee.id, zone: OnCallZone.NORTH, status: OnCallStatus.CONFIRMED, published: true },
    });
  }

  const offStart = utcDay(14);
  const offEnd = utcDay(15);
  const timeOff = await prisma.timeOffRequest.findFirst({ where: { employeeId: employee.id, reason: 'Family event' } });
  const timeOffData = {
    type: TimeOffType.PTO,
    status: TimeOffStatus.PENDING,
    startDate: offStart,
    endDate: offEnd,
    startLabel: offStart.toISOString().slice(0, 10),
    endLabel: offEnd.toISOString().slice(0, 10),
    dayCount: 2,
    hoursRequested: 16,
    balanceAfter: 32,
    requestedAt: utcDay(0),
    requestedLabel: utcDay(0).toISOString().slice(0, 10),
    reason: 'Family event',
  };
  if (timeOff) await prisma.timeOffRequest.update({ where: { id: timeOff.id }, data: timeOffData });
  else await prisma.timeOffRequest.create({ data: { employeeId: employee.id, ...timeOffData } });

  const certs = [
    { label: 'H2S Awareness', issuingBody: 'SafeLand', expiryAt: new Date(Date.UTC(utcDay(0).getUTCFullYear() + 1, 5, 1)), verification: TrainingVerification.VERIFIED },
    { label: 'First Aid / CPR', issuingBody: 'National Safety Council', expiryAt: utcDay(20), verification: TrainingVerification.VERIFIED },
  ];
  for (const cert of certs) {
    const row = await prisma.trainingCertificate.findFirst({ where: { employeeId: employee.id, label: cert.label } });
    if (row) await prisma.trainingCertificate.update({ where: { id: row.id }, data: cert });
    else await prisma.trainingCertificate.create({ data: { employeeId: employee.id, ...cert } });
  }

  const ticketRef = {
    type: 'SALES_TICKET',
    id: returnedTicket.id,
    workOrderId: filed.id,
    assignmentId: assignmentByCode['WO-46005953'],
  };
  if (postedId) {
    await prisma.mobileNotification.upsert({
      where: { userId_dedupeKey: { userId: user.id, dedupeKey: 'job-posted-seed' } },
      update: { type: 'NEW_JOB_ASSIGNED', title: 'New job assigned', body: 'WO-46005951 needs your response.', actionLabel: 'Respond', reference: { type: 'JOB', id: postedId }, requiresAction: true, resolved: false, readAt: null },
      create: { userId: user.id, dedupeKey: 'job-posted-seed', type: 'NEW_JOB_ASSIGNED', title: 'New job assigned', body: 'WO-46005951 needs your response.', actionLabel: 'Respond', reference: { type: 'JOB', id: postedId }, requiresAction: true, resolved: false },
    });
  }
  await prisma.mobileNotification.upsert({
    where: { userId_dedupeKey: { userId: user.id, dedupeKey: 'closeout-seed' } },
    update: { type: 'CLOSEOUT_NEEDS_REVIEW', title: 'Closeout needs review', body: 'Closeout returned. Correct the sales ticket and JSA.', actionLabel: 'Review', reference: { type: 'CLOSEOUT', id: filed.id, workOrderId: filed.id, assignmentId: assignmentByCode['WO-46005953'] }, requiresAction: true, resolved: false, readAt: null },
    create: { userId: user.id, dedupeKey: 'closeout-seed', type: 'CLOSEOUT_NEEDS_REVIEW', title: 'Closeout needs review', body: 'Closeout returned. Correct the sales ticket and JSA.', actionLabel: 'Review', reference: { type: 'CLOSEOUT', id: filed.id, workOrderId: filed.id, assignmentId: assignmentByCode['WO-46005953'] }, requiresAction: true, resolved: false },
  });
  await prisma.mobileNotification.upsert({
    where: { userId_dedupeKey: { userId: user.id, dedupeKey: 'ticket-seed' } },
    update: { type: 'SALES_TICKET_NEEDS_CORRECTION', title: 'Sales ticket needs correction', body: 'Hours do not match the clock record. Please correct.', actionLabel: 'Correct', reference: ticketRef, requiresAction: true, resolved: false, readAt: null },
    create: { userId: user.id, dedupeKey: 'ticket-seed', type: 'SALES_TICKET_NEEDS_CORRECTION', title: 'Sales ticket needs correction', body: 'Hours do not match the clock record. Please correct.', actionLabel: 'Correct', reference: ticketRef, requiresAction: true, resolved: false },
  });
  const broken = await prisma.mobileNotification.findMany({ where: { userId: user.id, type: 'SALES_TICKET_NEEDS_CORRECTION' } });
  for (const row of broken) {
    const ref = (row.reference ?? {}) as Record<string, unknown>;
    if (!ref.workOrderId || !ref.assignmentId) {
      await prisma.mobileNotification.update({ where: { id: row.id }, data: { reference: ticketRef } });
    }
  }
}

/** Lists that stay empty after the job and timesheet seed. Safe to run on every boot. */
async function fillRemainingGets(prisma: PrismaClient) {
  const user = await prisma.user.findUnique({ where: { email: 'sabih.sk1@gmail.com' } });
  const employee = await prisma.employee.findUnique({ where: { code: 'EMP-4602' } });
  if (!user || !employee) return;

  await prisma.employee.update({
    where: { id: employee.id },
    data: {
      ptoBalance: 40,
      ptoAnnual: 80,
      ptoUsed: 24,
      ptoScheduled: 16,
      sickBalance: 16,
      sickAnnual: 40,
      sickUsed: 8,
      holidayBalance: 8,
      holidayObserved: 8,
      holidayTaken: 0,
    },
  });

  const homeChanges = await prisma.homeLocationChangeRequest.count({ where: { userId: user.id } });
  if (homeChanges === 0) {
    await prisma.homeLocationChangeRequest.create({
      data: {
        userId: user.id,
        employeeId: employee.id,
        address: '2200 W Wall St, Midland, TX 79701',
        lat: 31.9973,
        lng: -102.0779,
        reason: 'Moved closer to the yard',
        status: 'PENDING_REVIEW',
      },
    });
  }

  const access = await prisma.locationAccessRequest.count({ where: { userId: user.id } });
  if (access === 0) {
    await prisma.locationAccessRequest.create({
      data: { userId: user.id, employeeId: employee.id, note: 'Need the gate code for Spraberry Pad 7', status: 'SENT' },
    });
  }

  const approvedOff = await prisma.timeOffRequest.findFirst({ where: { employeeId: employee.id, status: 'APPROVED', archivedAt: null } });
  if (!approvedOff) {
    const start = utcDay(-10);
    const end = utcDay(-9);
    await prisma.timeOffRequest.create({
      data: {
        employeeId: employee.id,
        type: 'SICK',
        status: 'APPROVED',
        startDate: start,
        endDate: end,
        startLabel: start.toISOString().slice(0, 10),
        endLabel: end.toISOString().slice(0, 10),
        dayCount: 2,
        hoursRequested: 16,
        balanceAfter: 16,
        requestedAt: utcDay(-12),
        requestedLabel: utcDay(-12).toISOString().slice(0, 10),
        reason: 'Clinic visit',
        adminNote: 'Approved by J. Martinez',
      },
    });
  }

  const clarification = await prisma.timeEditRequest.findFirst({ where: { employeeId: employee.id, status: 'NEEDS_CLARIFICATION' } });
  if (!clarification) {
    const entry = await prisma.timeEntry.findFirst({ where: { employeeId: employee.id, jobSiteLabel: 'MOBILE-SEED-4602' }, orderBy: { workDate: 'asc' } });
    if (entry) {
      await prisma.timeEditRequest.create({
        data: {
          employeeId: employee.id,
          timeEntryId: entry.id,
          workDate: entry.workDate,
          dateLabel: entry.workDate.toISOString().slice(0, 10),
          cycleLabel: 'MOBILE-OPEN',
          workOrderCode: entry.workOrderCode,
          customerName: entry.customerName,
          type: 'CLOCK_OUT_CHANGE',
          status: 'NEEDS_CLARIFICATION',
          deltaHours: 1,
          deltaLabel: '+1h',
          originalClockIn: '07:00',
          originalClockOut: '15:30',
          originalHours: 8.5,
          requestedClockIn: '07:00',
          requestedClockOut: '16:30',
          requestedHours: 9.5,
          technicianReason: 'Stayed for the pressure test',
          adminNote: 'Which pad was the pressure test on?',
        },
      });
    }
  }

  const flag = await prisma.hrGpsFlag.findFirst({ where: { employeeId: employee.id, decision: 'PENDING' }, orderBy: { eventAt: 'desc' } });
  if (flag) {
    await prisma.mobileNotification.upsert({
      where: { userId_dedupeKey: { userId: user.id, dedupeKey: `gps:${flag.id}` } },
      update: { resolved: false, requiresAction: true },
      create: {
        userId: user.id,
        dedupeKey: `gps:${flag.id}`,
        type: 'GPS_FLAG_NEEDS_EXPLANATION',
        title: 'GPS flag needs an explanation',
        body: 'Clock-in was outside the job geofence.',
        actionLabel: 'Explain',
        reference: { type: 'GPS_FLAG', id: flag.id },
        requiresAction: true,
        resolved: false,
      },
    });
  }

  const categories = await prisma.timeCategory.count();
  if (categories === 0) {
    await prisma.timeCategory.createMany({
      data: [
        { code: 'REGULAR', name: 'Regular', paid: true, billable: true, countsToOt: true, payrollCode: 'REG', sortOrder: 1 },
        { code: 'OVERTIME', name: 'Overtime', paid: true, billable: true, countsToOt: false, payrollCode: 'OT', sortOrder: 2 },
        { code: 'NON_BILLABLE', name: 'Non-billable', paid: true, billable: false, countsToOt: false, payrollCode: 'NB', sortOrder: 3 },
        { code: 'SICK', name: 'Sick', paid: true, billable: false, countsToOt: false, payrollCode: 'SICK', sortOrder: 4 },
        { code: 'PTO', name: 'PTO', paid: true, billable: false, countsToOt: false, payrollCode: 'PTO', sortOrder: 5 },
      ],
    });
  }
  await prisma.onCallRules.upsert({
    where: { id: 'default' },
    update: {},
    create: { id: 'default', maxConsecutiveDays: 5, minRestDays: 2, leadHours: 24, balanceEvenly: true, requireBackup: true, notifyBeforeShift: true },
  });
  await prisma.payrollRules.upsert({
    where: { id: 'default' },
    update: {},
    create: {
      id: 'default',
      payCycleLength: '14 DAYS',
      currentCycleStart: utcDay(-6).toISOString().slice(0, 10),
      overtimeThreshold: '40 HOURS',
      longShiftFlag: '12 HOURS',
      seventhDayRule: true,
      roundClockEntries: '15 MIN',
      gracePeriod: '5 MIN',
      minimumShift: '2 HOURS',
      exportTo: 'ADP',
      lastExportLabel: 'NOT EXPORTED',
      lastExportDate: '—',
      nextCloseLabel: 'CURRENT CYCLE',
      nextCloseDate: utcDay(7).toISOString().slice(0, 10),
    },
  });
  const notes = await prisma.notificationPreference.count();
  if (notes === 0) {
    await prisma.notificationPreference.createMany({
      data: [
        { code: 'NP-04', event: 'MOBILE SYNC FAILED', detail: 'A field sync did not land', inApp: true, email: false, sms: false, sortOrder: 1 },
        { code: 'NP-01', event: 'NEW JOB ASSIGNED', detail: 'A posted job is waiting', inApp: true, email: false, sms: false, sortOrder: 2 },
      ],
    });
  }
}

const SAMPLE_JOBS = [
  { code: 'WO-46005950', offset: 0, status: DispatchAssignmentStatus.ACCEPTED },
  { code: 'WO-46005951', offset: 1, status: DispatchAssignmentStatus.POSTED },
  { code: 'WO-46005952', offset: -1, status: DispatchAssignmentStatus.ACCEPTED },
  { code: 'WO-46005953', offset: -2, status: DispatchAssignmentStatus.ACCEPTED },
];

async function nextEmpCode(prisma: PrismaClient) {
  const rows = await prisma.employee.findMany({ where: { code: { startsWith: 'EMP-' } }, select: { code: true } });
  let max = 2000;
  for (const row of rows) {
    const n = Number(row.code.slice(4));
    if (Number.isFinite(n) && n > max) max = n;
  }
  return `EMP-${max + 1}`;
}

function personLabel(employee: { firstName: string; lastName: string; displayName: string | null }) {
  return employee.displayName?.trim() || `${employee.firstName} ${employee.lastName}`.trim();
}

function prismaCode(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError ? error.code : '';
}

async function createEmployeeForUser(prisma: PrismaClient, user: { id: string; email: string | null; phone: string | null; firstName: string | null; lastName: string | null }) {
  const firstName = user.firstName?.trim() || 'Field';
  const lastName = user.lastName?.trim() || 'User';
  return prisma.employee.create({
    data: {
      code: await nextEmpCode(prisma),
      firstName,
      lastName,
      displayName: `${firstName} ${lastName}`,
      roleTitle: 'Field Technician',
      email: user.email,
      phone: user.phone,
      userId: user.id,
      mobileAppAccess: true,
      status: EmployeeStatus.ACTIVE,
    },
  });
}

/** The handoff cleanup can remove a demo employee while this seed is linking it. */
async function employeeStillThere(prisma: PrismaClient, user: { id: string; email: string | null; phone: string | null; firstName: string | null; lastName: string | null }, employeeId: string | null) {
  const row = employeeId ? await prisma.employee.findUnique({ where: { id: employeeId } }) : null;
  if (row) return row;
  const linked = await prisma.employee.findUnique({ where: { userId: user.id } });
  if (linked) return linked;
  try {
    return await createEmployeeForUser(prisma, user);
  } catch (error) {
    if (prismaCode(error) !== 'P2002') throw error;
    const again = await prisma.employee.findUnique({ where: { userId: user.id } });
    if (again) return again;
    throw error;
  }
}

/** Copy the mobile GET sample onto one account. Existing rows are left in place. */
async function seedOneUser(prisma: PrismaClient, userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.status === AccountStatus.DISABLED) return true;

  let employee = await prisma.employee.findUnique({ where: { userId: user.id } });
  if (!employee && user.email) {
    const byEmail = await prisma.employee.findFirst({
      where: { email: { equals: user.email, mode: 'insensitive' }, archivedAt: null },
    });
    if (byEmail && (!byEmail.userId || byEmail.userId === user.id)) employee = byEmail;
  }
  if (!employee) employee = await createEmployeeForUser(prisma, user);

  const supervisor = await prisma.employee.findUnique({ where: { code: 'EMP-1001' }, select: { id: true } });
  const currentBoss = employee.supervisorId
    ? await prisma.employee.findUnique({ where: { id: employee.supervisorId }, select: { id: true } })
    : null;
  const truck = employee.assignedTruck?.trim();
  const gear = truck
    ? await prisma.fleetCalibration.count({ where: { parentTruck: { equals: truck, mode: 'insensitive' }, archivedAt: null } })
    : 0;
  const ppe = Array.isArray(employee.ppeIssued) ? employee.ppeIssued : [];
  const held = Array.isArray(employee.assignedEquipment) ? employee.assignedEquipment : [];
  const patch = {
    userId: user.id,
    mobileAppAccess: true,
    archivedAt: null,
    email: employee.email ?? user.email,
    crew: employee.crew ?? 'Permian North Crew',
    supervisorId: currentBoss?.id ?? supervisor?.id ?? null,
    assignedTruck: gear > 0 ? truck : 'TRK-42',
    ppeIssued: ppe.length ? undefined : ['HARD HAT', 'FR COVERALLS', 'STEEL TOES'],
    assignedEquipment: held.length ? undefined : ['4-GAS MONITOR', 'H2S MONITOR'],
    ptoBalance: 40,
    ptoAnnual: 80,
    ptoUsed: 24,
    ptoScheduled: 16,
    sickBalance: 16,
    sickAnnual: 40,
    sickUsed: 8,
    holidayBalance: 8,
    holidayObserved: 8,
    holidayTaken: 0,
    emergencyContactName: employee.emergencyContactName ?? 'Site desk',
    emergencyContactPhone: employee.emergencyContactPhone ?? '(432) 555-0190',
  };
  const target = await employeeStillThere(prisma, user, employee.id);
  try {
    employee = await prisma.employee.update({ where: { id: target.id }, data: patch });
  } catch (error) {
    if (prismaCode(error) !== 'P2025') throw error;
    const replaced = await employeeStillThere(prisma, user, null);
    employee = await prisma.employee.update({ where: { id: replaced.id }, data: patch });
  }

  await prisma.mobileProfile.upsert({
    where: { userId: user.id },
    update: {},
    create: {
      userId: user.id,
      homeAddress: '410 W Texas Ave, Midland, TX 79701',
      homeLat: 31.8973,
      homeLng: -102.0779,
      homeLocationSetAt: utcDay(0),
      notificationsEnabled: true,
    },
  });

  const orders = await prisma.workOrder.findMany({
    where: { code: { in: SAMPLE_JOBS.map((job) => job.code) } },
    select: { id: true, code: true },
  });
  if (orders.length < SAMPLE_JOBS.length) return false;
  const orderByCode = new Map(orders.map((order) => [order.code, order]));
  let postedId: string | null = null;
  for (const job of SAMPLE_JOBS) {
    const order = orderByCode.get(job.code);
    if (!order) continue;
    const existing = await prisma.dispatchAssignment.findFirst({
      where: { employeeId: employee.id, workOrderId: order.id },
      select: { id: true, status: true },
    });
    if (existing) {
      if (existing.status === DispatchAssignmentStatus.POSTED) postedId = existing.id;
      continue;
    }
    const row = await prisma.dispatchAssignment.create({
      data: {
        workOrderId: order.id,
        employeeId: employee.id,
        scheduledDate: utcDay(job.offset),
        startTime: '07:00',
        endTime: '15:30',
        jobType: DispatchJobType.VISIT,
        status: job.status,
        postedAt: utcDay(0),
        notes: 'H2S monitor required. Gate code 4412.',
        acceptedAt: job.status === DispatchAssignmentStatus.ACCEPTED ? utcDay(0) : null,
      },
    });
    if (job.status === DispatchAssignmentStatus.POSTED) postedId = row.id;
  }

  const entryCount = await prisma.timeEntry.count({ where: { employeeId: employee.id, jobSiteLabel: 'MOBILE-SEED-4602' } });
  if (entryCount === 0) {
    const mondayIndex = (utcDay(0).getUTCDay() + 6) % 7;
    for (let back = 0; back <= Math.min(mondayIndex, 2); back += 1) {
      await prisma.timeEntry.create({
        data: {
          employeeId: employee.id,
          workDate: utcDay(-back),
          cycleLabel: 'MOBILE-OPEN',
          workOrderCode: 'WO-46005950',
          customerName: 'Permian Basin Energy',
          category: back === 1 ? TimeEntryCategory.OVERTIME : TimeEntryCategory.REGULAR,
          clockIn: '07:00',
          clockOut: '15:30',
          source: TimeEntrySource.MOBILE,
          hours: 8.5,
          workHours: 7.5,
          travelHours: 1,
          billable: true,
          gpsFlagged: back === 1,
          gpsLabel: back === 1 ? '2MIN' : 'CLEAR',
          status: back === 2 ? TimeEntryStatus.LOCKED : TimeEntryStatus.APPROVED,
          locked: back === 2,
          jobSiteLabel: 'MOBILE-SEED-4602',
        },
      });
    }
  }
  const pendingEdit = await prisma.timeEditRequest.findFirst({ where: { employeeId: employee.id, status: 'PENDING' }, select: { id: true } });
  const entryForEdit = await prisma.timeEntry.findFirst({
    where: { employeeId: employee.id, jobSiteLabel: 'MOBILE-SEED-4602' },
    select: { id: true, workDate: true, workOrderCode: true, customerName: true },
  });
  if (!pendingEdit && entryForEdit) {
    await prisma.timeEditRequest.create({
      data: {
        employeeId: employee.id,
        timeEntryId: entryForEdit.id,
        workDate: entryForEdit.workDate,
        dateLabel: utcDay(0).toISOString().slice(0, 10),
        cycleLabel: 'MOBILE-OPEN',
        workOrderCode: entryForEdit.workOrderCode,
        customerName: entryForEdit.customerName,
        type: TimeEditRequestType.CLOCK_OUT_CHANGE,
        status: TimeEditRequestStatus.PENDING,
        deltaHours: 0.5,
        deltaLabel: '+0.5h',
        originalClockIn: '07:00',
        originalClockOut: '15:30',
        originalHours: 8.5,
        requestedClockIn: '07:00',
        requestedClockOut: '16:00',
        requestedHours: 9,
        technicianReason: 'Forgot to clock out at the pad gate',
      },
    });
  }

  const name = personLabel(employee);
  const safe = employee.code.replace(/[^A-Za-z0-9]/g, '');
  const form = await prisma.safetyForm.findUnique({ where: { code: 'SF-MOBILE-JSA' }, select: { id: true } });
  const filed = orderByCode.get('WO-46005953');
  if (form && filed) {
    const submission = await prisma.safetyFormSubmission.findFirst({ where: { submittedById: employee.id, status: 'SUBMITTED' }, select: { id: true } });
    if (!submission) {
      await prisma.safetyFormSubmission.create({
        data: {
          code: `SFS-${safe}`,
          formId: form.id,
          workOrderId: filed.id,
          workOrderCode: filed.code,
          customerName: 'Permian Basin Energy',
          locationLabel: 'Delaware',
          status: SafetySubmissionStatus.SUBMITTED,
          submittedById: employee.id,
          submittedByName: name,
          values: { site: 'Delaware', h2s: true, crew_size: 2 },
          submittedAt: utcDay(-2),
        },
      });
    }
  }
  const correction = await prisma.formCorrectionRequest.findFirst({ where: { submittedBy: { equals: name, mode: 'insensitive' }, status: 'OPEN' }, select: { id: true } });
  if (!correction && filed) {
    await prisma.formCorrectionRequest.create({
      data: {
        code: `FCR-${safe}`,
        formLabel: 'JSA',
        formTitle: 'Job Safety Analysis',
        workOrderId: filed.id,
        customerName: 'Permian Basin Energy',
        locationLabel: 'Delaware',
        reasonShort: 'Signature missing',
        requestedBy: 'J. Martinez',
        status: FormCorrectionStatus.OPEN,
        issueFlagged: 'Technician signature was not captured.',
        correctionInstruction: 'Re-sign the JSA and resubmit.',
        rule: 'JSA required before closeout',
        submittedBy: name,
      },
    });
  }
  const extraForm = await prisma.additionalFormRequest.findFirst({ where: { technicianName: { equals: name, mode: 'insensitive' } }, select: { id: true } });
  if (!extraForm && filed) {
    await prisma.additionalFormRequest.create({
      data: {
        code: `AFR-${safe}`,
        workOrderId: filed.id,
        customerName: 'Permian Basin Energy',
        locationLabel: 'Delaware',
        technicianName: name,
        formRequested: 'Hot Work Permit',
        reasonShort: 'Hot work started',
        reason: 'Hot work was required after the JSA.',
        urgency: AdditionalFormUrgency.HIGH,
        status: AdditionalFormStatus.NEEDS_INFO,
        history: [{ when: utcDay(0).toISOString(), text: 'Reviewer asked for a photo of the permit board.' }],
        rule: 'Hot work requires a permit',
      },
    });
  }

  if ((await prisma.trainingCertificate.count({ where: { employeeId: employee.id } })) === 0) {
    await prisma.trainingCertificate.createMany({
      data: [
        { employeeId: employee.id, label: 'H2S Awareness', issuingBody: 'SafeLand', expiryAt: utcDay(365), verification: TrainingVerification.VERIFIED },
        { employeeId: employee.id, label: 'First Aid / CPR', issuingBody: 'National Safety Council', expiryAt: utcDay(20), verification: TrainingVerification.VERIFIED },
      ],
    });
  }
  if ((await prisma.timeOffRequest.count({ where: { employeeId: employee.id, archivedAt: null } })) === 0) {
    const start = utcDay(14);
    const end = utcDay(15);
    await prisma.timeOffRequest.create({
      data: {
        employeeId: employee.id,
        type: TimeOffType.PTO,
        status: TimeOffStatus.PENDING,
        startDate: start,
        endDate: end,
        startLabel: start.toISOString().slice(0, 10),
        endLabel: end.toISOString().slice(0, 10),
        dayCount: 2,
        hoursRequested: 16,
        balanceAfter: 32,
        requestedAt: utcDay(0),
        requestedLabel: utcDay(0).toISOString().slice(0, 10),
        reason: 'Family event',
      },
    });
  }
  if ((await prisma.hrGpsFlag.count({ where: { employeeId: employee.id, decision: 'PENDING' } })) === 0) {
    const flag = await prisma.hrGpsFlag.create({
      data: {
        employeeId: employee.id,
        type: HrGpsFlagType.OUTSIDE_GEOFENCE,
        eventAt: new Date(),
        distanceMi: 1.4,
        geofenceFt: 500,
        workOrder: 'WO-46005950',
        customer: 'Permian Basin Energy',
        eventType: 'CLOCK-IN',
        decision: HrGpsFlagDecision.PENDING,
        jobLat: 31.9973,
        jobLng: -102.0779,
        clockLat: 32.0173,
        clockLng: -102.0579,
      },
    });
    await prisma.mobileNotification.upsert({
      where: { userId_dedupeKey: { userId: user.id, dedupeKey: `gps:${flag.id}` } },
      update: {},
      create: {
        userId: user.id,
        dedupeKey: `gps:${flag.id}`,
        type: 'GPS_FLAG_NEEDS_EXPLANATION',
        title: 'GPS flag needs an explanation',
        body: 'Clock-in was outside the job geofence.',
        actionLabel: 'Explain',
        reference: { type: 'GPS_FLAG', id: flag.id },
        requiresAction: true,
        resolved: false,
      },
    });
  }
  if (postedId) {
    await prisma.mobileNotification.upsert({
      where: { userId_dedupeKey: { userId: user.id, dedupeKey: 'job-posted-seed' } },
      update: {},
      create: {
        userId: user.id,
        dedupeKey: 'job-posted-seed',
        type: 'NEW_JOB_ASSIGNED',
        title: 'New job assigned',
        body: 'WO-46005951 needs your response.',
        actionLabel: 'Respond',
        reference: { type: 'JOB', id: postedId },
        requiresAction: true,
        resolved: false,
      },
    });
  }
  if ((await prisma.homeLocationChangeRequest.count({ where: { userId: user.id } })) === 0) {
    await prisma.homeLocationChangeRequest.create({
      data: {
        userId: user.id,
        employeeId: employee.id,
        address: '2200 W Wall St, Midland, TX 79701',
        lat: 31.9973,
        lng: -102.0779,
        reason: 'Moved closer to the yard',
        status: 'PENDING_REVIEW',
      },
    });
  }
  if ((await prisma.locationAccessRequest.count({ where: { userId: user.id } })) === 0) {
    await prisma.locationAccessRequest.create({
      data: { userId: user.id, employeeId: employee.id, note: 'Need the gate code for Spraberry Pad 7', status: 'SENT' },
    });
  }
  const upcoming = await prisma.onCallAssignment.findFirst({
    where: { OR: [{ employeeId: employee.id }, { backupId: employee.id }], date: { gte: utcDay(0), lte: utcDay(30) } },
    select: { id: true },
  });
  if (!upcoming) {
    for (let day = 0; day <= 30; day += 1) {
      const date = utcDay(day);
      const taken = await prisma.onCallAssignment.findUnique({ where: { date }, select: { id: true } });
      if (taken) continue;
      await prisma.onCallAssignment.create({
        data: {
          date,
          employeeId: employee.id,
          backupId: supervisor?.id,
          zone: OnCallZone.NORTH,
          status: OnCallStatus.CONFIRMED,
          notes: 'Call the supervisor before rolling a unit',
          published: true,
        },
      });
      break;
    }
  }
  return true;
}
