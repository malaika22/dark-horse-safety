import { BadRequestException, Body, Controller, Get, Param, Post, Query, UseGuards, UseInterceptors, UsePipes } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { AdminGuard, isAdmin, ManagerGuard } from '../../auth/guards/admin.guard';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { SafetyOpsService } from './safety-ops.service';
import { SafetyRecordsService, safetyObservations, type IncidentReportBody } from './safety-records.service';
import { ReportScheduleService } from './report-schedule.service';
import { ReportsHubService } from './reports-hub.service';
import { SafetyInputPipe } from './safety-input.pipe';
import { SafetySaveInterceptor } from './safety-save.interceptor';
import { filingOnRecord, sentOnRecord } from '../../forms/filing-facts';
import { PrismaService } from '../../prisma/prisma.service';
import { actorLabel } from './safety-input';
import { JsaDetailsService } from './jsa-details';
import { BbsDetailsService } from './bbs-details';
import { FiledFormsService } from './filed-forms';
import { FiledFormsQueryDto } from './filed-forms.dto';
import { clientDocument, clientPermit } from './form-filings';
import type { PermitRecord } from './permits.data';
import type { CorrectiveAction } from './safety-ops.data';
import { appPermits, liveDashboard, oshaFacts } from './safety-live.sync';
import { recordPages } from '../../fleet/common/record-pages';

@ApiTags('safety-records')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@UseInterceptors(SafetySaveInterceptor)
@UsePipes(SafetyInputPipe)
@Controller('safety')
export class SafetyRecordsController {
  constructor(
    private readonly service: SafetyRecordsService,
    private readonly ops: SafetyOpsService,
    private readonly hub: ReportsHubService,
    private readonly schedules: ReportScheduleService,
    private readonly prisma: PrismaService,
    private readonly jsa: JsaDetailsService,
    private readonly bbsDetails: BbsDetailsService,
    private readonly forms: FiledFormsService,
  ) {}

  /** An action with its owner's employee page: the user picked here, or the name the client's incident form gives. */
  private async ownedAction(row: CorrectiveAction) {
    const employee = row.ownerId ? await this.prisma.employee.findFirst({ where: { userId: row.ownerId, archivedAt: null }, select: { id: true } }) : null;
    const { people } = await recordPages(this.prisma, { people: row.ownerId ? [] : [row.ownerName] });
    return { ...row, ownerHref: employee ? `/hr/employees/${employee.id}` : (people[row.ownerName ?? ''] ?? null) };
  }

  /** The signed-in user as the safety screens show people ("R. CRAWFORD"). */
  private async actor(user: AuthUser) {
    const row = await this.prisma.user.findUnique({ where: { id: user.id }, select: { firstName: true, lastName: true } });
    return actorLabel(row?.firstName, row?.lastName, user.email);
  }

  /** The signed-in user's id (second-person checks) and name (history). */
  private async who(user: AuthUser) {
    return { id: user.id, name: await this.actor(user) };
  }

  /** An app user picked as a corrective action's owner, by id. */
  private async ownerById(id?: string) {
    const row = id ? await this.prisma.user.findUnique({ where: { id }, select: { id: true, firstName: true, lastName: true, email: true } }) : null;
    if (!row) throw new BadRequestException('Pick the owner from the list of users.');
    return { id: row.id, name: actorLabel(row.firstName, row.lastName, row.email) };
  }

  @Get('reports-hub')
  reportsHub(@Query() query: Record<string, string | undefined>) {
    return { data: this.hub.hub(query) };
  }

  @Get('reports-hub/runs')
  reportRuns(@Query() query: Record<string, string | undefined>) {
    return { data: this.hub.runs(query) };
  }

  @Get('reports-hub/runs/:id')
  reportRun(@Param('id') id: string) {
    return { data: this.hub.run(id) };
  }

  @UseGuards(ManagerGuard)
  @Post('reports-hub/custom')
  async saveCustomReport(
    @CurrentUser() user: AuthUser,
    @Body() body: { name?: string; category?: string; base?: string; columns?: string[]; filters?: string[]; access?: string },
  ) {
    return { data: this.hub.saveCustom(body, await this.actor(user)) };
  }

