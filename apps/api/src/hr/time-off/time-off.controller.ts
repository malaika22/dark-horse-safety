import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { ManagerGuard, isManager } from '../../auth/guards/admin.guard';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import {
  CreateTimeOffDto,
  DecideTimeOffDto,
  PreviewTimeOffDto,
  TimeOffCalendarQueryDto,
  TimeOffQueryDto,
} from './dto/time-off.dto';
import { PrismaService } from '../../prisma/prisma.service';
import { TimeOffService, requestFor } from './time-off.service';

@ApiTags('hr-time-off')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
// Operators see who is off and when (dispatch needs it), never the leave type or reason (safe default, client question).
@Controller('hr/time-off')
export class TimeOffController {
  constructor(
    private readonly service: TimeOffService,
    private readonly prisma: PrismaService,
  ) {}

  /** Managers file for anyone; everyone else only for the employee record tied to their own login. */
  private async assertMayRequest(employeeId: string, manager: boolean, user: AuthUser) {
    if (manager) return;
    const own = await this.prisma.employee.findFirst({
      where: { id: employeeId, userId: user.id },
      select: { id: true },
    });
    if (!own)
      throw new ForbiddenException('Only admins and supervisors can request time off for someone else');
  }

  @Get('kpi')
  @ApiOperation({ summary: 'Time off KPIs' })
  kpi() {
    return this.service.kpi();
  }

  @Get('calendar')
  @ApiOperation({ summary: 'Time off calendar events for a month' })
  async calendar(
    @Query() query: TimeOffCalendarQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.calendar(query, await isManager(this.prisma, user.id));
  }

  @Get('export')
  @ApiOperation({ summary: 'Export time off requests CSV' })
  async export(@Query() query: TimeOffQueryDto, @CurrentUser() user: AuthUser) {
    return this.service.exportCsv(query, await isManager(this.prisma, user.id));
  }

  @Get()
  @ApiOperation({ summary: 'List time off requests' })
  async list(@Query() query: TimeOffQueryDto, @CurrentUser() user: AuthUser) {
    return this.service.list(query, await isManager(this.prisma, user.id));
  }

  @Post('preview')
  @ApiOperation({ summary: 'Preview balance and coverage for a time-off request' })
  async preview(@Body() dto: PreviewTimeOffDto, @CurrentUser() user: AuthUser) {
    await this.assertMayRequest(dto.employeeId, await isManager(this.prisma, user.id), user);
    return this.service.preview(dto);
  }

  @Post()
  @ApiOperation({ summary: 'Request time off (for someone else: admins and supervisors)' })
  async create(@Body() dto: CreateTimeOffDto, @CurrentUser() user: AuthUser) {
    const manager = await isManager(this.prisma, user.id);
    await this.assertMayRequest(dto.employeeId, manager, user);
    const { data } = await this.service.create(dto);
    return { data: requestFor(manager, data) };
  }

  @Get(':id/review')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Review payload for approve/deny modals' })
  review(@Param('id') id: string) {
    return this.service.review(id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Time off request detail' })
  async getOne(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.getOne(id, await isManager(this.prisma, user.id));
  }

  @Post(':id/approve')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Approve time off request (admins and supervisors)' })
  approve(
    @Param('id') id: string,
    @Body() dto: DecideTimeOffDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.approve(id, dto, user.id);
  }

  @Post(':id/deny')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Deny time off request (admins and supervisors)' })
  deny(
    @Param('id') id: string,
    @Body() dto: DecideTimeOffDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.deny(id, dto, user.id);
  }
}
