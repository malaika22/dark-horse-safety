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
import { AdminGuard, ManagerGuard } from '../../auth/guards/admin.guard';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { actorLabel } from '../records/safety-input';
import {
  SafetyFormListQueryDto,
  SafetySubmissionListQueryDto,
  UpdateSafetyFormDto,
} from './dto/safety-form.dto';
import { SafetyFormsService } from './safety-forms.service';

@ApiTags('safety-forms')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('safety/forms')
export class SafetyFormsController {
  constructor(
    private readonly service: SafetyFormsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List safety forms' })
  list(@Query() query: SafetyFormListQueryDto) {
    return this.service.list(query);
  }

  @Get(':id/submissions')
  @ApiOperation({
    summary:
      "A form's submissions, newest first, paged, with counts per GoCanvas form",
  })
  submissions(
    @Param('id') id: string,
    @Query() query: SafetySubmissionListQueryDto,
  ) {
    return this.service.submissions(id, query);
  }

  @Get(':id/preview')
  @ApiOperation({
    summary: 'Print preview of one submission with its own answers',
  })
  preview(
    @Param('id') id: string,
    @Query('submissionId') submissionId?: string,
  ) {
    return this.service.preview(id, submissionId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get safety form definition (builder)' })
  one(@Param('id') id: string) {
    return this.service.getOne(id);
  }

  @UseGuards(AdminGuard)
  @Post(':id/publish')
  @ApiOperation({
    summary: 'Put a draft or an archived form on the phones (admins only)',
  })
  publish(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.publish(id, user);
  }

  @UseGuards(AdminGuard)
  @Post(':id/archive')
  @ApiOperation({
    summary:
      'Take a form off the phones (admins only); 409 while a rule or an open job needs it',
  })
  archive(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.archive(id, user);
  }

  @UseGuards(ManagerGuard)
  @Patch(':id')
  @ApiOperation({
    summary:
      'Update safety form definition (not the client GoCanvas forms: 409)',
  })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateSafetyFormDto,
    @CurrentUser() user: AuthUser,
  ) {
    const row = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { firstName: true, lastName: true },
    });
    return this.service.update(
      id,
      dto,
      actorLabel(row?.firstName, row?.lastName, user.email),
    );
  }
}
