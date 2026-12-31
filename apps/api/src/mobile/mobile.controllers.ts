import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/auth.guards';
import { CurrentUser, type AuthUser } from '../common/decorators/current-user.decorator';
import * as D from './dto/mobile.dto';
import { MobileClockService } from './mobile-clock.service';
import { MobileGeoService } from './mobile-geo.service';
import { MobileFormsService } from './mobile-forms.service';
import { MobileJobTabsService } from './mobile-job-tabs.service';
import { MobileJobsService } from './mobile-jobs.service';
import { MobileNotificationsService } from './mobile-notifications.service';
import { MobileProfileService } from './mobile-profile.service';
import { MobileTimeService } from './mobile-time.service';
import { MobileOp } from './mobile-swagger';

const me = {
  id: 'user-uuid',
  employeeId: 'employee-uuid',
  employeeCode: 'E-1042',
  name: 'Ada Lovelace',
  firstName: 'Ada',
  lastName: 'Lovelace',
  roleTitle: 'Technician',
  email: 'tech@example.com',
  phone: '15550101234',
  crew: 'Crew A',
  assignedTruck: 'Truck 12',
  emergencyContact: { name: 'Sam', phone: '15550109999' },
  supervisor: { id: 'uuid', name: 'Grace Hopper', phone: '15550108888' },
  homeLocation: { address: '1 Main St', lat: 32.78, lng: -96.8, setAt: '2026-11-01T12:00:00.000Z', verified: true },
  settings: { defaultTimeCategory: 'REGULAR', defaultNonBillableReason: null, notificationsEnabled: true, autoSync: true, syncEveryMinutes: 15 },
};

const clock = {
  status: 'CLOCKED_IN',
  timeEntryId: 'uuid',
  clockIn: '07:05',
  clockInAt: '2026-11-07T13:05:00.000Z',
  timeZone: 'America/Chicago',
  workDate: '2026-11-07',
  workOrderCode: 'WO-100',
  customerName: 'Acme',
  category: 'REGULAR',
  pause: null,
};

const missingForm = { formId: 'uuid', name: 'Job Safety Analysis', state: 'NOT_FILED', submissionId: null };
const photo = { id: 'uuid', url: 'https://…/uploads/mobile/jobs/uuid-site.jpg', kind: 'photo', formName: 'Job Safety Analysis', columnName: 'Site photos', capturedAt: '2026-11-07T18:00:00.000Z', lat: 32.78, lng: -96.8 };

const shiftWindow = {
  startTime: '08:30',
  endTime: '20:00',
  startsAt: '2026-11-08T14:30:00.000Z',
  endsAt: '2026-11-09T02:00:00.000Z',
  timeZone: 'America/Chicago',
  responseMinutes: 15,
};

const jobCard = {
  assignmentId: 'uuid',
  workOrderId: 'uuid',
  workOrderCode: 'WO-100',
  title: 'Tubing inspection',
  customer: 'Acme',
  location: 'Well 4',
  scheduledDate: '2026-11-08',
  startTime: '08:00',
  endTime: '16:00',
  status: 'POSTED',
  outcome: null,
  respondBy: '2026-11-07T16:22:00.000Z',
  priority: 'HIGH',
  jobStatus: 'OPEN',
  jobType: 'VISIT',
  jobTruck: 'DHS-1025',
  serviceType: 'FALL PROTECTION',
  timeZone: 'America/Chicago',
  contactName: 'Linda M.',
  contactPhone: '15550107777',
  formsRequired: 5,
  formsSubmitted: 3,
  formsMissingBeforeWork: [missingForm],
  photos: [photo],
};

const jobNote = { id: 'uuid', text: 'Customer released at 4 PM', at: '2026-11-07T14:22:00.000Z', by: 'Ada Lovelace', mine: true };

const homeJob = {
  assignmentId: 'uuid', workOrderId: 'uuid', workOrderCode: 'WO-100', title: 'Tubing inspection', serviceType: 'FALL PROTECTION', customer: 'Acme', location: 'Well 4',
  startTime: '08:00', endTime: '16:00', status: 'ACCEPTED', contactName: 'Linda M.', formsRequired: 5, formsSubmitted: 3, formsMissingBeforeWork: [missingForm],
};

const appAccess = { id: 'uuid', status: 'SENT', createdAt: '2026-11-07T14:22:00.000Z', reviewer: null, decidedAt: null, decisionNote: null };
const syncState = {
  pendingCount: 1, failedCount: 0, lastSyncedAt: '2026-11-07T14:22:00.000Z', syncRequested: false,
  devices: [{ deviceId: 'install-uuid', status: 'SYNCING', appVersion: '1.4.0', queued: 1, failed: 0, lastSyncLabel: 'JUST NOW' }],
};

@ApiTags('mobile-profile')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('mobile/v1')
export class MobileProfileController {
  constructor(private readonly s: MobileProfileService) {}

  @Get('me')
  @MobileOp('PR-1 Profile', me)
  me(@CurrentUser() u: AuthUser) { return this.s.me(u.id); }

  @Patch('me')
  @MobileOp('PR-2 Update profile. Returns the full profile.', me)
  upd(@CurrentUser() u: AuthUser, @Body() d: D.UpdateProfileDto) { return this.s.update(u.id, d); }

  @Put('me/home-location')
  @MobileOp('PR-3a Set home location (first time). lat and lng are left out together when the address was typed by hand.', {
    homeLocation: { address: '1 Main St, Dallas, TX', lat: 32.78, lng: -96.8 },
    status: 'ACTIVE',
  })
  home(@CurrentUser() u: AuthUser, @Body() d: D.HomeLocationDto) { return this.s.setHome(u.id, d); }

  @Post('me/home-location/change-requests')
  @MobileOp('PR-3b Request home location change. Send clientRequestId so a double tap creates one request.', { id: 'uuid', status: 'PENDING_REVIEW' })
  homeReq(@CurrentUser() u: AuthUser, @Body() d: D.HomeLocationChangeDto) { return this.s.requestHomeChange(u.id, d); }

  @Get('me/home-location/change-requests')
  @MobileOp('PR-3c My home location change requests (newest first). Status is PENDING_REVIEW, APPROVED or REJECTED.', {
    items: [{ id: 'uuid', status: 'PENDING_REVIEW', createdAt: '2026-11-07T14:22:00.000Z', reviewer: null, decidedAt: null, address: '9 Oak Ave, Midland, TX', lat: 32.0, lng: -102.1, reason: 'Moved', decisionNote: null }],
  })
  homeReqs(@CurrentUser() u: AuthUser) { return this.s.homeChangeRequests(u.id); }

  @Post('me/change-password')
  @HttpCode(200)
  @MobileOp('PR-4 Change password', { changed: true })
  pw(@CurrentUser() u: AuthUser, @Body() d: D.ChangePasswordDto) { return this.s.changePassword(u.id, d); }

  @Get('me/certifications')
  @MobileOp('PR-5 Certifications', {
    items: [{ id: 'uuid', label: 'H2S', issuingBody: 'SafeLand', expiresOn: '2027-01-15', status: 'VALID' }],
  })
  certs(@CurrentUser() u: AuthUser) { return this.s.certifications(u.id); }

