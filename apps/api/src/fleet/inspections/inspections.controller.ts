import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import {
  ApproveInspectionDto,
  BulkReviewDto,
  CreateCorrectiveActionDto,
  CreateInspectionRecordDto,
  CreateRepairFromInspectionDto,
  EditInspectionDto,
  InspectionListQueryDto,
  InspectionNoteDto,
  ReinspectDto,
} from './dto/inspection.dto';
import { InspectionsService } from './inspections.service';

@ApiTags('fleet-inspections')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('fleet/inspections')
export class InspectionsController {
  constructor(private readonly service: InspectionsService) {}

  @Get()
  @ApiOperation({ summary: 'List fleet inspections' })
  list(@Query() query: InspectionListQueryDto) {
    return this.service.list(query);
  }

  @Post()
  @ApiOperation({ summary: 'List fleet inspections (POST body filters)' })
  listPost(@Body() query: InspectionListQueryDto) {
    return this.service.list(query);
  }

  @Get('kpi')
  @ApiOperation({ summary: 'Inspections KPI strip' })
  kpi() {
    return this.service.kpi();
  }

  @Post('bulk-review')
  @UseGuards(ManagerGuard)
  @ApiOperation({
    summary: 'Mark inspections reviewed (admins and supervisors)',
  })
  async bulkReview(@Body() dto: BulkReviewDto, @CurrentUser() user: AuthUser) {
    return this.service.bulkMarkReviewed(
      dto,
      await this.service.actorName(user),
    );
  }

  @Get('form-options')
  @ApiOperation({
    summary: 'Assets, inspectors, and checklists for a new record',
  })
  formOptions() {
    return this.service.formOptions();
  }

  @Post('records')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Create an inspection record' })
  createRecord(@Body() dto: CreateInspectionRecordDto) {
    return this.service.createRecord(dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Inspection detail' })
  get(@Param('id') id: string) {
    return this.service.getById(id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @UseGuards(ManagerGuard)
  @ApiOperation({
    summary:
      'Mark an inspection made in the app as reviewed. 409 when it was reviewed or changed since, or for a client form',
  })
  async approve(
    @Param('id') id: string,
    @Body() dto: ApproveInspectionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.approve(
      id,
      dto.version,
      await this.service.actorName(user),
    );
  }

  @Post(':id/corrective-action')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Create corrective action from inspection' })
  createCorrectiveAction(
    @Param('id') id: string,
    @Body() dto: CreateCorrectiveActionDto,
  ) {
    return this.service.createCorrectiveAction(id, dto);
  }

  @Post(':id/reinspect')
  @UseGuards(ManagerGuard)
  @ApiOperation({
    summary: 'Create re-inspection draft from failed inspection',
  })
  async reinspect(
    @Param('id') id: string,
    @Body() dto: ReinspectDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.reinspect(id, dto, await this.service.actorName(user));
  }

  @Patch(':id')
  @UseGuards(ManagerGuard)
  @ApiOperation({
    summary:
      'Edit submitted inspection (reason required; admins and supervisors)',
  })
  async edit(
    @Param('id') id: string,
    @Body() dto: EditInspectionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.edit(id, dto, await this.service.actorName(user));
  }

  @Post(':id/notes')
  @ApiOperation({ summary: 'Add a note (append-only; any signed-in user)' })
  async addNote(
    @Param('id') id: string,
    @Body() dto: InspectionNoteDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.addNote(
      id,
      dto.text,
      await this.service.actorName(user),
    );
  }

  @Post(':id/repair')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Create repair request from inspection' })
  createRepair(
    @Param('id') id: string,
    @Body() dto: CreateRepairFromInspectionDto,
  ) {
    return this.service.createRepair(id, dto);
  }
}
