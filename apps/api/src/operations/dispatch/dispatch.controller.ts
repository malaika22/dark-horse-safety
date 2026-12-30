import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import { DispatchService } from './dispatch.service';
import { DispatchPositions } from './positions.service';
import {
  AssignDispatchJobDto,
  AssignmentTruckDto,
  CancelDispatchDto,
  DispatchChecksQueryDto,
  DispatchAcceptanceQueryDto,
  DispatchPositionsQueryDto,
  DispatchRangeQueryDto,
  OverrideDispatchDto,
  PostNotifyDispatchDto,
  ReassignDispatchDto,
  RescheduleDispatchDto,
} from './dto/dispatch.dto';

@ApiTags('operations-dispatch')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('operations/dispatch')
export class DispatchController {
  constructor(
    private readonly service: DispatchService,
    private readonly positions: DispatchPositions,
  ) {}

  @Get('kpi')
  @ApiOperation({ summary: 'Dispatch KPI strip' })
  kpi(@Query() query: DispatchRangeQueryDto) {
    return this.service.kpi(query);
  }

  @Get('schedule')
  @ApiOperation({ summary: 'Dispatch schedule board by technician' })
  schedule(@Query() query: DispatchRangeQueryDto) {
    return this.service.scheduleBoard(query);
  }

  @Get('acceptance')
  @ApiOperation({ summary: 'Tech acceptance table' })
  acceptance(@Query() query: DispatchAcceptanceQueryDto) {
    return this.service.acceptanceList(query);
  }

  @Get('positions')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Last known positions of the technicians of a day (from clock-ins, clock-outs, photos, forms and check-ins; not live tracking) and its job sites' })
  lastPositions(@Query() query: DispatchPositionsQueryDto) {
    return this.positions.ofDay(query);
  }

  @Get('options')
  @ApiOperation({ summary: 'Technicians, work orders, crews for forms' })
  options(@Query('woQ') woQ?: string, @Query('jobId') jobId?: string) {
    return this.service.options(woQ, jobId);
  }

  @Get('technicians')
  @ApiOperation({ summary: 'People who do field work; with q, everybody who works here with that name. total: how many there are' })
  technicians(@Query('q') q?: string) {
    return this.service.technicians(q);
  }

  @Get('checks')
  @ApiOperation({ summary: 'The checks of one choice (job, technician, day, truck) before it is saved: Block, Warning, Not checked or OK' })
  checks(@Query() query: DispatchChecksQueryDto) {
    return this.service.previewChecks(query);
  }

  @Get('eligibility/:workOrderId')
  @ApiOperation({ summary: 'The checks of a work order and of each technician on it; none for a finished, held or client job' })
  eligibility(@Param('workOrderId') workOrderId: string) {
    return this.service.eligibility(workOrderId);
  }

  @Get(':id/reassign-candidates')
  @ApiOperation({ summary: 'Who can take over, each checked for that day: people who do field work; with q, everybody who works here with that name' })
  reassignCandidates(@Param('id') id: string, @Query('q') q?: string) {
    return this.service.reassignCandidates(id, q);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Assignment detail card' })
  one(@Param('id') id: string) {
    return this.service.getAssignment(id);
  }

  @Post('assign')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Assign job to technician' })
  assign(@Body() dto: AssignDispatchJobDto, @CurrentUser() user: AuthUser) {
    return this.service.assign(dto, user);
  }

  @Get('post-to-mobile/preview')
  @ApiOperation({ summary: 'Preview post schedule to mobile' })
  postPreview(@Query('date') date?: string) {
    return this.service.postToMobilePreview(date);
  }

  @Post('post-to-mobile')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Post pending assignments to mobile' })
  postToMobile(
    @Body() body: PostNotifyDispatchDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.postToMobile(body, user);
  }

  @Post('notify-techs')
  @UseGuards(ManagerGuard)
  @ApiOperation({
    summary: 'Notify technicians (refused: no push/SMS service is connected)',
  })
  notify() {
    return this.service.notifyTechs();
  }

  @Post(':id/post-again')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Ask the technician again after the time to answer has passed' })
  postAgain(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.postAgain(id, user);
  }

  @Post(':id/reschedule')
  @UseGuards(ManagerGuard)
  @ApiOperation({
    summary:
      'Preview (force false) or confirm (force true, with reason) reschedule. moveJob: true moves the job and everybody on it too',
  })
  reschedule(
    @Param('id') id: string,
    @Body() dto: RescheduleDispatchDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.reschedule(id, dto, user);
  }

  @Post(':id/reassign')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Reassign after decline' })
  reassign(
    @Param('id') id: string,
    @Body() dto: ReassignDispatchDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.reassign(id, dto, user);
  }

  @Post(':id/leave-unassigned')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Clear technician from assignment' })
  leaveUnassigned(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.leaveUnassigned(id, user);
  }

  @Post(':id/override')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Hard-gate override and dispatch' })
  override(
    @Param('id') id: string,
    @Body() dto: OverrideDispatchDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.override(id, dto, user);
  }

  @Patch(':id/truck')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Set, change or take off the truck of an assignment' })
  setTruck(
    @Param('id') id: string,
    @Body() dto: AssignmentTruckDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.setTruck(id, dto, user);
  }

  @Patch(':id/cancel')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Cancel assignment' })
  cancel(
    @Param('id') id: string,
    @Body() dto: CancelDispatchDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.cancel(id, dto, user);
  }
}