  @Get('me/equipment')
  @MobileOp('PR-6 Equipment', {
    assignedTruck: 'Truck 12',
    ppeIssued: ['Hard hat', 'FR coveralls'],
    assignedEquipment: ['4-gas monitor'],
  })
  eq(@CurrentUser() u: AuthUser) { return this.s.equipment(u.id); }

  @Patch('me/settings')
  @MobileOp('PR-7 Settings. Send only what changed. defaultNonBillableReason stands in at clock-in when the category is NON_BILLABLE and no reason is sent.', me.settings)
  set(@CurrentUser() u: AuthUser, @Body() d: D.SettingsDto) { return this.s.settings(u.id, d); }

  @Post('me/location-access-requests')
  @MobileOp('PR-8 Ask supervisor for location access. Status starts as SENT.', { id: 'uuid', status: 'SENT', createdAt: '2026-11-07T14:22:00.000Z' })
  loc(@CurrentUser() u: AuthUser, @Body() d: D.NoteDto) { return this.s.locationAccess(u.id, d); }

  @Get('me/location-access-requests')
  @MobileOp('PR-8b My location access requests (newest first). Status is SENT, APPROVED or DENIED.', {
    items: [{ id: 'uuid', status: 'SENT', createdAt: '2026-11-07T14:22:00.000Z', reviewer: null, decidedAt: null, note: 'Location is off on my phone', decisionNote: null }],
  })
  locs(@CurrentUser() u: AuthUser) { return this.s.locationAccessRequests(u.id); }

  @Post('me/access-requests')
  @MobileOp('PR-9 Ask for access to the app, when every other call answers 403 MOBILE_ACCESS_DISABLED. A second one returns the open one.', appAccess)
  acc(@CurrentUser() u: AuthUser) { return this.s.requestAppAccess(u.id); }

  @Get('me/access-requests')
  @MobileOp('PR-9b My requests for app access (newest first). Status is SENT or HANDLED.', { items: [appAccess] })
  accs(@CurrentUser() u: AuthUser) { return this.s.appAccessRequests(u.id); }

  @Post('supervisor/messages')
  @MobileOp('MSG-1 Message supervisor', { id: 'uuid', sentAt: '2026-11-07T14:22:00.000Z' })
  msg(@CurrentUser() u: AuthUser, @Body() d: D.SupervisorMessageDto) { return this.s.messageSupervisor(u.id, d); }

  @Get('supervisor/messages')
  @MobileOp('MSG-2 What I sent, newest first, with the answers of the office', {
    items: [{
      id: 'uuid', kind: 'JOB_HELP', issueType: 'SAFETY_ISSUE', subject: 'WO-100', body: 'Gas alarm at the wellhead', sentAt: '2026-11-07T14:22:00.000Z',
      shiftId: null, workOrderId: 'uuid', workOrderCode: 'WO-100', assignmentId: 'uuid', status: 'DONE',
      doneAt: '2026-11-07T14:40:00.000Z', doneBy: 'G. HOPPER', doneNote: null,
      replies: [{ id: 'uuid', body: 'Stop work. A second crew is on its way.', by: 'G. HOPPER', sentAt: '2026-11-07T14:25:00.000Z' }],
    }],
    page: 1, pageSize: 25, total: 1,
  })
  msgs(@CurrentUser() u: AuthUser, @Query() q: D.PageQuery) { return this.s.sentMessages(u.id, q); }

  @Post('devices')
  @MobileOp('DV-1 Register device', { deviceId: 'install-uuid', registered: true })
  dev(@CurrentUser() u: AuthUser, @Body() d: D.DeviceDto) { return this.s.registerDevice(u.id, d); }

  @Delete('devices/:deviceId')
  @MobileOp('DV-2 Unregister device', { removed: true })
  rmDev(@CurrentUser() u: AuthUser, @Param('deviceId') id: string) { return this.s.removeDevice(u.id, id); }

  @Get('home')
  @ApiQuery({ name: 'date', required: false, example: '2026-11-07' })
  @MobileOp('HM-1 Home dashboard. A job is ASSIGNED, ACCEPTED, IN_PROGRESS or COMPLETED. blockedReason is FORMS_MISSING_BEFORE_WORK when clock-in on nextJob would be refused. nextShift is the first job (JOB) or on-call shift (ON_CALL) after the date.', {
    date: '2026-11-07',
    timeZone: 'America/Chicago',
    mode: 'WORKING',
    blockedReason: null,
    clock: { status: 'CLOCKED_IN', timeEntryId: 'uuid', clockIn: '07:05', clockInAt: '2026-11-07T13:05:00.000Z', workOrderCode: 'WO-100', lastClockOutAt: '2026-11-06T21:45:00.000Z' },
    attentionCount: 1,
    unreadNotifications: 3,
    pendingEditsCount: 0,
    unsyncedCount: 0,
    nextJob: homeJob,
    schedule: [homeJob],
    nextShift: { kind: 'JOB', date: '2026-11-08', startTime: '08:30', endTime: '16:00', startsAt: '2026-11-08T14:30:00.000Z', assignmentId: 'uuid', workOrderCode: 'WO-101', title: 'Wellhead inspection', serviceType: 'INSPECTIONS', location: 'Well 5', onCallShiftId: null, role: null },
    onCall: { id: 'uuid', ...shiftWindow, zone: 'NORTH', status: 'CONFIRMED', role: 'PRIMARY', checkedInAt: null, withinArea: null },
  })
  homeDash(@CurrentUser() u: AuthUser, @Query('date') date?: string) { return this.s.home(u.id, date); }

  @Get('settings')
  @MobileOp('Settings shared with the dashboard', {
    onCall: { maxConsecutiveDays: 5, minRestDays: 2, leadHours: 24 },
    timeCategories: [{ code: 'REGULAR', name: 'Regular', paid: true, billable: true, countsToOt: true, payrollCode: 'REG' }],
    payroll: { overtimeThreshold: 'AFTER 40H / WEEK', longShiftFlag: '12 HOURS', seventhDayRule: true, roundClockEntries: '15 MIN', gracePeriod: '5 MIN', minimumShift: '2 HOURS', payCycleLength: '14 DAYS' },
    notifications: [{ code: 'NP-04', event: 'MOBILE SYNC FAILED', inApp: false, email: false, sms: false }],
  })
  fieldSettings(@CurrentUser() u: AuthUser) { return this.s.fieldSettings(u.id); }

  @Get('on-call')
  @ApiQuery({ name: 'from', required: false, example: '2026-11-01' })
  @ApiQuery({ name: 'to', required: false, example: '2026-11-30' })
  @MobileOp('OC-1 My on-call shifts', {
    items: [{ id: 'uuid', date: '2026-11-08', ...shiftWindow, zone: 'NORTH', status: 'CONFIRMED', role: 'PRIMARY', notes: 'Call Grace first', checkedInAt: null, withinArea: null }],
  })
  oc(@CurrentUser() u: AuthUser, @Query('from') f?: string, @Query('to') t?: string) { return this.s.onCall(u.id, f, t); }

