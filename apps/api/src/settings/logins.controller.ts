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
import { AdminGuard } from '../auth/guards/admin.guard';
import { JwtAuthGuard } from '../auth/guards/auth.guards';
import {
  CurrentUser,
  type AuthUser,
} from '../common/decorators/current-user.decorator';
import {
  ApproveNewSignUpDto,
  ChangeLoginRoleDto,
  CreateOfficeLoginDto,
  EnableLoginDto,
  TurnOffLoginDto,
} from '../hr/employees/dto/employee-access.dto';
import { EmployeeAccessService } from '../hr/employees/employee-access.service';
import { ListLoginsDto, TieLoginDto } from './dto/logins.dto';
import { LoginsService } from './logins.service';

/** Settings → Users: the real logins. Everything here, reading included, is for admins only. */
@ApiTags('settings-logins')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('settings/logins')
export class LoginsController {
  constructor(
    private readonly logins: LoginsService,
    private readonly access: EmployeeAccessService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Every login that exists; those that need attention first',
  })
  list(@Query() query: ListLoginsDto, @CurrentUser() user: AuthUser) {
    return this.logins.list(query, user);
  }

  @Post()
  @ApiOperation({
    summary:
      'A login for someone who is not an employee. The temporary password is in this answer only, never again',
  })
  create(@Body() dto: CreateOfficeLoginDto, @CurrentUser() user: AuthUser) {
    return this.access.createOffice(dto, user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One login with its history' })
  show(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.logins.show(id, user);
  }

  @Post(':id/reset')
  @ApiOperation({ summary: 'New temporary password; ends every session' })
  reset(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.access.reset({ userId: id }, user);
  }

  @Post(':id/disable')
  @ApiOperation({ summary: 'Turn the login off; ends every session' })
  async disable(
    @Param('id') id: string,
    @Body() dto: TurnOffLoginDto,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.disable({ userId: id }, dto.reason, user);
    return this.logins.show(id, user);
  }

  @Post(':id/enable')
  @ApiOperation({ summary: 'Turn the login on again' })
  async enable(
    @Param('id') id: string,
    @Body() dto: EnableLoginDto,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.enable({ userId: id }, dto, user);
    return this.logins.show(id, user);
  }

  @Post(':id/role')
  @ApiOperation({ summary: 'Change the role; counts on the next request' })
  async changeRole(
    @Param('id') id: string,
    @Body() dto: ChangeLoginRoleDto,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.changeRole({ userId: id }, dto.role, user);
    return this.logins.show(id, user);
  }

  @Post(':id/approve-new')
  @ApiOperation({
    summary:
      'Approve a waiting sign-up as a new technician: makes the employee from it. The temporary password is in this answer only, never again',
  })
  approveNew(
    @Param('id') id: string,
    @Body() dto: ApproveNewSignUpDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.access.approveNew(id, dto, user);
  }

  @Post(':id/refuse')
  @ApiOperation({ summary: 'Refuse a waiting sign-up: turned off, kept' })
  async refuse(
    @Param('id') id: string,
    @Body() dto: TurnOffLoginDto,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.refuseSignUp(id, dto.reason, user);
    return this.logins.show(id, user);
  }

  @Post(':id/tie')
  @ApiOperation({ summary: 'Tie the login to the employee the admin chose' })
  async tie(
    @Param('id') id: string,
    @Body() dto: TieLoginDto,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.tieTo(id, dto.employeeId, user);
    return this.logins.show(id, user);
  }

  @Post(':id/untie')
  @ApiOperation({ summary: 'Take the login off its employee' })
  async untie(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    await this.access.untie(id, user);
    return this.logins.show(id, user);
  }
}
