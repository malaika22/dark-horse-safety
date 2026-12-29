import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminGuard, ManagerGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { CreateFormRuleDto, FormRuleListQueryDto, StartCheckDto, TestFormRulesDto, UpdateFormRuleDto } from './dto/form-rule.dto';
import { FormRulesService } from './form-rules.service';

@ApiTags('crm-form-rules')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('crm/form-rules')
export class FormRulesController {
  constructor(private readonly formRules: FormRulesService) {}

  @Get()
  @ApiOperation({ summary: 'Required-form rules, by customer and form' })
  list(@Query() query: FormRuleListQueryDto) {
    return this.formRules.list(query);
  }

  @Get('options')
  @ApiOperation({ summary: 'The forms and job types a rule can name' })
  options() {
    return this.formRules.options();
  }

  @Get('test')
  @ApiOperation({ summary: 'Which forms a job would be asked for, and by which rule' })
  test(@Query() query: TestFormRulesDto) {
    return this.formRules.test(query);
  }

  @Get('start-check')
  @ApiOperation({ summary: 'Whether work is refused while a before-work form is missing' })
  startCheck() {
    return this.formRules.startCheck();
  }

  @Patch('start-check')
  @UseGuards(AdminGuard)
  @ApiOperation({ summary: 'Refuse to start work while a before-work form is missing, or only warn' })
  setStartCheck(@Body() dto: StartCheckDto, @CurrentUser() user: AuthUser) {
    return this.formRules.setStartCheck(dto.on, user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One required-form rule' })
  get(@Param('id') id: string) {
    return this.formRules.getById(id);
  }

  @Post()
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Add a required-form rule' })
  create(@Body() dto: CreateFormRuleDto, @CurrentUser() user: AuthUser) {
    return this.formRules.create(dto, user);
  }

  @Patch(':id')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Change a required-form rule, or turn it on or off' })
  update(@Param('id') id: string, @Body() dto: UpdateFormRuleDto, @CurrentUser() user: AuthUser) {
    return this.formRules.update(id, dto, user);
  }

  @Post(':id/archive')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Delete a required-form rule (it stays in the database)' })
  archive(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.formRules.archive(id, user);
  }
}
