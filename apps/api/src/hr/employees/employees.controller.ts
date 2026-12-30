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
import { AdminGuard, ManagerGuard, isAdmin, isManager } from '../../auth/guards/admin.guard';
import { ListQueryDto } from '../../common/dto/list-query.dto';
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
import { EmployeePhoneService } from './employee-phone.service';
import { EmployeeRecordService } from './employee-record.service';
import { EmployeesService } from './employees.service';
import { RestrictedService } from './restricted.service';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';

@ApiTags('hr-employees')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@UseInterceptors(HidePayInterceptor)
// Writes are ManagerGuard (admins and supervisors); reads stay open to portal roles (client question).
@Controller('hr/employees')
export class EmployeesController {
  constructor(
    private readonly service: EmployeesService,
    private readonly records: EmployeeRecordService,
    private readonly phone: EmployeePhoneService,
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
  @ApiOperation({ summary: 'Employee page header and overview; no restricted fields for any role' })
  async getOne(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    const [manager, admin] = await Promise.all([isManager(this.prisma, user.id), isAdmin(this.prisma, user.id)]);
    return this.service.getOne(id, { manager, admin });
  }

  @Get(':id/jobs')
  @ApiOperation({ summary: 'Jobs the person was assigned to, newest first; their hours for admins and supervisors only' })
  async jobs(@Param('id') id: string, @Query() query: ListQueryDto, @CurrentUser() user: AuthUser) {
    return this.records.jobs(id, query, await isManager(this.prisma, user.id));
  }

  @Get(':id/tickets')
  @ApiOperation({ summary: "What customers were billed on the person's sales tickets, newest first. Not pay." })
  tickets(@Param('id') id: string, @Query() query: ListQueryDto) {
    return this.records.tickets(id, query);
  }

  @Get(':id/time')
  // Timesheets: admins and supervisors only, as on hr/time-entries.
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Time entries by pay cycle, newest first; a page is a number of cycles' })
  time(@Param('id') id: string, @Query() query: ListQueryDto) {
    return this.records.time(id, query);
  }

  @Get(':id/forms')
  @ApiOperation({ summary: 'Forms tied to the person; ratings and time corrections for admins and supervisors only' })
  async forms(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.records.forms(id, await isManager(this.prisma, user.id));
  }

  @Get(':id/training')
  @ApiOperation({ summary: 'Training records, newest first; SSE scores for admins and supervisors only' })
  async training(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.records.training(id, await isManager(this.prisma, user.id));
  }

  @Get(':id/time-off')
  @ApiOperation({ summary: 'Time off, newest first; leave types for admins and supervisors only' })
  async timeOff(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.records.timeOff(id, await isManager(this.prisma, user.id));
  }

  @Get(':id/equipment')
  @ApiOperation({ summary: "Assets on the person's truck, and equipment noted as given to them" })
  equipment(@Param('id') id: string) {
    return this.records.equipment(id);
  }

  @Get(':id/phone-app')
  // Where someone lives and has been: admins only, as for home address requests.
  @UseGuards(AdminGuard)
  @ApiOperation({ summary: 'What the phone app holds of the person: sign-up, home location, requests, phones and the places sent' })
  phoneApp(@Param('id') id: string) {
    return this.phone.show(id);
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
  @UseGuards(AdminGuard)
  @ApiOperation({
    summary:
      'Admins only: pay, personal phone, address, birth date and the like; edits are logged',
  })
  restrictedFields(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.restricted.forEmployee(id, user);
  }

  @Patch(':id/restricted')
  @UseGuards(AdminGuard)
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
      'Admins only: pay checks from the payroll handoff, newest first, with gross, ADP pay rate and payment',
  })
  async payChecks(@Param('id') id: string) {
    const [checks, extras] = await Promise.all([
      this.service.payChecks(id),
      this.restricted.payCheckExtras(id),
    ]);
    return {
      data: checks.data.map((check) => ({
        ...check,
        payRates: '',
        payment: '',
        ...extras.get(check.checkDate.slice(0, 10)),
      })),
    };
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