  @Get('reports-hub/:id')
  hubReport(@Param('id') id: string, @Query('scope') scope?: string) {
    return { data: this.hub.report(id, scope) };
  }

  @Post('reports-hub/:id/run')
  async runHubReport(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return { data: this.hub.generate(id, await this.actor(user)) };
  }

  @UseGuards(ManagerGuard)
  @Post('reports-hub/:id/schedule')
  async scheduleHubReport(@Param('id') id: string, @Body() body: { recipients?: string[]; cadence?: string; format?: string; paused?: boolean }) {
    return { data: await this.schedules.plan(this.hub.schedule(id, body)) };
  }

  @Get('filed-forms')
  @ApiOperation({ summary: 'Every filed safety form as one list: JSAs, permits, compliance documents and other forms from the app' })
  filedForms(@Query() query: FiledFormsQueryDto) {
    return this.forms.list(query);
  }

  @Get('filed-forms/export')
  @ApiOperation({ summary: 'The same list with its filters, as a CSV file' })
  exportFiledForms(@Query() query: FiledFormsQueryDto) {
    return this.forms.export(query);
  }

  @UseGuards(ManagerGuard)
  @Post('permits')
  async createPermit(@Body() body: { type?: 'JSA' | 'PTW' }, @CurrentUser() user: AuthUser) {
    if (body.type && !['JSA', 'PTW'].includes(body.type)) throw new BadRequestException('Type must be JSA or PTW.');
    return { data: this.ops.createPermit(body.type || 'JSA', await this.actor(user), await appPermits(this.prisma)) };
  }

  /** The app's forms as they are now, and the client's with this number. */
  private async permitForms(id: string) {
    const [forms, client] = await Promise.all([appPermits(this.prisma), clientPermit(this.prisma, id)]);
    return client ? [...forms, client] : forms;
  }

  /** The permit endpoints answer with the JSA's form details (supp_jsa_details), read when it is opened. */
  private async shownPermit<T extends PermitRecord>(row: T) {
    const [shown, links, sent] = await Promise.all([
      this.jsa.enrich(row),
      recordPages(this.prisma, { job: row.wo, customer: row.customer }),
      row.source === 'handoff' ? filingOnRecord(this.prisma, row.id, row.dateOn) : null,
    ]);
    const { time, place } = sent ?? {};
    return {
      ...shown,
      ...(time && !shown.submittedWhen.includes(time) ? { submittedWhen: `${shown.submittedWhen} · ${time}` } : {}),
      gps: shown.gps || (place ? `${place.lat}, ${place.lng}` : undefined),
      links,
    };
  }

  @Get('permits/:id')
  async permit(@Param('id') id: string) {
    return { data: await this.shownPermit(this.ops.permit(id, await this.permitForms(id))) };
  }

  @UseGuards(ManagerGuard)
  @Post('permits/:id/approve')
  async approvePermit(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return { data: await this.shownPermit(this.ops.approvePermit(id, await this.actor(user), await this.permitForms(id))) };
  }

  @UseGuards(ManagerGuard)
  @Post('permits/:id/reject')
  async rejectPermit(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() body: { reason?: string }) {
    return { data: await this.shownPermit(this.ops.rejectPermit(id, body.reason ?? '', await this.actor(user), await this.permitForms(id))) };
  }

  @UseGuards(ManagerGuard)
  @Post('permits/:id/return')
  async returnPermit(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() body: { reason?: string }) {
    return { data: await this.shownPermit(this.ops.returnPermit(id, body.reason ?? '', await this.actor(user), await this.permitForms(id))) };
  }

  @UseGuards(ManagerGuard)
  @Post('permits/:id/extend')
  async extendPermit(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() body: { expiry?: string; reason?: string }) {
    return { data: await this.shownPermit(this.ops.extendPermit(id, body.expiry ?? '', body.reason ?? '', await this.actor(user), await this.permitForms(id))) };
  }

  @UseGuards(ManagerGuard)
  @Post('permits/:id/override')
  async overridePermit(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() body: { reason?: string }) {
    return { data: await this.shownPermit(this.ops.overridePermit(id, body.reason ?? '', user.role, await this.actor(user), await this.permitForms(id))) };
  }

