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
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import {
  AddTimeEntryNoteDto,
  BulkApproveTimeEntriesDto,
  RejectTimeEntryDto,
  RequestCorrectionDto,
  SaveAdminNoteDto,
  TimeEntryQueryDto,
  UpdateTimeEntryAdminDto,
} from './dto/time-entry.dto';
import { TimeEntriesService } from './time-entries.service';

@ApiTags('hr-time-entries')
@ApiBearerAuth('access-token')
// Timesheets are restricted payroll data: admins and supervisors only, for reading as well as approving.
@UseGuards(JwtAuthGuard, ManagerGuard)
@Controller('hr/time-entries')
export class TimeEntriesController {
  constructor(private readonly service: TimeEntriesService) {}

  @Get('kpi')
  @ApiOperation({ summary: 'The figures on top of the list, and the pay cycle it shows' })
  kpi(@Query() query: TimeEntryQueryDto) {
    return this.service.kpi(query);
  }

  @Get('filter-options')
  @ApiOperation({ summary: 'What each filter can be set to, with counts' })
  filterOptions(@Query() query: TimeEntryQueryDto) {
    return this.service.filterOptions(query);
  }

  @Get()
  @ApiOperation({ summary: 'List time entries' })
  list(@Query() query: TimeEntryQueryDto) {
    return this.service.list(query);
  }

  @Get('export')
  @ApiOperation({ summary: 'CSV of every entry matching the list filters' })
  exportCsv(@Query() query: TimeEntryQueryDto) {
    return this.service.exportCsv(query);
  }

  @Post('approve-all-clean')
  @ApiOperation({ summary: 'Approve all clean pending entries' })
  approveAllClean(@CurrentUser() user: AuthUser) {
    return this.service.approveAllClean(user.id);
  }

  @Patch('bulk-approve')
  @ApiOperation({ summary: 'Approve selected time entries' })
  bulkApprove(@Body() dto: BulkApproveTimeEntriesDto, @CurrentUser() user: AuthUser) {
    return this.service.bulkApprove(dto, user.id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Time entry detail' })
  getOne(@Param('id') id: string) {
    return this.service.getOne(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Admin edit time entry' })
  updateAdmin(@Param('id') id: string, @Body() dto: UpdateTimeEntryAdminDto, @CurrentUser() user: AuthUser) {
    return this.service.updateAdmin(id, dto, user.id);
  }

  @Post(':id/approve')
  @ApiOperation({ summary: 'Approve time entry' })
  approve(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.approve(id, user.id);
  }

  @Post(':id/reject')
  @ApiOperation({ summary: 'Reject time entry' })
  reject(@Param('id') id: string, @Body() dto: RejectTimeEntryDto, @CurrentUser() user: AuthUser) {
    return this.service.reject(id, dto, user.id);
  }

  @Post(':id/admin-note')
  @ApiOperation({ summary: 'Save admin note' })
  saveAdminNote(@Param('id') id: string, @Body() dto: SaveAdminNoteDto, @CurrentUser() user: AuthUser) {
    return this.service.saveAdminNote(id, dto, user.id);
  }

  @Post(':id/request-correction')
  @ApiOperation({ summary: 'Request correction on a time entry' })
  requestCorrection(
    @Param('id') id: string,
    @Body() dto: RequestCorrectionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.requestCorrection(id, dto, user.id);
  }

  @Post(':id/notes')
  @ApiOperation({ summary: 'Add note to a time entry' })
  addNote(@Param('id') id: string, @Body() dto: AddTimeEntryNoteDto, @CurrentUser() user: AuthUser) {
    return this.service.addNote(id, dto, user.id);
  }
}
