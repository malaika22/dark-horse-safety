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
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
// Operators see who is off and when (dispatch needs it), never the leave type or reason (safe default, client question).
@Controller('hr/time-off')
export class TimeOffController {
  constructor(
    private readonly service: TimeOffService,
    private readonly prisma: PrismaService,
  ) {}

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
  preview(@Body() dto: PreviewTimeOffDto) {
    return this.service.preview(dto);
  }

  @Post()
  @ApiOperation({ summary: 'Request time off' })
  async create(@Body() dto: CreateTimeOffDto, @CurrentUser() user: AuthUser) {
    const manager = await isManager(this.prisma, user.id);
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
