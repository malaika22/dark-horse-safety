import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { ManagerGuard, isManager } from '../../auth/guards/admin.guard';
import {
  AssignTrainingDto,
  CreateCertificateDto,
  CreateSsePairingDto,
  CreateTrainingRecordDto,
  TrainingQueryDto,
} from './dto/training.dto';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { TrainingService } from './training.service';

@ApiTags('hr-training')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
// Writes: admins and supervisors (who else may add training data is a client question); reads stay open.
@Controller('hr/training')
export class TrainingController {
  constructor(
    private readonly service: TrainingService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('dashboard')
  @ApiOperation({ summary: 'Training totals, most-taken courses, open assignments and certificates added in the app' })
  dashboard() {
    return this.service.getDashboard();
  }

  @Get('records')
  @ApiOperation({ summary: 'List training records' })
  async listRecords(@Query() query: TrainingQueryDto, @CurrentUser() user: AuthUser) {
    return this.service.listRecords(query, await isManager(this.prisma, user.id));
  }

  @Get('records/filters')
  @ApiOperation({ summary: 'How many training records each filter choice gives, with the other filters as they are' })
  recordFilters(@Query() query: TrainingQueryDto) {
    return this.service.recordFilters(query);
  }

  @Get('records/export')
  @ApiOperation({ summary: 'Every training record matching the list filters, as CSV' })
  async exportRecords(@Query() query: TrainingQueryDto, @CurrentUser() user: AuthUser) {
    return this.service.exportRecords(query, await isManager(this.prisma, user.id));
  }

  @Get('courses')
  @ApiOperation({ summary: 'List training courses' })
  listCourses() {
    return this.service.listCourses();
  }

  @Post('records')
  @ApiOperation({ summary: 'Create training record' })
  @UseGuards(ManagerGuard)
  createRecord(@Body() dto: CreateTrainingRecordDto) {
    return this.service.createRecord(dto);
  }

  @Post('assign')
  @ApiOperation({ summary: 'Assign training to technicians' })
  @UseGuards(ManagerGuard)
  assign(@Body() dto: AssignTrainingDto) {
    return this.service.assign(dto);
  }

  @Post('certificates')
  @ApiOperation({ summary: 'Create certificate record' })
  @UseGuards(ManagerGuard)
  createCertificate(@Body() dto: CreateCertificateDto) {
    return this.service.createCertificate(dto);
  }

  @Get('sse')
  @ApiOperation({ summary: 'SSE rating forms, pairs and mentor averages; ratings and comments for admins and supervisors only' })
  async sseDashboard(@CurrentUser() user: AuthUser) {
    return this.service.getSseDashboard(await isManager(this.prisma, user.id));
  }

  @Post('sse')
  @ApiOperation({ summary: 'Create SSE mentor-mentee pairing' })
  @UseGuards(ManagerGuard)
  createSse(@Body() dto: CreateSsePairingDto) {
    return this.service.createSsePairing(dto);
  }
}