  @Get('report-catalogue')
  reportCatalogue() {
    return { data: this.hub.overview() };
  }

  /** Builds the report for real (a run in run history), then returns the refreshed overview. */
  @Post('report-catalogue/:id/run')
  async runReport(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    this.hub.generate(id, await this.actor(user));
    return { data: this.hub.overview() };
  }

  @UseGuards(ManagerGuard)
  @Post('audits/:id/findings')
  async addFinding(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() body: { text?: string }) {
    return { data: this.ops.addFinding(id, await this.who(user), body.text) };
  }

  @UseGuards(ManagerGuard)
  @Post('audits/:id/findings/:findingId/close')
  async closeFinding(@Param('id') id: string, @Param('findingId') findingId: string, @CurrentUser() user: AuthUser) {
    return { data: this.ops.closeFinding(id, findingId, await this.who(user)) };
  }

  @UseGuards(ManagerGuard)
  @Post('audits/:id/findings/:findingId/evidence')
  async addEvidence(@Param('id') id: string, @Param('findingId') findingId: string, @CurrentUser() user: AuthUser, @Body() body: { note?: string }) {
    return { data: this.ops.addEvidence(id, findingId, await this.who(user), body.note) };
  }

  @UseGuards(ManagerGuard)
  @Post('audits/:id/close')
  async closeAudit(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return { data: this.ops.closeAudit(id, await this.who(user)) };
  }

  @UseGuards(ManagerGuard)
  @Post('corrective-actions/:id/reject')
  async reject(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() body: { reason?: string }) {
    return { data: this.ops.reject(id, await this.who(user), body.reason) };
  }

  @UseGuards(ManagerGuard)
  @Post('corrective-actions/:id/complete')
  async complete(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() body: { note?: string }) {
    return { data: this.ops.complete(id, await this.who(user), body.note) };
  }

  @Get('dashboard')
  async dashboard() {
    return { data: this.ops.dashboard(await liveDashboard(this.prisma, await this.forms.totals())) };
  }

  /** Injury/medical text is for admins only. */
  @Get('corrective-actions')
  async actions(@Query() query: Record<string, string | undefined>, @CurrentUser() user: AuthUser) {
    return { data: this.ops.actions(query, await isAdmin(this.prisma, user.id)) };
  }

  @UseGuards(ManagerGuard)
  @Post('corrective-actions')
  async createAction(@Body() body: { description?: string; owner?: string; ownerId?: string; source?: string; sourceRef?: string; due?: string }, @CurrentUser() user: AuthUser) {
    // An owner picked from the users (by id); the root-cause screen still passes the incident's investigator as text.
    const owner = body.ownerId ? await this.ownerById(body.ownerId) : null;
    return { data: this.ops.createAction({ ...body, owner: owner?.name ?? body.owner, ownerId: owner?.id }, await this.who(user)) };
  }

  @Get('corrective-actions/:id')
  async correctiveAction(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return { data: await this.ownedAction(this.ops.action(id, await isAdmin(this.prisma, user.id))) };
  }

  @UseGuards(ManagerGuard)
  @Post('corrective-actions/:id/verify')
  async verify(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() body: { note?: string }) {
    return { data: this.ops.verify(id, await this.who(user), body.note) };
  }

  @UseGuards(ManagerGuard)
  @Post('corrective-actions/:id/extend')
  async extend(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() body: { reason?: string }) {
    return { data: this.ops.extend(id, await this.who(user), body.reason) };
  }

  @UseGuards(ManagerGuard)
  @Post('corrective-actions/:id/reassign')
  async reassign(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() body: { ownerId?: string }) {
    return { data: await this.ownedAction(this.ops.reassign(id, await this.ownerById(body.ownerId), await this.who(user))) };
  }

  @UseGuards(ManagerGuard)
  @Post('audits')
  async createAudit(@Body() body: { name?: string; type?: string; scope?: string }, @CurrentUser() user: AuthUser) {
    return { data: this.ops.createAudit(body, await this.who(user)) };
  }

  @Get('audits')
  audits(@Query() query: Record<string, string | undefined>) {
    return { data: this.ops.audits(query) };
  }

