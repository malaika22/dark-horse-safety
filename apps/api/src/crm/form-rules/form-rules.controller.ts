import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { CreateFormRuleDto, FormRuleListQueryDto, UpdateFormRuleDto } from './dto/form-rule.dto';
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