  @Get('on-call/shifts/:id')
  @MobileOp('OC-2 On-call shift detail', {
    id: 'uuid',
    date: '2026-11-08',
    ...shiftWindow,
    zone: 'NORTH',
    status: 'CONFIRMED',
    area: { lat: 31.99, lng: -102.07, radiusFeet: 5280, radiusMeters: 1609 },
    workOrderCode: 'WO-100',
    assignmentId: 'uuid',
    role: 'PRIMARY',
    instructions: 'Call Grace first',
    supervisor: { name: 'Grace Hopper', phone: '15550108888' },
    checkedInAt: '2026-11-08T14:35:00.000Z',
    withinArea: true,
  })
  ocOne(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.s.onCallShift(u.id, id); }

  @Post('on-call/shifts/:id/check-in')
  @MobileOp('OC-3 On-call check-in. withinArea is null when no position was sent or the zone has no area.', { checkedInAt: '2026-11-07T14:22:00.000Z', withinArea: true })
  ocIn(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: D.GeoDto) { return this.s.onCallCheckIn(u.id, id, d); }
}

@ApiTags('mobile-profile')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('mobile/v1')
export class MobileGeoController {
  constructor(private readonly s: MobileGeoService) {}

  @Get('places/autocomplete')
  @ApiQuery({ name: 'q', required: true, example: '410 W Texas Ave' })
  @MobileOp('GEO-1 Address suggestions. Fewer than 3 characters returns no items. 503 ADDRESS_LOOKUP_NOT_CONFIGURED until the server has a key.', {
    items: [{ title: '410 W Texas Ave', description: '410 W Texas Ave, Midland, TX 79701, USA', placeId: 'place-id', lat: 31.9973, lng: -102.0779 }],
  })
  places(@CurrentUser() u: AuthUser, @Query('q') q?: string) { return this.s.autocomplete(u.id, q); }

  @Get('geocode/reverse')
  @ApiQuery({ name: 'lat', required: true, example: '31.9973' })
  @ApiQuery({ name: 'lng', required: true, example: '-102.0779' })
  @MobileOp('GEO-2 Address of a map pin. address is null when nothing is there.', { address: '410 W Texas Ave, Midland, TX 79701, USA', lat: 31.9973, lng: -102.0779 })
  reverse(@CurrentUser() u: AuthUser, @Query('lat') lat?: string, @Query('lng') lng?: string) { return this.s.reverse(u.id, lat, lng); }
}

@ApiTags('mobile-clock')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('mobile/v1')
export class MobileClockController {
  constructor(private readonly s: MobileClockService) {}

  @Get('clock/status')
  @MobileOp('CL-1 Clock status', { ...clock, status: 'PAUSED', pause: { id: 'uuid', reason: 'BREAK', startedAt: '2026-11-07T16:00:00.000Z' } })
  st(@CurrentUser() u: AuthUser) { return this.s.status(u.id); }

  @Post('clock/in')
  @HttpCode(200)
  @MobileOp('CL-2 Clock in', { ...clock, gpsFlag: { raised: false }, formsMissingBeforeWork: [missingForm] })
  in(@CurrentUser() u: AuthUser, @Body() d: D.ClockInDto) { return this.s.clockIn(u.id, d); }

  @Post('clock/out')
  @HttpCode(200)
  @MobileOp('CL-3 Clock out. Without lat and lng it still succeeds and raises a GPS flag.', {
    status: 'CLOCKED_OUT',
    timeEntryId: 'uuid',
    clockOut: '17:00',
    clockInAt: '2026-11-07T13:05:00.000Z',
    clockOutAt: '2026-11-07T23:00:00.000Z',
    timeZone: 'America/Chicago',
    summary: { workMinutes: 540, breakMinutes: 30, pauseMinutes: 45, totalMinutes: 585 },
    gpsFlag: { raised: false },
    formsMissing: [],
  })
  out(@CurrentUser() u: AuthUser, @Body() d: D.ClockOutDto) { return this.s.clockOut(u.id, d); }

  @Post('clock/sync')
  @HttpCode(200)
  @MobileOp('CL-4 Replay offline events', {
    results: [
      { clientRequestId: 'uuid-1', ok: true },
      { clientRequestId: 'uuid-2', ok: false, permanent: true, error: { code: 'ALREADY_PAUSED', message: 'Already paused.' } },
    ],
  })
  sync(@CurrentUser() u: AuthUser, @Body() d: D.SyncDto) { return this.s.sync(u.id, d); }

  @Post('clock/gps-explanation')
  @HttpCode(200)
  @MobileOp('CL-5 GPS explanation', { id: 'uuid', status: 'EXPLAINED' })
  ex(@CurrentUser() u: AuthUser, @Body() d: D.GpsExplanationDto) { return this.s.explain(u.id, d); }

  @Get('clock/geofence-check')
  @ApiQuery({ name: 'workOrderId', required: true, example: 'work-order-uuid' })
  @ApiQuery({ name: 'lat', required: true, example: '32.78' })
  @ApiQuery({ name: 'lng', required: true, example: '-96.8' })
  @MobileOp('CL-6 Geofence check', { withinGeofence: true, radiusFeet: 500, distanceMeters: 42, gpsRequired: true })
  gc(@CurrentUser() u: AuthUser, @Query('workOrderId') w: string, @Query('lat') lat: string, @Query('lng') lng: string) {
    return this.s.geofenceCheck(u.id, w, Number(lat), Number(lng));
  }

  @Post('clock/pause')
  @HttpCode(200)
  @MobileOp('CL-7 Pause. note is required for EQUIPMENT_ISSUE and OTHER.', { pauseId: 'uuid', startedAt: '2026-11-07T16:00:00.000Z' })
  pause(@CurrentUser() u: AuthUser, @Body() d: D.PauseDto) { return this.s.pause(u.id, d); }

  @Post('clock/resume')
  @HttpCode(200)
  @MobileOp('CL-8 Resume', { pauseId: 'uuid', endedAt: '2026-11-07T16:30:00.000Z', pauseMinutes: 30 })
  resume(@CurrentUser() u: AuthUser, @Body() d: D.ResumeDto) { return this.s.resume(u.id, d); }

  @Get('gps-flags')
  @MobileOp('GF-1 My GPS flags', {
    items: [{ id: 'uuid', type: 'OUTSIDE_GEOFENCE', event: 'CLOCK_IN', status: 'OPEN', eventAt: '2026-11-07T12:05:00.000Z', workOrder: 'WO-100' }],
  })
  flags(@CurrentUser() u: AuthUser) { return this.s.flags(u.id); }

  @Get('gps-flags/:id')
  @MobileOp('GF-2 GPS flag detail. status: OPEN, EXPLAINED (in review), MORE_INFO (the office asked: decisionNotes) or RESOLVED', {
    id: 'uuid',
    type: 'CLOCK_IN_FROM_HOME',
    event: 'CLOCK_IN',
    status: 'OPEN',
    workOrder: 'WO-100',
    customer: 'Acme',
    jobSiteName: 'Well 4',
    timeEntryId: 'uuid',
    timeEntryCode: 'TE-000421',
    eventAt: '2026-11-07T12:05:00.000Z',
    homeLocation: { lat: 32.7, lng: -96.7, address: '1 Main St' },
    jobLocation: { lat: 32.9, lng: -96.9 },
    clockLocation: { lat: 32.7, lng: -96.7 },
    distanceFromJobMeters: 1200,
    explanation: null,
    photoUrl: null,
    decisionNotes: null,
    rejectReason: null,
    timeline: [{ at: '2026-11-07T12:05:00.000Z', event: 'FLAG_RAISED', actor: 'SYSTEM' }],
  })
  flag(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.s.flag(u.id, id); }

