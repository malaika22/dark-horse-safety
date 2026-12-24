import { Body, Controller, Get, Param, Post, Query, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { SafetyOpsService } from './safety-ops.service';
import { SafetyRecordsService, type IncidentReportBody } from './safety-records.service';
import { ReportsHubService } from './reports-hub.service';
import { SafetySaveInterceptor } from './safety-save.interceptor';
import { PrismaService } from '../../prisma/prisma.service';
import { actorLabel } from './safety-input';
import { JsaDetailsService } from './jsa-details';

@ApiTags('safety-records')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@UseInterceptors(SafetySaveInterceptor)
@Controller('safety')
export class SafetyRecordsController {
  constructor(
    private readonly service: SafetyRecordsService,
    private readonly ops: SafetyOpsService,
    private readonly hub: ReportsHubService,
    private readonly prisma: PrismaService,
    private readonly jsa: JsaDetailsService,
  ) {}

  /** The signed-in user as the safety screens show people ("R. CRAWFORD"). */
  private async actor(user: AuthUser) {
    const row = await this.prisma.user.findUnique({ where: { id: user.id }, select: { firstName: true, lastName: true } });
    return actorLabel(row?.firstName, row?.lastName, user.email);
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

  @Post('reports-hub/:id/schedule')
  scheduleHubReport(@Param('id') id: string, @Body() body: { recipients?: string[]; cadence?: string; format?: string; paused?: boolean }) {
    return { data: this.hub.schedule(id, body) };
  }

  @Get('permits')
  permits(@Query() query: Record<string, string | undefined>) {
    return { data: this.ops.permitsList(query) };
  }

  @Post('permits')
  async createPermit(@Body() body: { type?: 'JSA' | 'PTW' }, @CurrentUser() user: AuthUser) {
    return { data: this.ops.createPermit(body.type === 'PTW' ? 'PTW' : 'JSA', await this.actor(user)) };
  }

  // The permit endpoints answer with the JSA's form details (supp_jsa_details), read when it is opened.
  @Get('permits/:id')
  async permit(@Param('id') id: string) {
    return { data: await this.jsa.enrich(this.ops.permit(id)) };
  }

  @Post('permits/:id/approve')
  async approvePermit(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return { data: await this.jsa.enrich(this.ops.approvePermit(id, await this.actor(user))) };
  }

  @Post('permits/:id/reject')
  async rejectPermit(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() body: { reason?: string }) {
    return { data: await this.jsa.enrich(this.ops.rejectPermit(id, body.reason ?? '', await this.actor(user))) };
  }

  @Post('permits/:id/return')
  async returnPermit(@Param('id') id: string, @Body() body: { reason?: string }) {
    return { data: await this.jsa.enrich(this.ops.returnPermit(id, body.reason ?? '')) };
  }

  @Post('permits/:id/extend')
  extendPermit(@Param('id') id: string, @Body() body: { expiry?: string; reason?: string }) {
    return { data: this.ops.extendPermit(id, body.expiry ?? '', body.reason ?? '') };
  }

  @Post('permits/:id/override')
  async overridePermit(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() body: { reason?: string }) {
    return { data: await this.jsa.enrich(this.ops.overridePermit(id, body.reason ?? '', user.role, await this.actor(user))) };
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

  @Post('audits/:id/findings')
  addFinding(@Param('id') id: string) {
    return { data: this.ops.addFinding(id) };
  }

  @Post('audits/:id/findings/:findingId/close')
  closeFinding(@Param('id') id: string, @Param('findingId') findingId: string) {
    return { data: this.ops.closeFinding(id, findingId) };
  }

  @Post('audits/:id/findings/:findingId/evidence')
  addEvidence(@Param('id') id: string, @Param('findingId') findingId: string) {
    return { data: this.ops.addEvidence(id, findingId) };
  }

  @Post('audits/:id/close')
  closeAudit(@Param('id') id: string) {
    return { data: this.ops.closeAudit(id) };
  }

  @Post('corrective-actions/:id/reject')
  reject(@Param('id') id: string) {
    return { data: this.ops.reject(id) };
  }

  @Post('corrective-actions/:id/complete')
  complete(@Param('id') id: string) {
    return { data: this.ops.complete(id) };
  }

  @Get('dashboard')
  dashboard() {
    return { data: this.ops.dashboard() };
  }

  @Get('corrective-actions')
  actions(@Query() query: Record<string, string | undefined>) {
    return { data: this.ops.actions(query) };
  }

  @Post('corrective-actions')
  createAction(@Body() body: { description?: string; owner?: string; source?: string; sourceRef?: string; due?: string }) {
    return { data: this.ops.createAction(body) };
  }

  @Get('corrective-actions/:id')
  correctiveAction(@Param('id') id: string) {
    return { data: this.ops.action(id) };
  }

  @Post('corrective-actions/:id/verify')
  verify(@Param('id') id: string, @Body() body: { verifier?: string; note?: string }) {
    return { data: this.ops.verify(id, body) };
  }

  @Post('corrective-actions/:id/extend')
  extend(@Param('id') id: string) {
    return { data: this.ops.extend(id) };
  }

  @Post('corrective-actions/:id/reassign')
  reassign(@Param('id') id: string, @Body() body: { owner?: string }) {
    return { data: this.ops.reassign(id, body.owner) };
  }

  @Post('audits')
  createAudit(@Body() body: { name?: string; type?: string; auditor?: string; date?: string; scope?: string }) {
    return { data: this.ops.createAudit(body) };
  }

  @Get('audits')
  audits(@Query() query: Record<string, string | undefined>) {
    return { data: this.ops.audits(query) };
  }

  @Get('audits/:id')
  audit(@Param('id') id: string) {
    return { data: this.ops.audit(id) };
  }

  @Post('toolbox-talks')
  createTalk(@Body() body: { topic?: string; date?: string; location?: string; facilitator?: string; expected?: number }) {
    return { data: this.ops.createTalk(body) };
  }

  @Get('toolbox-talks')
  talks(@Query() query: Record<string, string | undefined>) {
    return { data: this.ops.talks(query) };
  }

  @Get('toolbox-talks/:id')
  talk(@Param('id') id: string) {
    return { data: this.ops.talk(id) };
  }

  @Post('toolbox-talks/:id/attendees')
  attendee(@Param('id') id: string, @Body() body: { name?: string }) {
    return { data: this.ops.addAttendee(id, body.name) };
  }

  @Post('toolbox-talks/:id/complete')
  completeTalk(@Param('id') id: string) {
    return { data: this.ops.completeTalk(id) };
  }

  @Get('policies/:id/acknowledgements')
  acknowledgements(@Param('id') id: string, @Query() query: Record<string, string | undefined>) {
    return { data: this.ops.acknowledgements(this.service.policy(id), query) };
  }

  @Post('policies/:id/reminders')
  remind(@Param('id') id: string) {
    return { data: this.ops.remind(this.service.policy(id).code) };
  }

  @Get('incidents/:id/root-cause')
  root(@Param('id') id: string) {
    return { data: this.ops.rootCause(id) };
  }

  @Post('incidents/:id/root-cause')
  saveRoot(@Param('id') id: string, @Body() body: { statement?: string; whys?: Array<{ q: string; a: string }>; complete?: boolean }) {
    return { data: this.ops.saveRoot(id, body) };
  }

  @Post('incidents/:id/notes')
  note(@Param('id') id: string, @Body() body: { note?: string }) {
    return { data: this.ops.addNote(id, body.note) };
  }

  @Get('compliance-documents')
  documents(@Query() query: Record<string, string | undefined>) {
    return { data: this.service.documents(query) };
  }

  @Get('compliance-documents/:id')
  document(@Param('id') id: string) {
    return { data: this.service.document(id) };
  }

  @Post('compliance-documents/:id/resolve')
  resolve(@Param('id') id: string, @Body() body: { resolution?: string; reason?: string }) {
    return { data: this.service.resolveMismatch(id, body) };
  }

  @Post('compliance-documents/:id/request')
  request(@Param('id') id: string) {
    return { data: this.service.requestDocument(id) };
  }

  @Post('compliance-documents/:id/replace')
  replaceDocument(@Param('id') id: string, @Body() body: { fileName?: string; url?: string }) {
    return { data: this.service.replaceDocument(id, body) };
  }

  @Post('compliance-documents/:id/waive')
  waive(@Param('id') id: string, @Body() body: { reason?: string }) {
    return { data: this.service.waiveDocument(id, body.reason) };
  }

  @Post('policies')
  createPolicy(@Body() body: { name?: string; category?: string; owner?: string }) {
    return { data: this.service.createPolicy(body) };
  }

  @Get('policies')
  policies(@Query() query: Record<string, string | undefined>) {
    return { data: this.service.policies(query) };
  }

  @Get('policies/:id')
  policy(@Param('id') id: string) {
    return { data: this.service.policy(id) };
  }

  @Post('policies/:id/archive')
  archive(@Param('id') id: string) {
    return { data: this.service.archivePolicy(id) };
  }

  @Post('policies/:id/publish')
  publish(@Param('id') id: string) {
    return { data: this.service.publishPolicy(id) };
  }

  @Post('policies/:id/settings')
  settings(@Param('id') id: string, @Body() body: { audience?: string; reack?: boolean; deadline?: string }) {
    return { data: this.service.updatePolicy(id, body) };
  }

  @Post('osha/cases')
  addOshaCase(@Body() body: { incidentId?: string; classification?: string; daysAway?: number; daysRestricted?: number; injuryType?: string }) {
    return { data: this.service.addOshaCase(body) };
  }

  @Post('osha/:year/certify')
  certify(@Param('year') year: string, @Body() body: { name?: string; title?: string }) {
    return { data: this.service.certify300A(Number(year), body) };
  }

  @Get('osha')
  osha(@Query() query: Record<string, string | undefined>) {
    return { data: this.service.osha(query) };
  }

  @Post('osha/:id/privacy')
  privacy(@Param('id') id: string) {
    return { data: this.service.markPrivacy(id) };
  }

  @Post('incidents/drafts')
  draft(@Body() body: IncidentReportBody) {
    return { data: this.service.saveDraft(body) };
  }

  @Post('incidents')
  report(@Body() body: IncidentReportBody) {
    const incident = this.service.reportIncident(body);
    const actions = (body.actions ?? [])
      .filter((action) => action.text?.trim())
      .map((action) => this.ops.createAction({ description: action.text, owner: action.owner, due: action.due || undefined, source: 'INCIDENT', sourceRef: incident.id }));
    return { data: { incident: this.service.setActionCodes(incident.id, actions.map((action) => action.id)), actions } };
  }

  @Get('incidents')
  incidents(@Query() query: Record<string, string | undefined>) {
    return { data: this.service.incidents(query) };
  }

  @Get('incidents/:id')
  incident(@Param('id') id: string) {
    return { data: this.service.incident(id) };
  }

  @Post('incidents/:id/witnesses')
  witness(@Param('id') id: string, @Body() body: { name?: string; statement?: string }) {
    return { data: this.service.addWitness(id, body) };
  }

  @Post('incidents/:id/corrective-actions')
  action(@Param('id') id: string, @Body() body: { text?: string; owner?: string }) {
    this.service.incident(id);
    const created = this.ops.createAction({ description: body.text?.trim() || 'NEW CORRECTIVE ACTION', owner: body.owner, source: 'INCIDENT', sourceRef: id });
    return { data: this.service.addCorrective(id, body, created.id) };
  }

  @Post('incidents/:id/recordable')
  recordable(@Param('id') id: string, @Body() body: { recordable?: boolean }) {
    return { data: this.service.setRecordable(id, body.recordable !== false) };
  }

  @Post('incidents/:id/close')
  close(@Param('id') id: string) {
    return { data: this.service.closeIncident(id) };
  }

  @Get('bbs')
  bbs(@Query() query: Record<string, string | undefined>) {
    return { data: this.service.observations(query) };
  }

  @Get('bbs/:id')
  observation(@Param('id') id: string) {
    return { data: this.service.observation(id) };
  }

  @Post('bbs')
  createObservation(
    @Body() body: { technician?: string; observer?: string; truck?: string; well?: string; behavior?: string; atRisk?: boolean; comment?: string; date?: string },
  ) {
    return { data: this.service.createObservation(body) };
  }

  @Post('bbs/:id/close')
  closeObservation(@Param('id') id: string) {
    return { data: this.service.closeObservation(id) };
  }

  @Post('bbs/:id/follow-up')
  followUp(
    @Param('id') id: string,
    @Body() body: { type?: 'COACHING' | 'RETRAIN' | 'WORK ORDER' | 'NONE'; assignedTo?: string; dueDate?: string },
  ) {
    return { data: this.service.assignFollowUp(id, body) };
  }
}
