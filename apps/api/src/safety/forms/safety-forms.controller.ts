import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { ManagerGuard, isAdmin } from '../../auth/guards/admin.guard';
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
@ApiBearerAuth()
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
    summary:
      'Print preview of one submission with its own answers; phones masked, ?reveal=1 shows them to admins only (logged)',
  })
  async preview(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Query('submissionId') submissionId?: string,
    @Query('reveal') reveal?: string,
  ) {
    const admin = await isAdmin(this.prisma, user.id);
    return this.service.preview(
      id,
      submissionId,
      admin && (reveal === '1' || reveal === 'true') ? user : null,
      admin,
    );
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get safety form definition (builder)' })
  one(@Param('id') id: string) {
    return this.service.getOne(id);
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