  @Get('audits/:id')
  async audit(@Param('id') id: string) {
    const row = this.ops.audit(id);
    const { wo, company, asset, names } = row.detail ?? {};
    const [links, sent] = await Promise.all([
      recordPages(this.prisma, { job: wo, customer: company, assets: [asset], people: Object.values(names ?? {}) }),
      row.client ? sentOnRecord(this.prisma, row.id, row.dateOn) : null,
    ]);
    return { data: { ...row, links, sent } };
  }

  @UseGuards(ManagerGuard)
  @Post('toolbox-talks')
  async createTalk(@Body() body: { topic?: string; date?: string; location?: string; facilitator?: string; expected?: number }, @CurrentUser() user: AuthUser) {
    return { data: this.ops.createTalk(body, await this.actor(user)) };
  }

  @Get('toolbox-talks')
  talks(@Query() query: Record<string, string | undefined>) {
    return { data: this.ops.talks(query) };
  }

  @Get('toolbox-talks/:id')
  async talk(@Param('id') id: string) {
    const row = this.ops.talk(id);
    return { data: { ...row, links: await recordPages(this.prisma, { people: [row.instructor ?? row.facilitator] }) } };
  }

  @UseGuards(ManagerGuard)
  @Post('toolbox-talks/:id/attendees')
  async attendee(@Param('id') id: string, @Body() body: { name?: string }, @CurrentUser() user: AuthUser) {
    return { data: this.ops.addAttendee(id, body.name, await this.actor(user)) };
  }

  @UseGuards(ManagerGuard)
  @Post('toolbox-talks/:id/complete')
  async completeTalk(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return { data: this.ops.completeTalk(id, await this.actor(user)) };
  }

  @Get('policies/:id/acknowledgements')
  acknowledgements(@Param('id') id: string, @Query() query: Record<string, string | undefined>) {
    return { data: this.ops.acknowledgements(this.service.policy(id), query) };
  }

  @UseGuards(ManagerGuard)
  @Post('policies/:id/reminders')
  remind(@Param('id') id: string) {
    return { data: this.ops.remind(this.service.policy(id).code) };
  }

  @Get('incidents/:id/root-cause')
  root(@Param('id') id: string) {
    return { data: this.ops.rootCause(this.service.incident(id)) };
  }

  @UseGuards(ManagerGuard)
  @Post('incidents/:id/root-cause')
  async saveRoot(@Param('id') id: string, @Body() body: { statement?: string; whys?: Array<{ q: string; a: string }>; complete?: boolean }, @CurrentUser() user: AuthUser) {
    this.service.assertEditable(id);
    const actor = await this.actor(user);
    const saved = this.ops.saveRoot(this.service.incident(id), body, actor);
    this.service.logIncident(id, body.complete ? 'ROOT CAUSE ANALYSIS COMPLETED' : 'ROOT CAUSE ANALYSIS SAVED', actor);
    return { data: saved };
  }

  @UseGuards(ManagerGuard)
  @Post('incidents/:id/notes')
  async note(@Param('id') id: string, @Body() body: { note?: string }, @CurrentUser() user: AuthUser) {
    this.service.incident(id);
    return { data: this.ops.addNote(id, body.note, await this.actor(user)) };
  }

  @Get('compliance-documents/:id')
  async document(@Param('id') id: string) {
    const doc = this.service.document(id, await clientDocument(this.prisma, id));
    const [links, sent] = await Promise.all([
      recordPages(this.prisma, { job: doc.woNumber, customer: doc.customer, people: [doc.technician] }),
      doc.submittedTime || !doc.readOnlyReason ? null : filingOnRecord(this.prisma, doc.id, doc.submittedAt),
    ]);
    return { data: { ...doc, submittedTime: doc.submittedTime ?? sent?.time ?? null, links } };
  }

  @UseGuards(ManagerGuard)
  @Post('compliance-documents/:id/resolve')
  async resolve(@Param('id') id: string, @Body() body: { resolution?: string; reason?: string }, @CurrentUser() user: AuthUser) {
    return { data: this.service.resolveMismatch(id, body, await this.actor(user), await clientDocument(this.prisma, id)) };
  }