  @Get('sync/status')
  @MobileOp('SYNC-1 Sync status, as the office sees it. syncRequested: the office asked the phone to send what it holds.', syncState)
  ss(@CurrentUser() u: AuthUser) { return this.s.syncStatus(u.id); }

  @Post('sync/report')
  @HttpCode(200)
  @MobileOp('SYNC-2 Tell the office what the phone still holds. Replaces the last report; an empty list means all is sent. Answers as SYNC-1.', syncState)
  sr(@CurrentUser() u: AuthUser, @Body() d: D.QueueReportDto) { return this.s.reportQueue(u.id, d); }
}

@ApiTags('mobile-jobs')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('mobile/v1/jobs')
export class MobileJobsController {
  constructor(private readonly s: MobileJobsService, private readonly tabs: MobileJobTabsService) {}

  @Get()
  @MobileOp('JB-1 Jobs list. :id on job routes is the assignment id.', { items: [jobCard], page: 1, pageSize: 25, total: 1 })
  list(@CurrentUser() u: AuthUser, @Query() q: D.JobsQuery) { return this.s.list(u.id, q); }

  @Get(':id')
  @MobileOp('JB-2 Job detail', {
    ...jobCard,
    notes: 'Gate code 1234',
    site: { name: 'Well 4', city: null, county: 'Midland', state: 'TX', lat: 31.99, lng: -102.07, geofenceRadiusFeet: 500, geofenceRadiusMeters: 152.4, accessNotes: 'North gate', musterPoint: 'Parking pad', siteContact: 'Pat 555-0100' },
    h2sRequired: false,
    certificationWarning: null,
    distanceFromHomeMeters: 84000,
    supervisor: { name: 'Grace Hopper', phone: '15550108888' },
    dispatchContact: { name: 'Grace Hopper', phone: '15550108888' },
    assignedAt: '2026-11-07T14:22:00.000Z',
    responseWindowMinutes: 120,
    decline: null,
    reassigned: null,
  })
  one(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.s.detail(u.id, id); }

  @Post(':id/accept')
  @HttpCode(200)
  @MobileOp('JB-3 Accept', { assignmentId: 'uuid', status: 'ACCEPTED', acceptedAt: '2026-11-07T14:22:00.000Z' })
  acc(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: D.Idem) { return this.s.accept(u.id, id, d.clientRequestId); }

  @Post(':id/decline')
  @HttpCode(200)
  @MobileOp('JB-4 Decline', { assignmentId: 'uuid', status: 'DECLINED', declinedAt: '2026-11-07T14:22:00.000Z' })
  dec(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: D.DeclineDto) { return this.s.decline(u.id, id, d); }

  @Post(':id/start')
  @HttpCode(200)
  @MobileOp('JB-9 Start the job, before or without a clock-in. Safe to send twice.', {
    assignmentId: 'uuid', workOrderId: 'uuid', workOrderCode: 'WO-100', jobStatus: 'IN_PROGRESS', formsMissingBeforeWork: [missingForm],
  })
  start(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.s.start(u.id, id); }

  @Post(':id/request-help')
  @MobileOp('JB-7 Request help or report an issue', {
    id: 'uuid', code: 'ISS-000012', workOrderCode: 'WO-100', issueType: 'SAFETY_ISSUE', note: 'Gas alarm at the wellhead', photoUrl: null, status: 'OPEN', sentAt: '2026-11-07T14:22:00.000Z',
  })
  help(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: D.RequestHelpDto) { return this.s.requestHelp(u.id, id, d); }

  @Post(':id/photos')
  @MobileOp('JB-8 Save a photo against the job. Returns it as it appears in photos[].', photo)
  photo(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: D.JobPhotoDto) { return this.s.addPhoto(u.id, id, d); }

  @Get(':id/notes')
  @MobileOp('JB-10 Notes on the job, newest first. Anyone on the job wrote them.', { items: [jobNote] })
  notes(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.s.notes(u.id, id); }

  @Post(':id/notes')
  @MobileOp('JB-11 Save a note on the job, also before a clock-in. Returns the note.', jobNote)
  addNote(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: D.EntryNoteDto) { return this.s.addNote(u.id, id, d); }

  @Get(':id/forms')
  @MobileOp('JB-12 Documents tab: every form of the job with where it stands', {
    required: 2, submitted: 1, missing: 1, canStart: true,
    items: [{ formId: 'uuid', title: 'Job Safety Analysis', required: true, stage: 'BEFORE_WORK', state: 'DRAFT', submissionId: 'uuid', mine: true, submittedAt: null, submittedBy: null, lastEditedAt: '2026-11-07T14:22:00.000Z', returnReason: null }],
    requests: [{ id: 'uuid', code: 'AFR-M-100', formRequested: 'Hot Work Permit', urgency: 'MEDIUM', status: 'PENDING', createdAt: '2026-11-07T14:22:00.000Z' }],
  })
  forms(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.tabs.forms(u.id, id); }

  @Get(':id/equipment')
  @MobileOp('JB-13 Equipment tab: the truck and items on the job, each with the fleet’s answer', {
    items: [{ code: 'GM-0001', kind: 'ITEM', name: 'Gas monitor', type: 'GAS MONITOR', serial: 'SN-1001', calibration: 'EXPIRED', calibrationDueOn: '2026-11-01', state: 'NEEDS_ATTENTION', problems: ['The calibration of GM-0001 is overdue.'] }],
  })
  equipment(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.tabs.equipment(u.id, id); }

  @Get(':id/time')
  @MobileOp('JB-14 Time tab: this technician’s time on the job, newest first', {
    timeZone: 'America/Chicago',
    totals: { hoursWorked: 8.5, totalMinutes: 540, billableMinutes: 510, nonBillableMinutes: 30 },
    items: [{ id: 'uuid', code: 'TE-000421', workDate: '2026-11-07', clockIn: '07:05', clockOut: '16:05', clockInAt: '2026-11-07T13:05:00.000Z', clockOutAt: '2026-11-07T22:05:00.000Z', inProgress: false, hours: 8.5, category: 'REGULAR', status: 'PENDING', locked: false, gpsFlagged: false, editRequestStatus: null }],
  })
  time(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.tabs.time(u.id, id); }

  @Put(':id/travel')
  @MobileOp('JB-15 Miles driven and extra costs of this technician for the job', { mileage: 42.5, mileageUnit: 'MI', extraCosts: [{ item: 'Parking', amount: 25.5 }], extraCostsTotal: 25.5 })
  travel(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: D.JobTravelDto) { return this.s.saveTravel(u.id, id, d); }

