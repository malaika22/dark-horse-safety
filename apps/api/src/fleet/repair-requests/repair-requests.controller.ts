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
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import {
  CancelRepairDto,
  CreateRepairDto,
  RepairListQueryDto,
  RepairNoteDto,
  RepairPartDto,
  ResolveRepairDto,
  UpdateRepairDto,
} from './dto/repair-request.dto';
import { RepairRequestsService } from './repair-requests.service';

@ApiTags('fleet-repair-requests')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('fleet/repair-requests')
export class RepairRequestsController {
  constructor(private readonly service: RepairRequestsService) {}

  @Get()
  @ApiOperation({ summary: 'List repair requests' })
  list(@Query() query: RepairListQueryDto) {
    return this.service.list(query);
  }

  @Post()
  @ApiOperation({ summary: 'List repair requests (POST body filters)' })
  listPost(@Body() query: RepairListQueryDto) {
    return this.service.list(query);
  }

  @Get('kpi')
  @ApiOperation({ summary: 'Repair requests KPI strip' })
  kpi() {
    return this.service.kpi();
  }

  @Get('workflow')
  @ApiOperation({ summary: 'Repair workflow columns' })
  workflow() {
    return this.service.workflow();
  }

  @Post('records')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Create a repair request' })
  async create(@Body() dto: CreateRepairDto, @CurrentUser() user: AuthUser) {
    return this.service.create(dto, await this.service.actorName(user));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Repair request detail' })
  get(@Param('id') id: string) {
    return this.service.getById(id);
  }

  @Patch(':id')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Update repair request (admins and supervisors)' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateRepairDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.update(id, dto, await this.service.actorName(user));
  }

  @Post(':id/cancel')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Cancel repair request (admins and supervisors)' })
  async cancel(
    @Param('id') id: string,
    @Body() _dto: CancelRepairDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.cancel(id, await this.service.actorName(user));
  }

  @Post(':id/resolve')
  @UseGuards(ManagerGuard)
  @ApiOperation({
    summary:
      'Resolve / close repair request and return the asset (admins and supervisors)',
  })
  async resolve(
    @Param('id') id: string,
    @Body() dto: ResolveRepairDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.resolve(id, dto, await this.service.actorName(user));
  }

  @Post(':id/parts')
  @UseGuards(ManagerGuard)
  @ApiOperation({
    summary:
      'Add a part line and mark the request awaiting parts (admins and supervisors)',
  })
  async addPart(
    @Param('id') id: string,
    @Body() dto: RepairPartDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.addPart(id, dto, await this.service.actorName(user));
  }

  @Post(':id/notes')
  @ApiOperation({ summary: 'Add a note to the repair timeline (any signed-in user)' })
  async addNote(
    @Param('id') id: string,
    @Body() dto: RepairNoteDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.addNote(id, dto, await this.service.actorName(user));
  }
}
