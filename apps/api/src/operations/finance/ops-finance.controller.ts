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
import {
  CreatePurchaseOrderDto,
  BillingListQueryDto,
  MarkBillingReviewedDto,
  NetsuiteListQueryDto,
  PurchaseOrderListQueryDto,
} from './dto/ops-finance.dto';
import { OpsFinanceService } from './ops-finance.service';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';

@ApiTags('operations-finance')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('operations')
export class OpsFinanceController {
  constructor(private readonly service: OpsFinanceService) {}

  @Get('billing')
  @ApiOperation({ summary: 'Billing: every view with its count and money, and one page of ?view (?cycleId=all for every date)' })
  billing(@Query() query: BillingListQueryDto) {
    return this.service.billingOverview(query);
  }

  @Get('billing/:id')
  @ApiOperation({ summary: 'Billing of one ticket; the query is the list it was opened from (?cycleId=current for the cycle the page opens on)' })
  billingDetail(@Param('id') id: string, @Query() list: BillingListQueryDto) {
    return this.service.billingDetail(id, list);
  }

  @Patch('billing/:id')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Mark reviewed / update NetSuite correction (admins and supervisors)' })
  markBilling(
    @Param('id') id: string,
    @Body() dto: MarkBillingReviewedDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.markBillingReviewed(id, dto, user);
  }

  @Get('purchase-orders/options')
  @ApiOperation({ summary: 'Add PO form options' })
  poOptions() {
    return this.service.purchaseOrderFormOptions();
  }

  @Get('purchase-orders/work-orders')
  @ApiOperation({ summary: 'Add PO form: work order search' })
  poWorkOrders(@Query('q') q?: string) {
    return this.service.purchaseOrderWorkOrders(q);
  }

  @Get('purchase-orders')
  @ApiOperation({
    summary: 'Purchase orders list (paged; ?workOrderId= for one work order)',
  })
  purchaseOrders(@Query() query: PurchaseOrderListQueryDto) {
    return this.service.purchaseOrdersOverview(query);
  }

  @Get('purchase-orders/:key')
  @ApiOperation({ summary: 'Purchase order detail (PO number)' })
  purchaseOrder(@Param('key') key: string) {
    return this.service.purchaseOrderDetail(key);
  }

  @Post('purchase-orders')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Create purchase order (admins and supervisors)' })
  createPo(@Body() dto: CreatePurchaseOrderDto, @CurrentUser() user: AuthUser) {
    return this.service.createPurchaseOrder(dto, user);
  }

  @Get('netsuite')
  @ApiOperation({ summary: 'NetSuite handoff queue (paged)' })
  netsuite(@Query() query: NetsuiteListQueryDto) {
    return this.service.netsuiteOverview(query);
  }

  @Post('netsuite/export-ready')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Export all ready tickets to NetSuite (409: NetSuite is not connected)' })
  exportReady() {
    return this.service.exportAllReady();
  }

  @Get('netsuite/:id/error')
  @ApiOperation({ summary: 'NetSuite send error detail' })
  netsuiteError(@Param('id') id: string) {
    return this.service.netsuiteError(id);
  }

  @Post('netsuite/:id/follow-up')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Mark a recorded NetSuite error for follow-up' })
  followUp(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.markNetsuiteFollowUp(id, user);
  }

  @Post('netsuite/:id/retry')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Retry a failed NetSuite send (409: NetSuite is not connected)' })
  retry(@Param('id') id: string) {
    return this.service.retryNetsuiteSend(id);
  }

  @Post('netsuite/:id/send')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Send one ready ticket to NetSuite (409: not ready, or NetSuite is not connected)' })
  send(@Param('id') id: string) {
    return this.service.markNetsuiteSent(id);
  }
}
