import {
  AccountStatus,
  AdditionalFormStatus,
  AdditionalFormUrgency,
  DispatchAssignmentStatus,
  DispatchJobType,
  EmployeeStatus,
  FormCorrectionStatus,
  OnCallStatus,
  OnCallZone,
  HrGpsFlagType,
  PrismaClient,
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
import { yardTodayYmd } from '../src/common/utils/yard-time.util';

/**
 * Extra records for mobile development, on top of seedMobileFixture:
 * real form definitions, a required form rule, a completed job, a locked time entry,
 * and the pending requests the Figma Profile screens show.
 * Safe to run again; every record is keyed.
 */

type Field = { id: string; type: string; label: string; placeholder?: string; required?: boolean; options?: string[] };
const section = (id: string, title: string, fields: Field[], required = true) => ({ id, title, required, fields });

export const JSA_DEFINITION = [
  section('job', 'Job details', [
    { id: 'site', type: 'TEXT', label: 'Site', placeholder: 'Well or pad name', required: true },
    { id: 'job_date', type: 'DATE', label: 'Date', required: true },
    { id: 'start_time', type: 'TIME', label: 'Start time', required: true },
    { id: 'location', type: 'GPS', label: 'Location', required: true },
    { id: 'h2s', type: 'CHECKBOX', label: 'H2S present' },
    { id: 'crew_size', type: 'NUMBER', label: 'Crew on site', required: true },
  ]),
  section('hazards', 'Hazards', [
    { id: 'task_note', type: 'STATIC_TEXT', label: 'Review each hazard with the crew before work starts.' },
    { id: 'hazard_types', type: 'MULTIPLE_CHOICES', label: 'Hazards identified', required: true, options: ['H2S', 'Pinch points', 'Overhead loads', 'Slips and trips', 'Weather', 'Pressure'] },
    { id: 'risk_level', type: 'SINGLE_CHOICE', label: 'Overall risk', required: true, options: ['Low', 'Medium', 'High'] },
    { id: 'ppe_level', type: 'DROPDOWN', label: 'PPE level', required: true, options: ['Standard', 'FR plus H2S monitor', 'SCBA'] },
    { id: 'confidence', type: 'RATING', label: 'Crew readiness (1 to 5)' },
    { id: 'controls', type: 'TEXT', label: 'Controls and notes', placeholder: 'Describe the controls in place' },
  ]),
  section('signoff', 'Sign off', [
    { id: 'site_photo', type: 'PHOTO', label: 'Site photo' },
    { id: 'technician_signature', type: 'SIGNATURE', label: 'Technician signature', required: true },
  ]),
];

export const PERMIT_DEFINITION = [
  section('permit', 'Permit', [
    { id: 'site', type: 'TEXT', label: 'Site', required: true },
    { id: 'work_type', type: 'DROPDOWN', label: 'Work type', required: true, options: ['Hot work', 'Confined space', 'Line break', 'Excavation'] },
    { id: 'h2s', type: 'CHECKBOX', label: 'H2S present' },
    { id: 'valid_until', type: 'TIME', label: 'Valid until', required: true },
    { id: 'issuer_signature', type: 'SIGNATURE', label: 'Issuer signature', required: true },
  ]),
];

export const BBS_DEFINITION = [
  section('observation', 'Observation', [
    { id: 'site', type: 'TEXT', label: 'Site', required: true },
    { id: 'observed_behaviour', type: 'SINGLE_CHOICE', label: 'Behaviour observed', required: true, options: ['Safe', 'At risk'] },
    { id: 'notes', type: 'TEXT', label: 'Notes' },
  ]),
];

/** The Texas calendar day, which is the day GET /home and the jobs tabs use. */
function utcDay(offset: number) {
  const d = new Date(`${yardTodayYmd()}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d;
}

export async function seedMobileDevFixture(prisma: PrismaClient, passwordHash: string) {
  const tech = await prisma.user.findUnique({ where: { email: 'tech@darkhorseops.com' } });
  const emp = await prisma.employee.findUnique({ where: { code: 'EMP-1042' } });
  if (!tech || !emp) {
    await seedIssuesAccount(prisma, passwordHash);
    return;
  }

  // Real definitions (the fixture's placeholder definition had two fields).
  const defs: Record<string, unknown> = {
    'SF-MOBILE-JSA': JSA_DEFINITION,
    'SF-MOBILE-PERMIT': PERMIT_DEFINITION,
    'SF-MOBILE-BBS': BBS_DEFINITION,
  };
  const forms: Record<string, { id: string; version: string }> = {};
  for (const [code, definition] of Object.entries(defs)) {
    const row = await prisma.safetyForm.findUnique({ where: { code } });
    if (!row) continue;
    const updated = await prisma.safetyForm.update({ where: { code }, data: { definition: definition as object, status: 'ACTIVE' } });
    forms[code] = { id: updated.id, version: updated.version };
  }

  // The submitted JSA and the permit draft use the new field keys.
  await prisma.safetyFormSubmission.updateMany({
    where: { code: 'SFS-M-1042' },
    data: {
      values: {
        site: 'Wolfcamp 12-4H', job_date: utcDay(0).toISOString().slice(0, 10), start_time: '06:45',
        location: { lat: 31.9973, lng: -102.0779 }, h2s: true, crew_size: 3,
        hazard_types: ['H2S', 'Pinch points'], risk_level: 'Medium', ppe_level: 'FR plus H2S monitor',
        confidence: 4, controls: 'Monitors on. Wind sock checked.',
        technician_signature: null,
      },
    },
  });
  await prisma.safetyFormSubmission.updateMany({
    where: { code: 'SFS-M-1042-DRAFT' },
    data: { values: { site: 'Wolfcamp 12-4H', work_type: 'Hot work', h2s: false } },
  });
  const filedOrder = await prisma.workOrder.findUnique({ where: { code: 'WO-46005953' } });
  if (filedOrder) {
    await prisma.safetyFormSubmission.updateMany({
      where: { code: 'SFS-M-1042' },
      data: { workOrderId: filedOrder.id, workOrderCode: filedOrder.code },
    });
  }

  // Today's job has no submitted JSA, so closeout reports formsMissing ["JSA"] and no sales ticket.
  const today = await prisma.workOrder.findUnique({ where: { code: 'WO-46005950' } });
  if (today) {
    await prisma.formRule.upsert({
      where: { code: 'FR-M-1042' },
      update: { formTemplate: 'JSA', required: true, status: 'ACTIVE', customerId: today.customerId },
      create: { code: 'FR-M-1042', formTemplate: 'JSA', required: true, status: 'ACTIVE', customerId: today.customerId, due: 'Before Closeout', version: 'V1' },
    });
  }

  // One COMPLETED job: yesterday's job has an accepted closeout.
  const done = await prisma.workOrder.findUnique({ where: { code: 'WO-46005952' } });
  if (done) {
    await prisma.closeoutReview.upsert({
      where: { workOrderId: done.id },
      update: { status: 'ACCEPTED', submittedById: emp.id, customerId: done.customerId, decisionNote: 'Closeout accepted.' },
      create: { workOrderId: done.id, customerId: done.customerId, submittedById: emp.id, status: 'ACCEPTED', serviceDate: utcDay(-1), decisionNote: 'Closeout accepted.' },
    });
  }

  // One LOCKED time entry in a closed period.
  const locked = await prisma.timeEntry.findFirst({ where: { employeeId: emp.id, jobSiteLabel: 'MOBILE-SEED-LOCKED' } });
  if (!locked) {
    const closed = await prisma.payCycle.findFirst({ where: { status: 'CLOSED' }, orderBy: { endDate: 'desc' } });
    await prisma.timeEntry.create({
      data: {
        employeeId: emp.id,
        workDate: closed ? closed.endDate : utcDay(-21),
        cycleLabel: closed?.code ?? 'MOBILE',
        workOrderCode: 'WO-46005952',
        category: 'REGULAR', clockIn: '07:00', clockOut: '15:00', source: 'MOBILE',
        hours: 8, workHours: 8, billable: true, status: 'LOCKED', locked: true,
        customerName: done ? 'Permian Basin Energy' : undefined, jobSiteLabel: 'MOBILE-SEED-LOCKED',
      },
    });
  }

  await fillJobSites(prisma);
  await seedCompletedCloseout(prisma, emp.id, 'ST-M-1042-OK', 'SFS-M-1042-JSA-DONE', 'SFS-M-1042-PERMIT-DONE');

  // Pending Profile requests (Figma P-01 and P-03).
  if (!(await prisma.homeLocationChangeRequest.findFirst({ where: { userId: tech.id, status: 'PENDING_REVIEW' } }))) {
    await prisma.homeLocationChangeRequest.create({
      data: { userId: tech.id, employeeId: emp.id, address: '2200 N Big Spring St, Midland, TX 79705', lat: 32.0125, lng: -102.0779, reason: 'Moved across town' },
    });
  }
  if (!(await prisma.locationAccessRequest.findFirst({ where: { userId: tech.id, status: 'SENT' } }))) {
    await prisma.locationAccessRequest.create({ data: { userId: tech.id, employeeId: emp.id, note: 'Location is turned off on my phone' } });
  }

  await seedIssuesAccount(prisma, passwordHash);
  console.log('Mobile dev seed: real JSA/permit/BBS definitions, required JSA rule, completed job, locked entry, pending requests, tester account sabih.sk1@gmail.com');
  void forms;
}

const JOB_CODES = ['WO-46005950', 'WO-46005951', 'WO-46005952', 'WO-46005953'];

async function fillJobSites(prisma: PrismaClient) {
  const orders = await prisma.workOrder.findMany({
    where: { code: { in: JOB_CODES } },
    include: { location: true },
  });
  for (const order of orders) {
    if (order.location) {
      await prisma.location.update({
        where: { id: order.location.id },
        data: {
          latitude: order.location.latitude ?? 31.9973,
          longitude: order.location.longitude ?? -102.0779,
          accessNotes: order.location.accessNotes || 'North gate. Call the board before entering.',
          musterPoint: order.location.musterPoint || 'Parking pad',
          siteContact: order.location.siteContact || 'Pat (432) 555-0100',
          geofenceRadius: order.location.geofenceRadius || '500',
        },
      });
    }
  }
  await prisma.workOrder.updateMany({
    where: { code: { in: JOB_CODES }, OR: [{ notes: null }, { notes: '' }] },
    data: { notes: 'H2S monitor required. Gate code 4412.' },
  });
  const supervisor = await prisma.employee.findUnique({ where: { code: 'EMP-1001' } });
  if (supervisor && !supervisor.phone) {
    await prisma.employee.update({ where: { id: supervisor.id }, data: { phone: '(432) 555-1001' } });
  }
}

/** Completed job can be submitted: required forms are in, a sales ticket exists, and hours are recorded. */
async function seedCompletedCloseout(prisma: PrismaClient, employeeId: string, ticketCode: string, jsaCode: string, permitCode: string) {
  const done = await prisma.workOrder.findUnique({ where: { code: 'WO-46005952' }, include: { customer: true, location: true } });
  const jsa = await prisma.safetyForm.findUnique({ where: { code: 'SF-MOBILE-JSA' } });
  const permit = await prisma.safetyForm.findUnique({ where: { code: 'SF-MOBILE-PERMIT' } });
  const employee = await prisma.employee.findUnique({ where: { id: employeeId } });
  if (!done || !employee) return;
  const name = employee.displayName ?? `${employee.firstName} ${employee.lastName}`;
  const values = {
    site: done.location?.name ?? 'Wolfcamp 12-4H',
    job_date: utcDay(-1).toISOString().slice(0, 10),
    start_time: '08:00',
    location: { lat: done.location?.latitude ?? 31.9973, lng: done.location?.longitude ?? -102.0779 },
    h2s: false,
    crew_size: 3,
    hazard_types: ['Slips and trips'],
    risk_level: 'Low',
    ppe_level: 'Standard',
    work_type: 'Hot work',
  };
  if (jsa) {
    await prisma.safetyFormSubmission.upsert({
      where: { code: jsaCode },
      update: { formId: jsa.id, workOrderId: done.id, workOrderCode: done.code, status: SafetySubmissionStatus.SUBMITTED, submittedById: employee.id, submittedByName: name, values, submittedAt: utcDay(-1) },
      create: { code: jsaCode, formId: jsa.id, workOrderId: done.id, workOrderCode: done.code, customerName: done.customer.name, locationLabel: done.location?.name, status: SafetySubmissionStatus.SUBMITTED, submittedById: employee.id, submittedByName: name, values, submittedAt: utcDay(-1) },
    });
  }
  if (permit) {
    await prisma.safetyFormSubmission.upsert({
      where: { code: permitCode },
      update: { formId: permit.id, workOrderId: done.id, workOrderCode: done.code, status: SafetySubmissionStatus.SUBMITTED, submittedById: employee.id, submittedByName: name, values, submittedAt: utcDay(-1) },
      create: { code: permitCode, formId: permit.id, workOrderId: done.id, workOrderCode: done.code, customerName: done.customer.name, locationLabel: done.location?.name, status: SafetySubmissionStatus.SUBMITTED, submittedById: employee.id, submittedByName: name, values, submittedAt: utcDay(-1) },
    });
  }
  await prisma.salesTicket.upsert({
    where: { code: ticketCode },
    update: { workOrderId: done.id, customerId: done.customerId, employeeId: employee.id, status: SalesTicketStatus.SUBMITTED, submittedRate: 185, submittedHours: 8, submittedValue: 1480 },
    create: { code: ticketCode, workOrderId: done.id, customerId: done.customerId, employeeId: employee.id, serviceItem: 'Field service', status: SalesTicketStatus.SUBMITTED, submittedRate: 185, submittedHours: 8, submittedValue: 1480 },
  });
  const hours = await prisma.timeEntry.findFirst({ where: { employeeId: employee.id, jobSiteLabel: `HOURS-${ticketCode}` } });
  if (!hours) {
    await prisma.timeEntry.create({
      data: {
        employeeId: employee.id, workDate: utcDay(-1), cycleLabel: 'MOBILE', workOrderCode: done.code,
        category: TimeEntryCategory.REGULAR, clockIn: '08:00', clockOut: '16:00', source: TimeEntrySource.MOBILE,
        hours: 8, workHours: 8, billable: true, status: TimeEntryStatus.APPROVED, customerName: done.customer.name,
        jobSiteLabel: `HOURS-${ticketCode}`,
      },
    });
  }
}

/** Tester account from the mobile issues list. Same screens as the technician fixture, on this login. */
async function applyMobileFormDefinitions(prisma: PrismaClient) {
  const defs: { code: string; title: string; definition: object }[] = [
    { code: 'SF-MOBILE-JSA', title: 'Job Safety Analysis', definition: JSA_DEFINITION },
    { code: 'SF-MOBILE-PERMIT', title: 'Permit to Work', definition: PERMIT_DEFINITION },
    { code: 'SF-MOBILE-BBS', title: 'Behavior Based Safety', definition: BBS_DEFINITION },
  ];
  for (const form of defs) {
    const row = await prisma.safetyForm.findUnique({ where: { code: form.code } });
    if (!row) {
      await prisma.safetyForm.create({
        data: { code: form.code, title: form.title, status: 'ACTIVE', version: 'V1.0', definition: form.definition as object },
      });
    } else {
      await prisma.safetyForm.update({
        where: { id: row.id },
        data: { title: form.title, status: 'ACTIVE', definition: form.definition as object },
      });
    }
  }
}

async function seedIssuesAccount(prisma: PrismaClient, passwordHash: string) {
  await applyMobileFormDefinitions(prisma);
  const supervisor = await prisma.employee.findUnique({ where: { code: 'EMP-1001' } });
  const user = await prisma.user.upsert({
    where: { email: 'sabih.sk1@gmail.com' },
    update: { passwordHash, status: AccountStatus.ACTIVE, role: UserRole.TECHNICIAN, firstName: 'Sabih', lastName: 'SK', phone: '14325554602' },
    create: { email: 'sabih.sk1@gmail.com', passwordHash, firstName: 'Sabih', lastName: 'SK', role: UserRole.TECHNICIAN, status: AccountStatus.ACTIVE, phone: '14325554602' },
  });
  await prisma.employee.updateMany({ where: { userId: user.id, NOT: { code: 'EMP-4602' } }, data: { userId: null } });
  const employee = await prisma.employee.upsert({
    where: { code: 'EMP-4602' },
    update: {
      firstName: 'Sabih', lastName: 'SK', displayName: 'Sabih SK', roleTitle: 'Field Technician', status: EmployeeStatus.ACTIVE,
      email: user.email, phone: '(432) 555-4602', homeAddress: '410 W Texas Ave, Midland, TX 79701', assignedTruck: 'TRK-42',
      crew: 'Permian North Crew', supervisorId: supervisor?.id ?? null, mobileAppAccess: true, userId: user.id, archivedAt: null,
      emergencyContactName: 'Site desk', emergencyContactPhone: '(432) 555-0190',
      ppeIssued: ['HARD HAT', 'FR COVERALLS', 'STEEL TOES'], assignedEquipment: ['4-GAS MONITOR', 'H2S MONITOR'],
    },
    create: {
      code: 'EMP-4602', firstName: 'Sabih', lastName: 'SK', displayName: 'Sabih SK', roleTitle: 'Field Technician',
      status: EmployeeStatus.ACTIVE, email: user.email, phone: '(432) 555-4602', homeAddress: '410 W Texas Ave, Midland, TX 79701',
      hireDate: new Date('2024-06-01T12:00:00.000Z'), employmentType: 'FULL-TIME', payType: 'HOURLY', assignedTruck: 'TRK-42',
      crew: 'Permian North Crew', supervisorId: supervisor?.id ?? null, mobileAppAccess: true, userId: user.id,
      emergencyContactName: 'Site desk', emergencyContactPhone: '(432) 555-0190',
      ppeIssued: ['HARD HAT', 'FR COVERALLS', 'STEEL TOES'], assignedEquipment: ['4-GAS MONITOR', 'H2S MONITOR'],
      defaultTimeCategory: 'REGULAR', jobTitle: 'Field Technician', payRate: 32,
    },
  });
  const home = await prisma.workOrder.findUnique({ where: { code: 'WO-46005950' }, include: { location: true, customer: true } });
  await prisma.mobileProfile.upsert({
    where: { userId: user.id },
    update: { homeAddress: '410 W Texas Ave, Midland, TX 79701', homeLat: home?.location?.latitude ?? 31.9973, homeLng: home?.location?.longitude ?? -102.0779, homeLocationSetAt: utcDay(0), notificationsEnabled: true },
    create: { userId: user.id, homeAddress: '410 W Texas Ave, Midland, TX 79701', homeLat: home?.location?.latitude ?? 31.9973, homeLng: home?.location?.longitude ?? -102.0779, homeLocationSetAt: utcDay(0), notificationsEnabled: true },
  });

  const orders = await prisma.workOrder.findMany({ where: { code: { in: JOB_CODES } }, include: { customer: true, location: true } });
  const byCode = Object.fromEntries(orders.map((row) => [row.code, row]));
  await prisma.dispatchAssignment.deleteMany({ where: { employeeId: employee.id, workOrder: { code: { in: JOB_CODES } } } });
  const plan = [
    { code: 'WO-46005950', offset: 0, status: DispatchAssignmentStatus.ACCEPTED },
    { code: 'WO-46005951', offset: 1, status: DispatchAssignmentStatus.POSTED },
    { code: 'WO-46005952', offset: -1, status: DispatchAssignmentStatus.ACCEPTED },
    { code: 'WO-46005953', offset: -2, status: DispatchAssignmentStatus.ACCEPTED },
  ];
  let postedId: string | null = null;
  for (const job of plan) {
    const order = byCode[job.code];
    if (!order) continue;
    const row = await prisma.dispatchAssignment.create({
      data: {
        workOrderId: order.id, employeeId: employee.id, scheduledDate: utcDay(job.offset), startTime: '07:00', endTime: '15:30',
        jobType: DispatchJobType.VISIT, status: job.status, postedAt: utcDay(0), notes: 'H2S monitor required. Gate code 4412.',
        acceptedAt: job.status === DispatchAssignmentStatus.ACCEPTED ? utcDay(0) : null,
      },
    });
    if (job.status === DispatchAssignmentStatus.POSTED) postedId = row.id;
  }

  await prisma.timeEntry.deleteMany({ where: { employeeId: employee.id, jobSiteLabel: 'MOBILE-SEED-4602' } });
  const mondayIndex = (utcDay(0).getUTCDay() + 6) % 7;
  const entryIds: string[] = [];
  const openCycle = await prisma.payCycle.findFirst({ where: { startDate: { lte: utcDay(0) }, endDate: { gte: utcDay(0) } } });
  for (let back = 0; back <= mondayIndex; back += 1) {
    const overtime = back === 1 || (mondayIndex === 0 && back === 0);
    const created = await prisma.timeEntry.create({
      data: {
        employeeId: employee.id, workDate: utcDay(-back), cycleLabel: openCycle?.code ?? 'MOBILE',
        workOrderCode: 'WO-46005950', customerName: byCode['WO-46005950']?.customer.name ?? 'Permian Basin Energy',
        category: overtime ? TimeEntryCategory.OVERTIME : back >= 2 ? TimeEntryCategory.NON_BILLABLE : TimeEntryCategory.REGULAR,
        clockIn: '07:00', clockOut: '15:30', source: TimeEntrySource.MOBILE, hours: 8.5, workHours: 7.5, travelHours: 1,
        billable: back < 2, gpsFlagged: overtime, gpsLabel: overtime ? '2MIN' : 'CLEAR',
        status: back === mondayIndex ? TimeEntryStatus.LOCKED : TimeEntryStatus.APPROVED, locked: back === mondayIndex,
        jobSiteLabel: 'MOBILE-SEED-4602',
      },
    });
    entryIds.push(created.id);
  }
  await prisma.timeEditRequest.deleteMany({ where: { employeeId: employee.id, workOrderCode: 'WO-46005950' } });
  if (entryIds[0]) {
    await prisma.timeEditRequest.create({
      data: {
        employeeId: employee.id, timeEntryId: entryIds[0], workDate: utcDay(0), dateLabel: utcDay(0).toISOString().slice(0, 10),
        cycleLabel: openCycle?.code ?? 'MOBILE', workOrderCode: 'WO-46005950', customerName: byCode['WO-46005950']?.customer.name,
        type: TimeEditRequestType.CLOCK_OUT_CHANGE, status: TimeEditRequestStatus.PENDING, deltaHours: 0.5, deltaLabel: '+0.5h',
        originalClockIn: '07:00', originalClockOut: '15:30', originalHours: 8.5, requestedClockIn: '07:00', requestedClockOut: '16:00', requestedHours: 9,
        technicianReason: 'Forgot to clock out at the pad gate',
      },
    });
  }
  await prisma.hrGpsFlag.deleteMany({ where: { employeeId: employee.id, workOrder: 'WO-46005950' } });
  const site = byCode['WO-46005950']?.location;
  await prisma.hrGpsFlag.create({
    data: {
      employeeId: employee.id, type: HrGpsFlagType.OUTSIDE_GEOFENCE, eventAt: new Date(), distanceMi: 1.4, geofenceFt: 500,
      workOrder: 'WO-46005950', customer: byCode['WO-46005950']?.customer.name, eventType: 'CLOCK-IN', decision: 'PENDING',
      jobLat: site?.latitude ?? 31.9973, jobLng: site?.longitude ?? -102.0779,
      clockLat: (site?.latitude ?? 31.9973) + 0.02, clockLng: (site?.longitude ?? -102.0779) + 0.02,
    },
  });

  const jsa = await prisma.safetyForm.findUnique({ where: { code: 'SF-MOBILE-JSA' } });
  const permit = await prisma.safetyForm.findUnique({ where: { code: 'SF-MOBILE-PERMIT' } });
  const filed = byCode['WO-46005953'];
  if (jsa && filed) {
    await prisma.safetyFormSubmission.upsert({
      where: { code: 'SFS-M-4602' },
      update: { formId: jsa.id, workOrderId: filed.id, workOrderCode: filed.code, status: SafetySubmissionStatus.SUBMITTED, submittedById: employee.id, submittedByName: 'Sabih SK', values: { site: filed.location?.name ?? 'Wolfcamp 12-4H', h2s: true, crew_size: 2 }, submittedAt: utcDay(-2) },
      create: { code: 'SFS-M-4602', formId: jsa.id, workOrderId: filed.id, workOrderCode: filed.code, customerName: filed.customer.name, locationLabel: filed.location?.name, status: SafetySubmissionStatus.SUBMITTED, submittedById: employee.id, submittedByName: 'Sabih SK', values: { site: filed.location?.name ?? 'Wolfcamp 12-4H', h2s: true, crew_size: 2 }, submittedAt: utcDay(-2) },
    });
  }
  if (permit) {
    await prisma.safetyFormSubmission.upsert({
      where: { code: 'SFS-M-4602-DRAFT' },
      update: { formId: permit.id, status: SafetySubmissionStatus.DRAFT, submittedById: employee.id, submittedByName: 'Sabih SK', values: { site: 'Wolfcamp 12-4H', work_type: 'Hot work', h2s: false } },
      create: { code: 'SFS-M-4602-DRAFT', formId: permit.id, status: SafetySubmissionStatus.DRAFT, submittedById: employee.id, submittedByName: 'Sabih SK', values: { site: 'Wolfcamp 12-4H', work_type: 'Hot work', h2s: false } },
    });
  }
  const returned = byCode['WO-46005953'];
  if (returned) {
    await prisma.formCorrectionRequest.upsert({
      where: { code: 'FCR-M-4602' },
      update: { workOrderId: returned.id, customerName: returned.customer.name, submittedBy: 'Sabih SK', status: FormCorrectionStatus.OPEN, issueFlagged: 'Technician signature was not captured.', correctionInstruction: 'Re-sign the JSA and resubmit.' },
      create: { code: 'FCR-M-4602', formLabel: 'JSA', formTitle: 'Job Safety Analysis', workOrderId: returned.id, customerName: returned.customer.name, locationLabel: returned.location?.name, reasonShort: 'Signature missing', requestedBy: 'J. Martinez', status: FormCorrectionStatus.OPEN, issueFlagged: 'Technician signature was not captured.', correctionInstruction: 'Re-sign the JSA and resubmit.', rule: 'JSA required before closeout', submittedBy: 'Sabih SK' },
    });
    await prisma.additionalFormRequest.upsert({
      where: { code: 'AFR-M-4602' },
      update: { workOrderId: returned.id, technicianName: 'Sabih SK', status: AdditionalFormStatus.NEEDS_INFO },
      create: { code: 'AFR-M-4602', workOrderId: returned.id, customerName: returned.customer.name, locationLabel: returned.location?.name ?? 'Delaware', technicianName: 'Sabih SK', formRequested: 'Hot Work Permit', reasonShort: 'Hot work started', reason: 'Hot work was required after the JSA.', urgency: AdditionalFormUrgency.HIGH, status: AdditionalFormStatus.NEEDS_INFO, history: [{ when: utcDay(0).toISOString(), text: 'Reviewer asked for a photo of the permit board.' }], rule: 'Hot work requires a permit' },
    });
    await prisma.salesTicket.upsert({
      where: { code: 'ST-M-4602' },
      update: { workOrderId: returned.id, customerId: returned.customerId, employeeId: employee.id, status: SalesTicketStatus.RETURNED, returnNote: 'Hours do not match the clock record. Please correct.', returnedAt: utcDay(0) },
      create: { code: 'ST-M-4602', workOrderId: returned.id, customerId: returned.customerId, employeeId: employee.id, serviceItem: 'H2S site prep', status: SalesTicketStatus.RETURNED, submittedRate: 185, submittedHours: 8, submittedValue: 1480, returnNote: 'Hours do not match the clock record. Please correct.', returnedAt: utcDay(0) },
    });
  }
  await seedCompletedCloseout(prisma, employee.id, 'ST-M-4602-OK', 'SFS-M-4602-JSA-DONE', 'SFS-M-4602-PERMIT-DONE');
  await seedSabihExtras(prisma, user.id, employee.id, supervisor?.id ?? null);

  if (postedId) {
    await prisma.mobileNotification.upsert({
      where: { userId_dedupeKey: { userId: user.id, dedupeKey: 'job-posted-seed' } },
      update: { type: 'NEW_JOB_ASSIGNED', title: 'New job assigned', body: 'WO-46005951 needs your response.', actionLabel: 'Respond', reference: { type: 'JOB', id: postedId }, requiresAction: true, resolved: false, readAt: null },
      create: { userId: user.id, dedupeKey: 'job-posted-seed', type: 'NEW_JOB_ASSIGNED', title: 'New job assigned', body: 'WO-46005951 needs your response.', actionLabel: 'Respond', reference: { type: 'JOB', id: postedId }, requiresAction: true, resolved: false },
    });
  }
  const returnedAssignment = await prisma.dispatchAssignment.findFirst({ where: { employeeId: employee.id, workOrder: { code: 'WO-46005953' } } });
  if (returnedAssignment) {
    await prisma.mobileNotification.upsert({
      where: { userId_dedupeKey: { userId: user.id, dedupeKey: 'closeout-seed' } },
      update: { type: 'CLOSEOUT_NEEDS_REVIEW', title: 'Closeout needs review', body: 'Closeout returned. Correct the sales ticket and JSA.', actionLabel: 'Review', reference: { type: 'CLOSEOUT', id: returnedAssignment.workOrderId, workOrderId: returnedAssignment.workOrderId, assignmentId: returnedAssignment.id }, requiresAction: true, resolved: false, readAt: null },
      create: { userId: user.id, dedupeKey: 'closeout-seed', type: 'CLOSEOUT_NEEDS_REVIEW', title: 'Closeout needs review', body: 'Closeout returned. Correct the sales ticket and JSA.', actionLabel: 'Review', reference: { type: 'CLOSEOUT', id: returnedAssignment.workOrderId, workOrderId: returnedAssignment.workOrderId, assignmentId: returnedAssignment.id }, requiresAction: true, resolved: false },
    });
    const returnedTicket = await prisma.salesTicket.findUnique({ where: { code: 'ST-M-4602' } });
    const ticketRef = { type: 'SALES_TICKET', id: returnedTicket?.id ?? null, workOrderId: returnedAssignment.workOrderId, assignmentId: returnedAssignment.id };
    await prisma.mobileNotification.upsert({
      where: { userId_dedupeKey: { userId: user.id, dedupeKey: 'ticket-seed' } },
      update: { type: 'SALES_TICKET_NEEDS_CORRECTION', title: 'Sales ticket needs correction', body: 'Hours do not match the clock record. Please correct.', actionLabel: 'Correct', reference: ticketRef, requiresAction: true, resolved: false, readAt: null },
      create: { userId: user.id, dedupeKey: 'ticket-seed', type: 'SALES_TICKET_NEEDS_CORRECTION', title: 'Sales ticket needs correction', body: 'Hours do not match the clock record. Please correct.', actionLabel: 'Correct', reference: ticketRef, requiresAction: true, resolved: false },
    });
  }
}

/** On-call, time off, and certifications so the remaining mobile lists are not empty for this tester. */
async function seedSabihExtras(prisma: PrismaClient, _userId: string, employeeId: string, supervisorId: string | null) {
  const shiftDate = utcDay(2);
  const existing = await prisma.onCallAssignment.findUnique({ where: { date: shiftDate } });
  const shift = {
    employeeId,
    backupId: supervisorId,
    zone: OnCallZone.NORTH,
    status: OnCallStatus.CONFIRMED,
    notes: 'Call the supervisor before rolling a unit',
    published: true,
  };
  if (!existing) {
    await prisma.onCallAssignment.create({ data: { date: shiftDate, ...shift } });
  } else if (existing.employeeId === employeeId || existing.backupId === employeeId) {
    await prisma.onCallAssignment.update({ where: { id: existing.id }, data: shift });
  } else if (!existing.backupId) {
    await prisma.onCallAssignment.update({ where: { id: existing.id }, data: { backupId: employeeId } });
  }

  const start = utcDay(14);
  const end = utcDay(15);
  const timeOff = await prisma.timeOffRequest.findFirst({ where: { employeeId, reason: 'Family event' } });
  const timeOffData = {
    type: TimeOffType.PTO,
    status: TimeOffStatus.PENDING,
    startDate: start,
    endDate: end,
    startLabel: start.toISOString().slice(0, 10),
    endLabel: end.toISOString().slice(0, 10),
    dayCount: 2,
    hoursRequested: 16,
    balanceAfter: 32,
    coverage: 'COVERED',
    requestedAt: utcDay(0),
    requestedLabel: utcDay(0).toISOString().slice(0, 10),
    reason: 'Family event',
  };
  if (timeOff) await prisma.timeOffRequest.update({ where: { id: timeOff.id }, data: timeOffData });
  else await prisma.timeOffRequest.create({ data: { employeeId, ...timeOffData } });

  const certs = [
    { label: 'H2S Awareness', issuingBody: 'SafeLand', expiryAt: new Date(Date.UTC(utcDay(0).getUTCFullYear() + 1, 5, 1)), verification: TrainingVerification.VERIFIED },
    { label: 'First Aid / CPR', issuingBody: 'National Safety Council', expiryAt: utcDay(20), verification: TrainingVerification.VERIFIED },
  ];
  for (const cert of certs) {
    const row = await prisma.trainingCertificate.findFirst({ where: { employeeId, label: cert.label } });
    if (row) await prisma.trainingCertificate.update({ where: { id: row.id }, data: cert });
    else await prisma.trainingCertificate.create({ data: { employeeId, ...cert } });
  }
}