  @UseGuards(ManagerGuard)
  @Post('compliance-documents/:id/request')
  async request(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return { data: this.service.requestDocument(id, await this.actor(user), await clientDocument(this.prisma, id)) };
  }

  @UseGuards(ManagerGuard)
  @Post('compliance-documents/:id/replace')
  async replaceDocument(@Param('id') id: string, @Body() body: { fileName?: string; url?: string }, @CurrentUser() user: AuthUser) {
    return { data: this.service.replaceDocument(id, body, await this.actor(user), await clientDocument(this.prisma, id)) };
  }

  @UseGuards(ManagerGuard)
  @Post('compliance-documents/:id/waive')
  async waive(@Param('id') id: string, @Body() body: { reason?: string }, @CurrentUser() user: AuthUser) {
    return { data: this.service.waiveDocument(id, body.reason, await this.actor(user), await clientDocument(this.prisma, id)) };
  }

  @UseGuards(ManagerGuard)
  @Post('policies')
  async createPolicy(@Body() body: { name?: string; category?: string; owner?: string }, @CurrentUser() user: AuthUser) {
    return { data: this.service.createPolicy(body, await this.actor(user)) };
  }

  @Get('policies')
  policies(@Query() query: Record<string, string | undefined>) {
    return { data: this.service.policies(query) };
  }

  @Get('policies/:id')
  policy(@Param('id') id: string) {
    return { data: this.service.policy(id) };
  }

  @UseGuards(ManagerGuard)
  @Post('policies/:id/archive')
  async archive(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return { data: this.service.archivePolicy(id, await this.actor(user)) };
  }

  @UseGuards(ManagerGuard)
  @Post('policies/:id/publish')
  async publish(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return { data: this.service.publishPolicy(id, await this.actor(user)) };
  }

  @UseGuards(ManagerGuard)
  @Post('policies/:id/settings')
  async settings(@Param('id') id: string, @Body() body: { audience?: string; reack?: boolean; deadline?: string }, @CurrentUser() user: AuthUser) {
    return { data: this.service.updatePolicy(id, body, await this.actor(user)) };
  }

  @UseGuards(ManagerGuard)
  @Post('osha/cases')
  async addOshaCase(
    @Body() body: { incidentId?: string; classification?: string; daysAway?: number; daysRestricted?: number; injuryType?: string },
    @CurrentUser() user: AuthUser,
  ) {
    return { data: this.service.addOshaCase(body, await this.actor(user)) };
  }

  /** Admins only: the certifier is the signed-in admin, not a typed name. */
  @UseGuards(AdminGuard)
  @Post('osha/:year/certify')
  async certify(@Param('year') year: string, @Body() body: { title?: string }, @CurrentUser() user: AuthUser) {
    return { data: this.service.certify300A(Number(year), body, await this.actor(user)) };
  }

  /** Injury descriptions are for admins only; a privacy case never shows its name, to anyone. */
  @Get('osha')
  async osha(@Query() query: Record<string, string | undefined>, @CurrentUser() user: AuthUser) {
    const year = this.service.oshaYear(query.year);
    const admin = await isAdmin(this.prisma, user.id);
    return { data: this.service.osha(year, query, await oshaFacts(this.prisma, year), admin) };
  }

  @UseGuards(ManagerGuard)
  @Post('osha/:id/privacy')
  async privacy(@Param('id') id: string, @Body() body: { privacy?: boolean }, @CurrentUser() user: AuthUser) {
    return { data: this.service.markPrivacy(id, body, await this.actor(user)) };
  }

  @Post('incidents/drafts')
  async draft(@Body() body: IncidentReportBody, @CurrentUser() user: AuthUser) {
    const by = { id: user.id, admin: await isAdmin(this.prisma, user.id) };
    return { data: this.service.saveDraft(body, await this.actor(user), by) };
  }

  @Post('incidents')
  async report(@Body() body: IncidentReportBody, @CurrentUser() user: AuthUser) {
    const who = await this.who(user);
    const incident = this.service.reportIncident(body, who.name, { id: who.id, admin: await isAdmin(this.prisma, user.id) });
    const actions = (body.actions ?? [])
      .filter((action) => action.text?.trim())
      .map((action) => this.ops.createAction({ description: action.text, owner: action.owner, due: action.due || undefined, source: 'INCIDENT', sourceRef: incident.id }, who));
    return { data: { incident: this.service.setActionCodes(incident.id, actions.map((action) => action.id)), actions } };
  }

