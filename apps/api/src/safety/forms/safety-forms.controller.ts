import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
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
  CheckSafetyFormDto,
  CreateSafetyFormDto,
  FiledListQueryDto,
  SafetyFormListQueryDto,
  SafetySubmissionListQueryDto,
  UpdateSafetyFormDto,
} from './dto/safety-form.dto';
import { FiledListService } from './filed-list.service';
import { SafetyFormsService } from './safety-forms.service';

@ApiTags('safety-forms')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('safety/forms')
export class SafetyFormsController {
  constructor(
    private readonly service: SafetyFormsService,
    private readonly prisma: PrismaService,
    private readonly filedList: FiledListService,
  ) {}

  private async actor(user: AuthUser) {
    const row = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { firstName: true, lastName: true },
    });
    return actorLabel(row?.firstName, row?.lastName, user.email);
  }

  @Get()
  @ApiOperation({ summary: 'List safety forms' })
  list(@Query() query: SafetyFormListQueryDto) {
    return this.service.list(query);
  }

  @UseGuards(AdminGuard)
  @Post()
  @ApiOperation({
    summary:
      'Start a form for technicians, as a draft without questions (admins only)',
  })
  async create(
    @Body() dto: CreateSafetyFormDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.create(dto.title, user, await this.actor(user));
  }

  @UseGuards(AdminGuard)
  @Get('templates')
  @ApiOperation({
    summary:
      'The ready templates with their questions, and the forms already made from each (admins only)',
  })
  templates() {
    return this.service.templates();
  }

  @UseGuards(AdminGuard)
  @Post('templates/:code')
  @ApiOperation({
    summary:
      'Start a form from a ready template, as a draft with all its questions (admins only)',
  })
  async createFromTemplate(
    @Param('code') code: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.createFromTemplate(code, user, await this.actor(user));
  }

  @UseGuards(ManagerGuard)
  @Post('check')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Why the phone could not use these questions, each with its section and question; nothing is saved',
  })
  check(@Body() dto: CheckSafetyFormDto) {
    return this.service.check(dto.sections);
  }

  @Get('client')
  @ApiOperation({
    summary: "The client's old forms by name, with how many were filed on each",
  })
  clientForms() {
    return this.filedList.clientForms();
  }

  @Get('filed')
  @ApiOperation({
    summary: 'Every filed form, the client history included, newest first, paged',
  })
  filed(@Query() query: FiledListQueryDto) {
    return this.filedList.list(query);
  }

  @Get('filed/export')
  @ApiOperation({ summary: 'The filtered list of filed forms as CSV' })
  filedCsv(@Query() query: FiledListQueryDto) {
    return this.filedList.csv(query);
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

  @Get(':id/versions')
  @ApiOperation({
    summary:
      'Every version of a form that was on the phones: who published it, what changed, and how many were filed on it',
  })
  versions(@Param('id') id: string) {
    return this.service.versions(id);
  }

  @Get(':id/versions/:version')
  @ApiOperation({ summary: 'The questions as one version of a form had them' })
  version(@Param('id') id: string, @Param('version') version: string) {
    return this.service.version(id, version);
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
  async publish(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.publish(id, user, await this.actor(user));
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
  @Delete(':id')
  @ApiOperation({
    summary:
      'Delete a draft (its maker or an admin); 409 with the reason once it was on the phones or anything points at it',
  })
  remove(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.remove(id, user);
  }

  @UseGuards(ManagerGuard)
  @Patch(':id')
  @ApiOperation({
    summary:
      'Change a form or its settings; one that is on the phones becomes a new version and is for admins only (not the client GoCanvas forms: 409)',
  })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateSafetyFormDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.update(id, dto, user, await this.actor(user));
  }
}