  @Get(':id/closeout')
  @MobileOp('CO-1 Closeout summary', {
    workOrderCode: 'WO-100',
    status: 'NOT_SUBMITTED',
    customer: 'Acme',
    location: 'Well 4',
    jobDate: '2026-11-07',
    assignedTech: 'Ada Lovelace',
    hoursWorked: 7.25,
    totalMinutes: 512,
    billableMinutes: 435,
    nonBillableMinutes: 77,
    truck: 'TRK-42',
    jobTruck: 'DHS-1025',
    mileage: 42.5,
    mileageUnit: 'MI',
    extraCosts: [{ item: 'Parking', amount: 25.5 }],
    extraCostsTotal: 25.5,
    purchaseOrder: { code: 'PO-2026-0847', amount: 1240 },
    purchaseOrders: [{ code: 'PO-2026-0847', amount: 1240 }],
    salesTicket: { id: 'uuid', code: 'ST-100', status: 'SUBMITTED', amount: 850, verifiedBy: 'Ada Lovelace', verifiedAt: '2026-11-07T22:47:00.000Z' },
    formsRequired: 3,
    formsSubmitted: 2,
    photoCount: 5,
    signatureCount: 2,
    formsMissing: ['JSA'],
    flaggedItems: [{ code: 'FORM_MISSING', message: 'JSA not submitted' }],
    canSubmit: false,
  })
  co(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.s.closeout(u.id, id); }

  @Post(':id/closeout')
  @HttpCode(200)
  @MobileOp('CO-2 Submit closeout', { id: 'review-uuid', status: 'SUBMITTED' })
  sub(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: D.CloseoutDto) { return this.s.submitCloseout(u.id, id, d); }

  @Get(':id/closeout/status')
  @MobileOp('CO-3 Closeout status', {
    status: 'NEEDS_REVIEW', workOrderCode: 'WO-100', decisionNote: 'Add the pressure readings.', flaggedItems: [{ code: 'HOURS_VARIANCE', message: 'Hours variance: 7.0 H worked vs 8.0 H on ticket (+1.0 H)' }], submittedAt: '2026-11-07T22:50:00.000Z', submittedBy: 'Ada Lovelace',
    notes: 'Job complete.', onHold: false, decidedAt: '2026-11-08T14:00:00.000Z', decidedBy: 'Grace Hopper',
  })
  cos(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.s.closeoutStatus(u.id, id); }

  @Get(':id/sales-ticket')
  @MobileOp('ST-3 The sales ticket with its lines and, when it was returned, what to correct. 404 before there is one.', {
    id: 'uuid', code: 'ST-M-100', status: 'RETURNED', workOrderCode: 'WO-100', customer: 'Acme', lineItems: [{ item: 'Technician labor', hours: 8, rate: 95, amount: 760 }], notes: null, amount: 760,
    verifiedBy: 'Ada Lovelace', verifiedAt: '2026-11-07T22:47:00.000Z', canCorrect: true,
    officeLines: [{ kind: 'DISCOUNT', label: 'Discount', amount: -50, reason: 'Agreed with the customer', by: 'Grace Hopper', at: '2026-11-08T13:50:00.000Z' }], total: 710, version: 1,
    returned: { at: '2026-11-08T14:00:00.000Z', by: 'Grace Hopper', note: 'Hours do not match', dueBackBy: null, corrections: [{ field: 'LINE', issue: 'Technician labor', expected: '7 hours' }] },
  })
  ticket(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.s.ticket(u.id, id); }

  @Post(':id/sales-ticket')
  @MobileOp('ST-1 Create sales ticket', { id: 'uuid', code: 'ST-M-100', status: 'SUBMITTED', amount: 760, verifiedBy: 'Ada Lovelace', verifiedAt: '2026-11-07T22:47:00.000Z' })
  st(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: D.SalesTicketDto) { return this.s.createTicket(u.id, id, d); }

  @Put(':id/sales-ticket')
  @MobileOp('ST-2 Correct sales ticket. Same body and response as create.', { id: 'uuid', code: 'ST-M-100', status: 'SUBMITTED', amount: 760, verifiedBy: 'Ada Lovelace', verifiedAt: '2026-11-07T22:47:00.000Z' })
  st2(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: D.SalesTicketDto) { return this.s.correctTicket(u.id, id, d); }
}

@ApiTags('mobile-forms')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('mobile/v1')
export class MobileFormsController {
  constructor(private readonly s: MobileFormsService) {}

  @Get('forms')
  @MobileOp('FM-1 Forms list', {
    activeJob: { assignmentId: 'uuid', workOrderId: 'uuid', workOrderCode: 'WO-100', title: 'Tubing inspection', location: 'Well 4' },
    progress: { required: 3, submitted: 2, drafts: 2 },
    items: [{ formId: 'uuid', code: 'JSA', title: 'Job Safety Analysis', description: 'Hazard assessment for the work order', version: 'V1.0', required: true, stage: 'BEFORE_WORK', workOrderId: 'uuid', workOrderCode: 'WO-100', state: 'NOT_STARTED', submissionId: null }],
  })
  list(@CurrentUser() u: AuthUser, @Query() q: D.FormsQuery) { return this.s.list(u.id, q); }

  @Get('forms/corrections')
  @MobileOp('FM-6 Returned forms, as a list of corrections. id is the submissionId.', {
    items: [{ id: 'uuid', code: 'SFS-M-100', formTitle: 'Job Safety Analysis', workOrderId: 'uuid', customerName: 'Acme', issueFlagged: 'Name the hazard', instruction: 'Correct the form and send it again.', status: 'OPEN', createdAt: '2026-11-07T18:00:00.000Z', submissionId: 'uuid', formId: 'uuid', round: 1, workOrderCode: 'WO-100', submittedAt: '2026-11-07T18:00:00.000Z', submittedBy: 'Ada Lovelace', returnedBy: 'Grace Hopper', sectionsToCorrect: [{ key: 'hazards', title: 'Hazards' }], values: { hazard: '' }, keptFiles: [], draft: { values: { hazard: 'H2S' }, keptFiles: [], note: null, savedAt: '2026-11-07T21:00:00.000Z' } }],
  })
  cor(@CurrentUser() u: AuthUser) { return this.s.corrections(u.id); }

  @Put('forms/corrections/:id/draft')
  @MobileOp('FM-10 Save a correction without sending it. GET /forms/corrections gives it back as draft.', { id: 'uuid', status: 'DRAFT', savedAt: '2026-11-07T21:00:00.000Z' })
  keep(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: D.CorrectionDraftDto) { return this.s.saveCorrection(u.id, id, d); }

  @Post('forms/corrections/:id/resubmit')
  @HttpCode(200)
  @MobileOp('FM-7 Send a returned form again. Answers left out stay as they were.', { id: 'uuid', code: 'SFS-M-100', resubmissionCode: 'SFS-M-100-R1', workOrderCode: 'WO-100', status: 'RESUBMITTED', submittedAt: '2026-11-07T21:10:00.000Z', review: { state: 'WAITING', round: 2, reason: null, decidedAt: null, decidedBy: null } })
  re(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: D.CorrectionResubmitDto) { return this.s.resubmit(u.id, id, d); }

