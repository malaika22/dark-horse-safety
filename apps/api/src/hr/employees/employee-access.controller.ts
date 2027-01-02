import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import {
  ApproveSignUpDto,
  ChangeLoginRoleDto,
  CreateLoginDto,
  EnableLoginDto,
  TurnOffLoginDto,
} from './dto/employee-access.dto';
import { EmployeeAccessService } from './employee-access.service';

/** The login of one employee. Everything here, reading included, is for admins only. */
@ApiTags('hr-employee-access')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('hr/employees/:id/login')
export class EmployeeAccessController {
  constructor(private readonly access: EmployeeAccessService) {}

  @Get()
  @ApiOperation({
    summary: 'The login of this employee, or what is needed to give one',
  })
  show(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.access.show(id, user);
  }

  @Post()
  @ApiOperation({
    summary:
      'Create the login. The temporary password is in this answer only, never again',
  })
  create(
    @Param('id') id: string,
    @Body() dto: CreateLoginDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.access.create(id, dto, user);
  }

  @Post('preview')
  @ApiOperation({
    summary:
      'A short, read-only session as this person, to see the dashboard as they do',
  })
  preview(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.access.preview(id, user);
  }

  @Post('approve')
  @ApiOperation({
    summary:
      'Tie a waiting sign-up to this employee; its password is replaced by a temporary one',
  })
  approve(
    @Param('id') id: string,
    @Body() dto: ApproveSignUpDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.access.approve(id, dto, user);
  }

  @Post('reset')
  @ApiOperation({ summary: 'New temporary password; ends every session' })
  reset(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.access.reset({ employeeId: id }, user);
  }

  @Post('disable')
  @ApiOperation({ summary: 'Turn the login off; ends every session' })
  async disable(
    @Param('id') id: string,
    @Body() dto: TurnOffLoginDto,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.disable({ employeeId: id }, dto.reason, user);
    return this.access.show(id, user);
  }

  @Post('enable')
  @ApiOperation({ summary: 'Turn the login on again' })
  async enable(
    @Param('id') id: string,
    @Body() dto: EnableLoginDto,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.enable({ employeeId: id }, dto, user);
    return this.access.show(id, user);
  }

  @Post('role')
  @ApiOperation({ summary: 'Change the role; counts on the next request' })
  async changeRole(
    @Param('id') id: string,
    @Body() dto: ChangeLoginRoleDto,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.changeRole({ employeeId: id }, dto.role, user);
    return this.access.show(id, user);
  }
}
