import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { AdminGuard } from '../../auth/guards/admin.guard';
import {
  type AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import {
  AskEmployeeDto,
  PayrollReviewQueryDto,
  ResolveClockOutDto,
  ResolveGpsDto,
  UnlockCycleDto,
} from './dto/payroll-review.dto';
import { PayrollReviewService } from './payroll-review.service';

@ApiTags('hr-payroll-review')
@ApiBearerAuth('access-token')
// Pay data (gross, pay rates, the ADP export) is for admins only.
@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('hr/payroll-review')
export class PayrollReviewController {
  constructor(private readonly service: PayrollReviewService) {}

  @Get('kpi')
  @ApiOperation({
    summary: 'Payroll review KPIs for current (or selected) cycle',
  })
  kpi(@Query('cycleId') cycleId?: string) {
    return this.service.kpi(cycleId);
  }

  @Get('cycles')
  @ApiOperation({ summary: 'Pay cycles for the cycle picker, newest first' })
  cycles() {
    return this.service.cycles();
  }

  @Get('export')
  @ApiOperation({ summary: 'Export payroll review CSV' })
  export(@Query() query: PayrollReviewQueryDto, @CurrentUser() user: AuthUser) {
    return this.service.exportCsv(query, user);
  }

  @Get('report')
  @ApiOperation({ summary: 'Payroll report CSV (writes nothing)' })
  report(
    @Query('cycleId') cycleId: string | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.generateReport(cycleId, user);
  }

  @Get('lock-preview')
  @ApiOperation({ summary: 'Lock pay cycle preview' })
  lockPreview(@Query('cycleId') cycleId?: string) {
    return this.service.lockPreview(cycleId);
  }

  @Get('unlock-preview')
  @ApiOperation({ summary: 'Who locked the cycle, and when' })
  unlockPreview(@Query('cycleId') cycleId?: string) {
    return this.service.unlockPreview(cycleId);
  }

  @Get('off-cycle/kpi')
  @ApiOperation({ summary: 'Off-cycle adjustment run KPIs' })
  offCycleKpi() {
    return this.service.offCycleKpi();
  }

  @Get('off-cycle/export')
  @ApiOperation({ summary: 'Off-cycle entries CSV (logged)' })
  offCycleCsv(
    @Query() query: PayrollReviewQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.offCycleCsv(query, user);
  }

  @Get('off-cycle')
  @ApiOperation({ summary: 'Off-cycle adjustment run list' })
  offCycleList(@Query() query: PayrollReviewQueryDto) {
    return this.service.offCycleList(query);
  }

  @Get('resolve/:kind/:targetId')
  @ApiOperation({ summary: 'Resolve exception context payload' })
  resolveContext(
    @Param('kind') kind: string,
    @Param('targetId') targetId: string,
  ) {
    return this.service.resolveContext(kind, targetId);
  }

  @Get()
  @ApiOperation({ summary: 'List payroll review rows' })
  list(@Query() query: PayrollReviewQueryDto) {
    return this.service.list(query);
  }

  @Post('approve')
  @ApiOperation({ summary: 'Approve payroll total for cycle' })
  approve(
    @CurrentUser() user: AuthUser,
    @Query('cycleId') cycleId?: string,
  ) {
    return this.service.approve(cycleId, user);
  }

  @Post('lock')
  @ApiOperation({ summary: 'Lock a pay cycle and its approved app time' })
  lock(
    @CurrentUser() user: AuthUser,
    @Query('cycleId') cycleId?: string,
  ) {
    return this.service.lockCycle(cycleId, user);
  }

  @Post('unlock')
  @ApiOperation({ summary: 'Unlock a locked pay cycle, with a reason' })
  unlock(
    @Query('cycleId') cycleId: string | undefined,
    @Body() dto: UnlockCycleDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.unlockCycle(cycleId, dto.reason, user);
  }

  @Post('off-cycle/process')
  @ApiOperation({ summary: 'Process off-cycle adjustment run' })
  processOffCycle(@CurrentUser() user: AuthUser) {
    return this.service.processOffCycleRun(user);
  }

  @Post('resolve/clock-out/:id')
  @ApiOperation({ summary: 'Enter clock-out for missing entry' })
  resolveClockOut(@Param('id') id: string, @Body() dto: ResolveClockOutDto, @CurrentUser() user: AuthUser) {
    return this.service.resolveClockOut(id, dto.clockOut, user.id);
  }

  @Post('resolve/ask/:id')
  @ApiOperation({ summary: 'Ask / notify employee about exception' })
  askEmployee(@Param('id') id: string, @Body() dto: AskEmployeeDto, @CurrentUser() user: AuthUser) {
    return this.service.askEmployee(id, dto.message, user.id);
  }

  @Post('resolve/docs/:employeeId')
  @ApiOperation({ summary: 'Mark missing documents resolved' })
  resolveDocs(@Param('employeeId') employeeId: string) {
    return this.service.resolveDocs(employeeId);
  }

  @Post('resolve/form/:id')
  @ApiOperation({ summary: 'Mark required form complete' })
  resolveForm(@Param('id') id: string) {
    return this.service.resolveForm(id);
  }

  @Post('resolve/gps/:id')
  @ApiOperation({ summary: 'Confirm GPS flag or mark as GPS error' })
  resolveGps(@Param('id') id: string, @Body() dto: ResolveGpsDto) {
    return this.service.resolveGps(id, dto.action);
  }
}