  @Get('forms/submissions/:id')
  @MobileOp('FM-5 Submission detail', {
    submissionId: 'uuid',
    code: 'SFS-M-100',
    status: 'SUBMITTED',
    form: { id: 'uuid', title: 'Job Safety Analysis', definition: {} },
    workOrderId: 'uuid', workOrderCode: 'WO-100', customerName: 'Acme', location: 'Well 4', submittedBy: 'Ada Lovelace', signatureUrl: null,
    sections: [{ key: 'hazards', title: 'Hazards', state: 'NEEDS_CORRECTION' }],
    rounds: [{ round: 1, sentAt: '2026-11-07T18:00:00.000Z', decisions: [{ decision: 'RETURNED', reason: 'Name the hazard', sections: ['hazards'], decidedBy: 'Grace Hopper', decidedAt: '2026-11-07T20:00:00.000Z' }] }],
    values: { hazard: 'H2S' },
    meta: { employee: 'Ada Lovelace', hasSignature: false, capturedAt: '2026-11-07T18:00:00.000Z', gps: { lat: 32.78, lng: -96.8 }, source: 'MOBILE' },
    submittedAt: '2026-11-07T18:00:00.000Z',
    review: { state: 'RETURNED', round: 1, reason: 'Name the hazard', decidedAt: '2026-11-07T20:00:00.000Z', decidedBy: 'Grace Hopper' },
    keptFiles: [],
  })
  sub(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.s.submission(u.id, id); }

  @Delete('forms/submissions/:id')
  @MobileOp('FM-9 Discard a saved draft. Only a draft: 409 for a form that was sent.', { submissionId: 'uuid', discarded: true })
  drop(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.s.discardDraft(u.id, id); }

  @Post('forms/submissions/:id/resubmit')
  @HttpCode(200)
  @MobileOp('FM-8 Send a returned form again', {
    submissionId: 'uuid', code: 'SFS-M-100', status: 'SUBMITTED', formVersion: 'V1.0', resubmissionCode: 'SFS-M-100-R1',
    review: { state: 'WAITING', round: 2, reason: null, decidedAt: null, decidedBy: null },
  })
  again(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: D.FormResubmitDto) { return this.s.sendAgain(u.id, id, d); }

  @Get('forms/templates/:id')
  @MobileOp('FM-2 alias. The canonical path is GET /mobile/v1/forms/{formId}/template.', {
    formId: 'uuid',
    code: 'JSA',
    title: 'Job Safety Analysis',
    version: 3,
    fieldTypes: ['TEXT', 'NUMBER', 'DATE', 'TIME', 'CHECKBOX', 'SINGLE_CHOICE', 'MULTIPLE_CHOICES', 'DROPDOWN', 'GPS', 'PHOTO', 'SIGNATURE'],
    definition: { schemaVersion: 1, sections: [{ id: 'job', title: 'Job details', fields: [{ key: 'site', type: 'TEXT', label: 'Site', required: true }] }] },
  })
  tplAlias(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.s.template(u.id, id); }

  @Get('forms/:formId/template')
  @MobileOp('FM-2 Form template. formId may be the id or the form code.', {
    formId: 'uuid',
    code: 'JSA',
    title: 'Job Safety Analysis',
    version: 3,
    fieldTypes: ['TEXT', 'NUMBER', 'DATE', 'TIME', 'CHECKBOX', 'SINGLE_CHOICE', 'MULTIPLE_CHOICES', 'DROPDOWN', 'GPS', 'PHOTO', 'SIGNATURE'],
    definition: { schemaVersion: 1, sections: [{ id: 'job', title: 'Job details', fields: [{ key: 'site', type: 'TEXT', label: 'Site', required: true }] }] },
  })
  tpl(@CurrentUser() u: AuthUser, @Param('formId') id: string) { return this.s.template(u.id, id); }

  @Put('forms/:formId/draft')
  @MobileOp('FM-3 Save draft', { submissionId: 'uuid', code: 'SFS-M-100', status: 'DRAFT', formVersion: 'V1.0', title: 'Job Safety Analysis', workOrderCode: 'WO-100', submittedAt: null, submittedBy: 'Ada Lovelace', savedAt: '2026-11-07T17:40:00.000Z' })
  draft(@CurrentUser() u: AuthUser, @Param('formId') id: string, @Body() d: D.FormSubmitDto) { return this.s.saveDraft(u.id, id, d); }

  @Post('forms/:formId/submissions')
  @MobileOp('FM-4 Submit form. Same body as the draft. status is SUBMITTED.', { submissionId: 'uuid', code: 'SFS-M-100', status: 'SUBMITTED', formVersion: 'V1.0', title: 'Job Safety Analysis', workOrderCode: 'WO-100', submittedAt: '2026-11-07T18:00:00.000Z', submittedBy: 'Ada Lovelace', savedAt: '2026-11-07T18:00:00.000Z' })
  submit(@CurrentUser() u: AuthUser, @Param('formId') id: string, @Body() d: D.FormSubmitDto) { return this.s.submit(u.id, id, d); }

  @Post('additional-form-requests')
  @MobileOp('SC-1 Request additional form (scope change). Send formId (id or code) or formType.', { id: 'uuid', code: 'AFR-M-100', formRequested: 'Job Safety Analysis', status: 'PENDING' })
  c(@CurrentUser() u: AuthUser, @Body() d: D.AdditionalFormDto) { return this.s.createAdditional(u.id, d); }

  @Get('additional-form-requests')
  @MobileOp('SC-2 My additional form requests', {
    items: [{ id: 'uuid', code: 'AFR-M-100', workOrderId: 'uuid', workOrderCode: 'WO-000123', formRequested: 'Confined space', urgency: 'HIGH', workStopped: false, status: 'PENDING', createdAt: '2026-11-07T18:00:00.000Z' }],
  })
  l(@CurrentUser() u: AuthUser) { return this.s.listAdditional(u.id); }

  @Get('additional-form-requests/:id')
  @MobileOp('SC-5 One request with its steps, questions, decision and form', {
    id: 'uuid', code: 'AFR-M-100', formRequested: 'Confined Space Permit', urgency: 'HIGH', workStopped: true, status: 'FORM_ADDED', createdAt: '2026-11-07T18:00:00.000Z',
    assignmentId: 'uuid', workOrderId: 'uuid', workOrderCode: 'WO-000123', customer: 'Atlas Energy Services', location: 'Pad 14', jobType: 'ROUTINE MAINTENANCE',
    requestReason: 'Confined space entry required', scopeChangeDescription: 'Customer added a vessel', reason: 'Customer added a vessel', reviewer: 'G. HOPPER',
    attachments: [{ kind: 'PHOTO', url: 'https://…/scope.jpg', at: '2026-11-07T18:00:00.000Z' }],
    questions: [{ text: 'Which vessel?', by: 'G. HOPPER', at: '2026-11-07T18:10:00.000Z', answer: { text: 'The west one', at: '2026-11-07T18:20:00.000Z', attachmentUrl: null } }],
    decision: { result: 'APPROVED', by: 'G. HOPPER', at: '2026-11-07T18:30:00.000Z', note: null },
    steps: [
      { key: 'SUBMITTED', state: 'DONE', at: '2026-11-07T18:00:00.000Z' },
      { key: 'RECEIVED', state: 'DONE', at: '2026-11-07T18:00:00.000Z' },
      { key: 'REVIEW', state: 'DONE', at: '2026-11-07T18:30:00.000Z' },
      { key: 'FORM_ADDED', state: 'DONE', at: '2026-11-07T18:30:00.000Z' },
    ],
    timeline: [{ when: '2026-11-07T18:00:00.000Z', text: 'Requested by Ada Lovelace — WORK STOPPED: Confined space entry required' }],
    newFormAvailable: true,
    form: { formId: 'uuid', title: 'Confined Space Permit', required: true, stage: 'BEFORE_WORK', blocksWork: true, state: 'NOT_FILED' },
    jobForms: { required: 5, submitted: 4 },
  })
  g(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.s.getAdditional(u.id, id); }

