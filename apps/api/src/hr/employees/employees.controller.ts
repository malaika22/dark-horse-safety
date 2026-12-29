import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { AdminGuard, ManagerGuard, isManager } from '../../auth/guards/admin.guard';
import { HidePayInterceptor } from './hide-pay.interceptor';
import {
  AddNoteDto,
  AddTrainingDto,
  BulkAssignDto,
  CreateEmployeeDto,
  EmployeeQueryDto,
  StartOffboardingDto,
  UpdateEmployeeDto,
  UpdateOffboardingDto,
} from './dto/employee.dto';
import { PrismaService } from '../../prisma/prisma.service';
import { EmployeesService } from './employees.service';
import { RestrictedService } from './restricted.service';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';

@ApiTags('hr-employees')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@UseInterceptors(HidePayInterceptor)
// Writes are ManagerGuard (admins and supervisors); reads stay open to portal roles (client question).
@Controller('hr/employees')
export class EmployeesController {
  constructor(
    private readonly service: EmployeesService,
    private readonly restricted: RestrictedService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('kpi')
  @ApiOperation({ summary: 'Employee list KPIs' })
  kpi() {
    return this.service.kpi();
  }

  @Get('filter-options')
  @ApiOperation({ summary: 'Filter dropdown options for employees' })
  filterOptions() {
    return this.service.filterOptions();
  }

  @Get()
  @ApiOperation({ summary: 'List employees' })
  list(@Query() query: EmployeeQueryDto) {
    return this.service.list(query);
  }

  @Get('export')
  @ApiOperation({ summary: 'CSV of every employee matching the list filters' })
  exportCsv(@Query() query: EmployeeQueryDto) {
    return this.service.exportCsv(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Employee detail; leave types for admins and supervisors only' })
  async getOne(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.getOne(id, await isManager(this.prisma, user.id));
  }

  @Post()
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Create employee' })
  create(@Body() dto: CreateEmployeeDto, @CurrentUser() user: AuthUser) {
    return this.service.create(dto, user);
  }

  @Patch('bulk-assign')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Bulk assign supervisor / crew / training' })
  bulkAssign(@Body() dto: BulkAssignDto) {
    return this.service.bulkAssign(dto);
  }

  @Patch(':id')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Update employee' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.update(id, dto, user);
  }

  @Post(':id/notes')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Add employee note' })
  addNote(@Param('id') id: string, @Body() dto: AddNoteDto) {
    return this.service.addNote(id, dto);
  }

  @Post(':id/training')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Add training / cert record' })
  addTraining(@Param('id') id: string, @Body() dto: AddTrainingDto) {
    return this.service.addTraining(id, dto);
  }

  @Post(':id/reset-password')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Trigger password reset for linked user' })
  resetPassword(@Param('id') id: string) {
    return this.service.resetPassword(id);
  }

  @Post(':id/offboarding/start')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Start offboarding checklist' })
  startOffboarding(@Param('id') id: string, @Body() dto: StartOffboardingDto) {
    return this.service.startOffboarding(id, dto);
  }

  @Get(':id/restricted')
  @ApiOperation({
    summary:
      'Restricted supplement fields, masked; ?reveal=1 shows full values to admins only',
  })
  restrictedFields(
    @Param('id') id: string,
    @Query('reveal') reveal: string | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    return this.restricted.forEmployee(
      id,
      user,
      reveal === '1' || reveal === 'true',
    );
  }

  @Patch(':id/restricted')
  @ApiOperation({
    summary:
      'Admins only: change restricted fields; an empty value goes back to the delivered one',
  })
  updateRestricted(
    @Param('id') id: string,
    @Body('fields') fields: unknown,
    @CurrentUser() user: AuthUser,
  ) {
    return this.restricted.update(id, user, fields);
  }

  @Get(':id/pay-checks')
  @UseGuards(AdminGuard)
  @ApiOperation({
    summary:
      'Admins only: pay checks from the payroll handoff, newest first; gross, ADP pay rate and payment are masked unless ?reveal=1',
  })
  async payChecks(
    @Param('id') id: string,
    @Query('reveal') reveal: string | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    const revealed = reveal === '1' || reveal === 'true';
    const [checks, extras] = await Promise.all([
      this.service.payChecks(id, revealed),
      this.restricted.payCheckExtras(id, user, revealed),
    ]);
    return {
      data: checks.data.map((check) => ({
        ...check,
        payRates: '',
        payment: '',
        ...extras.get(check.checkDate.slice(0, 10)),
      })),
      revealed,
    };
  }

  @Get(':id/sse')
  @ApiOperation({ summary: 'SSE / mentor rating forms this person is the SSE or the mentor on' })
  async sse(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.sseForms(id, await isManager(this.prisma, user.id));
  }

  @Get(':id/expenses')
  @ApiOperation({ summary: "Card expenses whose rep name is this person's name or a spelling the person name map gives for them (none when the name is shared)" })
  expenses(@Param('id') id: string) {
    return this.service.expenses(id);
  }

  @Get(':id/offboarding')
  @ApiOperation({ summary: 'Get offboarding checklist' })
  getOffboarding(@Param('id') id: string) {
    return this.service.getOffboarding(id);
  }

  @Patch(':id/offboarding')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Update offboarding checklist' })
  updateOffboarding(
    @Param('id') id: string,
    @Body() dto: UpdateOffboardingDto,
  ) {
    return this.service.updateOffboarding(id, dto);
  }

  @Get(':id/termination-preview')
  @ApiOperation({ summary: 'Termination confirmation payload' })
  terminationPreview(@Param('id') id: string) {
    return this.service.terminationPreview(id);
  }

  @Post(':id/terminate')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Complete employee termination' })
  terminate(@Param('id') id: string) {
    return this.service.terminate(id);
  }
}