  /** Corrective-action text of injury/illness incidents is restricted: admins only. Only list fields are returned. */
  @Get('incidents')
  async incidents(@Query() query: Record<string, string | undefined>, @CurrentUser() user: AuthUser) {
    return { data: this.service.incidents(query, await isAdmin(this.prisma, user.id)) };
  }

  /** Injury details and narratives are for admins only. Notes are listed with who and when. */
  @Get('incidents/:id')
  async incident(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    const admin = await isAdmin(this.prisma, user.id);
    const row = this.service.incident(id, admin);
    const draft = this.service.draftOf(id, { id: user.id, admin });
    const [links, sent] = await Promise.all([
      recordPages(this.prisma, {
        customer: row.customer,
        site: row.location,
        people: [...row.detail.people.map((person) => person.name), row.names?.investigator ?? row.investigator, row.names?.supervisor],
      }),
      row.source === 'handoff' ? sentOnRecord(this.prisma, row.id) : null,
    ]);
    return { data: { ...row, links, sent, draft, notes: this.ops.notesFor(id) } };
  }

  @UseGuards(ManagerGuard)
  @Post('incidents/:id/witnesses')
  async witness(@Param('id') id: string, @Body() body: { name?: string; statement?: string }, @CurrentUser() user: AuthUser) {
    return { data: this.service.addWitness(id, body, await this.actor(user)) };
  }

  @UseGuards(ManagerGuard)
  @Post('incidents/:id/corrective-actions')
  async action(@Param('id') id: string, @Body() body: { text?: string; owner?: string }, @CurrentUser() user: AuthUser) {
    this.service.assertEditable(id);
    const who = await this.who(user);
    const created = this.ops.createAction({ description: body.text, owner: body.owner, source: 'INCIDENT', sourceRef: id }, who);
    return { data: this.service.addCorrective(id, body, created.id, who.name) };
  }

  @UseGuards(ManagerGuard)
  @Post('incidents/:id/recordable')
  async recordable(@Param('id') id: string, @Body() body: { recordable?: boolean }, @CurrentUser() user: AuthUser) {
    return { data: this.service.setRecordable(id, body.recordable !== false, await this.actor(user)) };
  }

  @UseGuards(ManagerGuard)
  @Post('incidents/:id/close')
  async close(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return { data: this.service.closeIncident(id, await this.actor(user)) };
  }

  @Get('bbs')
  bbs(@Query() query: Record<string, string | undefined>) {
    return { data: this.service.observations(query) };
  }

  @Get('bbs/export')
  exportBbs(@Query() query: Record<string, string | undefined>) {
    return { data: this.service.observationsCsv(query) };
  }

  @Get('bbs/:id')
  async observation(@Param('id') id: string) {
    const row = this.service.observation(id);
    const [links, sent] = await Promise.all([
      this.bbsDetails.links(row, safetyObservations()),
      row.readOnlyReason ? sentOnRecord(this.prisma, row.id, row.dateOn ?? null) : null,
    ]);
    return { data: { ...row, links, sent } };
  }

  @Post('bbs')
  async createObservation(
    @Body() body: { technician?: string; truck?: string; well?: string; behavior?: string; atRisk?: boolean; comment?: string; date?: string },
    @CurrentUser() user: AuthUser,
  ) {
    return { data: this.service.createObservation(body, await this.actor(user)) };
  }

  @UseGuards(ManagerGuard)
  @Post('bbs/:id/close')
  async closeObservation(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return { data: this.service.closeObservation(id, await this.actor(user)) };
  }

  @UseGuards(ManagerGuard)
  @Post('bbs/:id/follow-up')
  async followUp(
    @Param('id') id: string,
    @Body() body: { type?: 'COACHING' | 'RETRAIN' | 'WORK ORDER' | 'NONE'; assignedTo?: string; dueDate?: string },
    @CurrentUser() user: AuthUser,
  ) {
    return { data: this.service.assignFollowUp(id, body, await this.actor(user)) };
  }
}