  @Post('additional-form-requests/:id/respond')
  @HttpCode(200)
  @MobileOp('SC-4 Reply to more-info request', { id: 'uuid', status: 'PENDING' })
  r(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: D.AdditionalFormRespondDto) { return this.s.respondAdditional(u.id, id, d); }
}

@ApiTags('mobile-time')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('mobile/v1')
export class MobileTimeController {
  constructor(private readonly s: MobileTimeService) {}

  @Get('pay-cycles')
  @MobileOp('TS-1 Pay cycles', {
    items: [{ id: 'uuid', label: 'Nov 1-14', code: '2026-22', startDate: '2026-11-01', endDate: '2026-11-14', status: 'OPEN', state: 'OPEN' }],
  })
  pc(@CurrentUser() u: AuthUser) { return this.s.payCycles(u.id); }

  @Get('timesheet')
  @MobileOp('TS-2 Timesheet', {
    from: '2026-11-01',
    to: '2026-11-07',
    totals: { regularHours: 40, overtimeHours: 2, nonBillableHours: 1, sickHours: 0, ptoHours: 8, totalHours: 43 },
    payCycle: {
      id: 'uuid', code: '2026-22', startDate: '2026-11-01', endDate: '2026-11-14', state: 'OPEN',
      totals: { regularHours: 40, overtimeHours: 2, nonBillableHours: 1, sickHours: 0, ptoHours: 8, totalHours: 43 },
      weeks: [{ week: 1, from: '2026-11-01', to: '2026-11-07', hours: 43 }, { week: 2, from: '2026-11-08', to: '2026-11-14', hours: 0 }],
      days: [{ date: '2026-11-01', hours: 0 }, { date: '2026-11-02', hours: 8.5 }],
    },
    openEditRequests: { count: 1, items: [{ id: 'uuid', timeEntryId: 'uuid', workDate: '2026-11-07', status: 'PENDING' }] },
    timeZone: 'America/Chicago',
    items: [{ id: 'uuid', code: 'TE-000421', workDate: '2026-11-07', clockIn: '07:05', clockOut: '17:00', clockInAt: '2026-11-07T13:05:00.000Z', clockOutAt: '2026-11-07T23:00:00.000Z', inProgress: false, hours: 8.5, category: 'REGULAR', billable: true, nonBillableReason: null, title: 'Tubing inspection', workOrderCode: 'WO-100', customerName: 'Acme', status: 'PENDING', locked: false, gpsFlagged: false, editRequestStatus: null, editRequestId: null }],
  })
  ts(@CurrentUser() u: AuthUser, @Query() q: D.TimesheetQuery) { return this.s.timesheet(u.id, q); }

  @Get('timesheet/edit-reasons')
  @MobileOp('TS-8 Edit reason codes', {
    items: [
      { code: 'FORGOT_CLOCK_IN', label: 'Forgot to clock in' },
      { code: 'FORGOT_CLOCK_OUT', label: 'Forgot to clock out' },
      { code: 'WRONG_JOB', label: 'Clocked in to wrong job' },
      { code: 'GPS_ISSUE', label: 'GPS or connectivity issue' },
      { code: 'DEVICE_ISSUE', label: 'Device problem' },
      { code: 'OTHER', label: 'Other' },
    ],
  })
  er(@CurrentUser() u: AuthUser) { return this.s.editReasons(u.id); }

  @Get('timesheet/entries/:id')
  @MobileOp('TS-3 Entry detail', {
    id: 'uuid',
    code: 'TE-000421',
    workDate: '2026-11-07',
    clockIn: '07:05',
    clockOut: '17:00',
    clockInAt: '2026-11-07T13:05:00.000Z',
    clockOutAt: '2026-11-07T23:00:00.000Z',
    timeZone: 'America/Chicago',
    inProgress: false,
    title: 'Tubing inspection',
    category: 'REGULAR',
    status: 'PENDING',
    locked: false,
    workOrderCode: 'WO-100',
    customerName: 'Acme',
    jobLocation: 'Well 4',
    jobCounty: 'Loving',
    jobState: 'TX',
    submittedAt: '2026-11-07T23:00:00.000Z',
    approvedAt: null,
    approvedBy: null,
    editRequest: null,
    hours: 8.5,
    billableMinutes: 510,
    billableBreakdown: [{ category: 'REGULAR', minutes: 450 }, { category: 'TRAVEL', minutes: 60 }],
    nonBillableMinutes: 0,
    nonBillableReason: null,
    gpsRecord: { flagged: false, label: 'CLEAR', clockIn: { lat: 32.78, lng: -96.8, distanceMi: 0.2, onSite: true }, clockOut: { lat: 32.78, lng: -96.8, distanceMi: 0.2, onSite: true }, job: { lat: 32.79, lng: -96.81 }, travelHours: 1, travelMinutes: 60, travelDistanceMi: 8.1, trackingActive: true },
    pauses: [{ id: 'uuid', reason: 'BREAK', note: 'Lunch', startedAt: '2026-11-07T16:00:00.000Z', endedAt: '2026-11-07T16:30:00.000Z', minutes: 30 }],
    activity: [{ at: '2026-11-07T12:05:00.000Z', what: 'Clocked in (mobile)', actor: 'Ada Lovelace' }],
    notes: [{ id: 'n-1', text: 'Waited on crane', at: '2026-11-07T18:00:00.000Z', by: 'EMPLOYEE' }],
  })
  en(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.s.entryDetail(u.id, id); }

  @Post('timesheet/entries/:id/notes')
  @MobileOp('TS-9 Add a note. Earlier notes are kept.', { id: 'n-uuid', text: 'Waited on crane', at: '2026-11-07T18:00:00.000Z', by: 'EMPLOYEE' })
  addNote(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: D.EntryNoteDto) { return this.s.addNote(u.id, id, d); }

  @Put('timesheet/entries/:id/notes')
  @MobileOp('TS-7 Replace the note this route saved. Use POST to add to the history.', { saved: true })
  nt(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: D.EntryNotesDto) { return this.s.saveNote(u.id, id, d); }

  @Post('time-edit-requests')
  @MobileOp('TS-4 Request time edit', { id: 'uuid', status: 'PENDING' })
  ce(@CurrentUser() u: AuthUser, @Body() d: D.EditRequestDto) { return this.s.createEdit(u.id, d); }

  @Post('time-edit-requests/preview')
  @HttpCode(200)
  @MobileOp('TS-11 Compare the entry with the asked times. Nothing is saved.', {
    original: { clockIn: '07:05', clockOut: '17:00', hours: 9.42 },
    requested: { clockIn: '07:00', clockOut: '17:00', hours: 9.5 },
    deltaHours: 0.08,
    deltaLabel: '+0.08h',
  })
  cp(@CurrentUser() u: AuthUser, @Body() d: D.EditPreviewDto) { return this.s.previewEdit(u.id, d); }

