import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import {
  AssignTrainingDto,
  CreateCertificateDto,
  CreateSsePairingDto,
  CreateTrainingRecordDto,
  TrainingQueryDto,
} from './dto/training.dto';
import { TrainingService } from './training.service';

@ApiTags('hr-training')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
// Writes: admins and supervisors (who else may add training data is a client question); reads stay open.
@Controller('hr/training')
export class TrainingController {
  constructor(private readonly service: TrainingService) {}

  @Get('dashboard')
  @ApiOperation({ summary: 'Training dashboard KPIs, records, widgets' })
  dashboard() {
    return this.service.getDashboard();
  }

  @Get('records')
  @ApiOperation({ summary: 'List training records' })
  listRecords(@Query() query: TrainingQueryDto) {
    return this.service.listRecords(query);
  }

  @Get('records/export')
  @ApiOperation({ summary: 'Every training record matching the list filters, as CSV' })
  exportRecords(@Query() query: TrainingQueryDto) {
    return this.service.exportRecords(query);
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
  @ApiOperation({ summary: 'SSE programme dashboard' })
  sseDashboard() {
    return this.service.getSseDashboard();
  }

  @Post('sse')
  @ApiOperation({ summary: 'Create SSE mentor-mentee pairing' })
  @UseGuards(ManagerGuard)
  createSse(@Body() dto: CreateSsePairingDto) {
    return this.service.createSsePairing(dto);
  }
}
