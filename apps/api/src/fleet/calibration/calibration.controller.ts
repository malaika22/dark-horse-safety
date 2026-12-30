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
import { PrismaService } from '../../prisma/prisma.service';
import { actorLabel } from '../../safety/records/safety-input';
import {
  AdjustFrequencyDto,
  CalibrationListQueryDto,
  CalibrationNoteDto,
  SaveCalibrationDto,
} from './dto/calibration.dto';
import { CalibrationService } from './calibration.service';

@ApiTags('fleet-calibration')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('fleet/calibration')
export class CalibrationController {
  constructor(
    private readonly service: CalibrationService,
    private readonly prisma: PrismaService,
  ) {}

  /** The signed-in user's name for the edit log, never a name from the request. */
  private async actor(user: AuthUser) {
    const row = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { firstName: true, lastName: true, email: true },
    });
    return actorLabel(row?.firstName, row?.lastName, row?.email ?? user.email);
  }

  @Get()
  @ApiOperation({ summary: 'List calibration records' })
  list(@Query() query: CalibrationListQueryDto) {
    return this.service.list(query);
  }

  @Post()
  @ApiOperation({ summary: 'List calibration records (POST body filters)' })
  listPost(@Body() query: CalibrationListQueryDto) {
    return this.service.list(query);
  }

  @Get('kpi')
  @ApiOperation({ summary: 'Calibrations KPI strip' })
  kpi() {
    return this.service.kpi();
  }

  @Post('records')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Record a calibration (admins and supervisors)' })
  async create(@Body() dto: SaveCalibrationDto, @CurrentUser() user: AuthUser) {
    return this.service.create(dto, await this.actor(user), user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Calibration detail' })
  get(@Param('id') id: string) {
    return this.service.getById(id);
  }

  @Post(':id/out-of-service')
  @UseGuards(ManagerGuard)
  @ApiOperation({
    summary: 'Mark calibration out of service (admins and supervisors)',
  })
  async outOfService(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.markOutOfService(id, await this.actor(user));
  }

  @Patch(':id')
  @UseGuards(ManagerGuard)
  @ApiOperation({
    summary:
      'Edit a calibration record (admins and supervisors). A reason is stored with the change.',
  })
  async update(
    @Param('id') id: string,
    @Body() dto: SaveCalibrationDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.update(id, dto, await this.actor(user), user);
  }

  @Post(':id/notes')
  @ApiOperation({
    summary: 'Add a note to a calibration record (any signed-in user)',
  })
  async addNote(
    @Param('id') id: string,
    @Body() dto: CalibrationNoteDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.addNote(id, dto.text, await this.actor(user));
  }

  @Post(':id/adjust-frequency')
  @UseGuards(ManagerGuard)
  @ApiOperation({
    summary: 'Adjust calibration frequency (admins and supervisors)',
  })
  async adjustFrequency(
    @Param('id') id: string,
    @Body() dto: AdjustFrequencyDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.adjustFrequency(id, dto, await this.actor(user));
  }
}