  @Get('time-edit-requests')
  @MobileOp('TS-5 My edit requests', {
    items: [{ id: 'uuid', timeEntryId: 'uuid', timeEntryCode: 'TE-000421', workDate: '2026-11-07', status: 'NEEDS_CLARIFICATION', workOrderCode: 'WO-100', customerName: 'Acme', title: 'Tubing inspection', originalClockIn: '07:05', originalClockOut: '17:00', originalHours: 9.92, requestedClockIn: '07:00', requestedClockOut: null, requestedHours: 10, timeZone: 'America/Chicago', deltaLabel: '+0.08h', reason: 'Forgot to clock in: radio was dead', gpsStatus: 'VERIFIED', adminNote: 'What time did you arrive?', needsClarification: true, question: { at: '2026-11-07T20:00:00.000Z', from: 'OFFICE', name: 'Mike Johnson', text: 'What time did you arrive?' }, messages: [{ at: '2026-11-07T20:00:00.000Z', from: 'OFFICE', name: 'Mike Johnson', text: 'What time did you arrive?' }], decision: null, reviewerName: 'Mike Johnson', createdAt: '2026-11-07T19:00:00.000Z' }],
  })
  le(@CurrentUser() u: AuthUser) { return this.s.listEdits(u.id); }

  @Get('time-edit-requests/:id')
  @MobileOp('TS-10 One edit request with its timeline', { id: 'uuid', timeEntryId: 'uuid', timeEntryCode: 'TE-000421', workDate: '2026-11-07', status: 'NEEDS_CLARIFICATION', workOrderCode: 'WO-100', customerName: 'Acme', title: 'Tubing inspection', originalClockIn: '07:05', originalClockOut: '17:00', originalHours: 9.92, requestedClockIn: '07:00', requestedClockOut: null, requestedHours: 10, timeZone: 'America/Chicago', deltaLabel: '+0.08h', reason: 'Forgot to clock in: radio was dead', gpsStatus: 'VERIFIED', adminNote: 'What time did you arrive?', needsClarification: true, question: { at: '2026-11-07T20:00:00.000Z', from: 'OFFICE', name: 'Mike Johnson', text: 'What time did you arrive?' }, messages: [{ at: '2026-11-07T20:00:00.000Z', from: 'OFFICE', name: 'Mike Johnson', text: 'What time did you arrive?' }], decision: null, reviewerName: 'Mike Johnson', createdAt: '2026-11-07T19:00:00.000Z',
    timeline: [
      { at: '2026-11-07T19:00:00.000Z', event: 'SUBMITTED', by: 'Ada Lovelace' },
      { at: '2026-11-07T20:00:00.000Z', event: 'QUESTION', by: 'Mike Johnson' },
      { at: null, event: 'WAITING_FOR_YOU', by: null },
    ],
  })
  ge(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.s.editDetail(u.id, id); }

  @Post('time-edit-requests/:id/respond')
  @HttpCode(200)
  @MobileOp('TS-6 Reply to clarification', { id: 'uuid', status: 'PENDING' })
  re(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: D.EditRespondDto) { return this.s.respondEdit(u.id, id, d); }

  @Get('time-off/balances')
  @MobileOp('TO-1 Balances', {
    PTO: { balance: 40, annual: 80, used: 24, scheduled: 16 },
    SICK: { balance: 16, annual: 40, used: 8 },
    HOLIDAY: { balance: 8, observed: 8, taken: 0 },
  })
  b(@CurrentUser() u: AuthUser) { return this.s.balances(u.id); }

  @Get('time-off')
  @MobileOp('TO-2 My requests', {
    items: [{ id: 'uuid', type: 'PTO', status: 'PENDING', startDate: '2026-11-20', endDate: '2026-11-21', dayCount: 2, hoursRequested: 16, partialDay: false, partDayDetail: null, balanceAfter: 24, reason: 'Family', signatureUrl: 'https://…/signature.png', adminNote: null, decidedAt: null, decidedBy: null, requestedAt: '2026-11-07T19:00:00.000Z' }],
  })
  lo(@CurrentUser() u: AuthUser) { return this.s.listOff(u.id); }

  @Get('time-off/:id')
  @MobileOp('TO-6 One request with its timeline', { id: 'uuid', type: 'PTO', status: 'PENDING', startDate: '2026-11-20', endDate: '2026-11-21', dayCount: 2, hoursRequested: 16, partialDay: false, partDayDetail: null, balanceAfter: 24, reason: 'Family', signatureUrl: 'https://…/signature.png', adminNote: null, decidedAt: null, decidedBy: null, requestedAt: '2026-11-07T19:00:00.000Z',
    timeline: [{ at: '2026-11-07T19:00:00.000Z', event: 'SUBMITTED', by: 'Ada Lovelace' }, { at: null, event: 'PENDING_APPROVAL', by: null }],
  })
  go(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.s.offDetail(u.id, id); }

  @Post('time-off/preview')
  @HttpCode(200)
  @MobileOp('TO-3 Preview', { dayCount: 2, hoursRequested: 16, balanceBefore: 40, balanceAfter: 24, sufficient: true })
  pv(@CurrentUser() u: AuthUser, @Body() d: D.TimeOffPreviewDto) { return this.s.preview(u.id, d); }

  @Post('time-off')
  @MobileOp('TO-4 Request time off', { id: 'uuid', status: 'PENDING' })
  co(@CurrentUser() u: AuthUser, @Body() d: D.TimeOffCreateDto) { return this.s.createOff(u.id, d); }

  @Post('time-off/:id/cancel')
  @HttpCode(200)
  @MobileOp('TO-5 Cancel pending request', { id: 'uuid', cancelled: true })
  ca(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.s.cancelOff(u.id, id); }
}

@ApiTags('mobile-notifications')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('mobile/v1/notifications')
export class MobileNotificationsController {
  constructor(private readonly s: MobileNotificationsService) {}

  @Get()
  @MobileOp('NT-1 List', {
    items: [{ id: 'uuid', type: 'NEW_JOB_ASSIGNED', title: 'New job assigned', body: 'WO-100 needs your response.', actionLabel: 'Respond', reference: { type: 'JOB', id: 'assignment-uuid' }, requiresAction: true, resolved: false, read: false, createdAt: '2026-11-07T14:00:00.000Z' }],
    page: 1,
    pageSize: 25,
    total: 1,
    unreadCount: 1,
  })
  list(@CurrentUser() u: AuthUser, @Query() q: D.NotificationsQuery) { return this.s.list(u.id, q); }

  @Get('unread-count')
  @MobileOp('NT-2 Unread count', { unreadCount: 3, actionRequiredCount: 1 })
  uc(@CurrentUser() u: AuthUser) { return this.s.unreadCount(u.id); }

  @Post('read-all')
  @HttpCode(200)
  @MobileOp('NT-4 Mark all read', { updated: 3 })
  all(@CurrentUser() u: AuthUser) { return this.s.markAllRead(u.id); }

  @Post(':id/read')
  @HttpCode(200)
  @MobileOp('NT-3 Mark read', { id: 'uuid', read: true })
  one(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.s.markRead(u.id, id); }
}
