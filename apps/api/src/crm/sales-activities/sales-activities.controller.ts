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
import { ManagerGuard, refuseUnlessManager } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import { ExportQueryDto } from '../../common/dto/list-query.dto';
import { parseCrmRecordStatus } from '../../common/utils/crm-status.util';
import {
  CreateSalesActivityDto,
  FollowUpDto,
  SalesActivityListQueryDto,
  UpdateSalesActivityDto,
} from './dto/sales-activity.dto';
import { SalesActivitiesService } from './sales-activities.service';

@ApiTags('crm-sales-activities')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('crm/sales-activities')
export class SalesActivitiesController {
  constructor(private readonly salesActivities: SalesActivitiesService) {}

  @Get()
  @ApiOperation({ summary: 'List sales activities' })
  list(@Query() query: SalesActivityListQueryDto) {
    return this.salesActivities.list(query);
  }

  @Get('kpi')
  @ApiOperation({ summary: 'Sales activities KPI strip' })
  kpi() {
    return this.salesActivities.kpi();
  }

  @Get('summary')
  @ApiOperation({ summary: 'Sales activity summary analytics' })
  summary() {
    return this.salesActivities.summary();
  }

  @Get('export')
  @ApiOperation({ summary: 'Export sales activities CSV' })
  export(@Query() query: ExportQueryDto & SalesActivityListQueryDto) {
    return this.salesActivities.exportCsv(query);
  }

  @Post()
  @ApiOperation({ summary: 'Log sales activity' })
  create(@Body() dto: CreateSalesActivityDto) {
    return this.salesActivities.create(dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Sales activity detail' })
  get(@Param('id') id: string) {
    return this.salesActivities.getById(id);
  }

  @Get(':id/overview')
  @ApiOperation({ summary: 'Sales activity page: the activity with its customer, other activity and what came after' })
  overview(@Param('id') id: string) {
    return this.salesActivities.overview(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update sales activity' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateSalesActivityDto,
    @CurrentUser() user: AuthUser,
  ) {
    refuseUnlessManager(user, parseCrmRecordStatus(dto.status) === 'ARCHIVED');
    return this.salesActivities.update(id, dto);
  }

  @Post(':id/follow-up')
  @ApiOperation({ summary: 'Set follow-up on sales activity' })
  followUp(@Param('id') id: string, @Body() dto: FollowUpDto) {
    return this.salesActivities.followUp(id, dto);
  }

  @Post(':id/archive')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Archive (soft-delete) sales activity' })
  archive(@Param('id') id: string) {
    return this.salesActivities.archive(id);
  }
}
