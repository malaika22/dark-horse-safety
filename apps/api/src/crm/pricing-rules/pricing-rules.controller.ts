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
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { ExportQueryDto } from '../../common/dto/list-query.dto';
import {
  BulkPricingRuleIdsDto,
  CreatePricingRuleDto,
  PricingRuleListQueryDto,
  UpdatePricingRuleDto,
} from './dto/pricing-rule.dto';
import { PricingRulesService } from './pricing-rules.service';

@ApiTags('crm-pricing-rules')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('crm/pricing-rules')
export class PricingRulesController {
  constructor(private readonly pricingRules: PricingRulesService) {}

  @Get()
  @ApiOperation({ summary: 'List pricing rules' })
  list(@Query() query: PricingRuleListQueryDto) {
    return this.pricingRules.list(query);
  }

  @Get('kpi')
  @ApiOperation({ summary: 'Pricing rules KPI strip' })
  kpi() {
    return this.pricingRules.kpi();
  }

  @Get('side-panels')
  @ApiOperation({ summary: 'Pricing rules list page side panels' })
  sidePanels() {
    return this.pricingRules.sidePanels();
  }

  @Get('export')
  @ApiOperation({ summary: 'Export pricing rules CSV or PDF' })
  export(@Query() query: ExportQueryDto & PricingRuleListQueryDto) {
    return this.pricingRules.exportCsv(query);
  }

  @Post('bulk/delete')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Bulk archive pricing rules' })
  bulkDelete(@Body() dto: BulkPricingRuleIdsDto) {
    return this.pricingRules.bulkDelete(dto.ids);
  }

  @Get('conflict')
  @ApiOperation({
    summary: 'Existing active rate for customer + service (Add Pricing Rule banner)',
  })
  conflict(
    @Query('customerId') customerId?: string,
    @Query('serviceItem') serviceItem?: string,
    @Query('excludeId') excludeId?: string,
  ) {
    return this.pricingRules.conflict(customerId, serviceItem, excludeId);
  }

  @Get('impact')
  @ApiOperation({
    summary: 'Count open quotes that use a customer + service item rate',
  })
  impact(
    @Query('customerId') customerId?: string,
    @Query('serviceItem') serviceItem?: string,
    @Query('effectiveFrom') effectiveFrom?: string,
  ) {
    return this.pricingRules.impact(customerId, serviceItem, effectiveFrom);
  }

  @Post()
  @ApiOperation({ summary: 'Create pricing rule (from an operator: waits for approval)' })
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreatePricingRuleDto,
  ) {
    return this.pricingRules.create(dto, user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Pricing rule detail' })
  get(@Param('id') id: string) {
    return this.pricingRules.getById(id);
  }

  @Get(':id/history')
  @ApiOperation({ summary: 'Pricing rule history events' })
  history(@Param('id') id: string) {
    return this.pricingRules.history(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update pricing rule (operators: only their own, while it waits for approval)' })
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdatePricingRuleDto,
  ) {
    return this.pricingRules.update(id, dto, user);
  }

  @Post(':id/approve')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Approve a pending pricing rule' })
  approve(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.pricingRules.approve(id, user);
  }

  @Post(':id/archive')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Archive pricing rule' })
  archive(@Param('id') id: string) {
    return this.pricingRules.archive(id);
  }

  @Post(':id/duplicate')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Duplicate pricing rule' })
  duplicate(
    @Param('id') id: string,
    @Body() body?: { customerId?: string },
  ) {
    return this.pricingRules.duplicate(id, body?.customerId);
  }
}
