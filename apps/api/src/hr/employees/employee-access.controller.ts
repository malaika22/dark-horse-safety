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
    return this.access.reset(id, user);
  }

  @Post('disable')
  @ApiOperation({ summary: 'Turn the login off; ends every session' })
  disable(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.access.disable(id, user);
  }

  @Post('enable')
  @ApiOperation({ summary: 'Turn the login on again' })
  enable(
    @Param('id') id: string,
    @Body() dto: EnableLoginDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.access.enable(id, dto, user);
  }

  @Post('role')
  @ApiOperation({ summary: 'Change the role; counts on the next request' })
  changeRole(
    @Param('id') id: string,
    @Body() dto: ChangeLoginRoleDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.access.changeRole(id, dto.role, user);
  }
}
