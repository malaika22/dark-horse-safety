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
  InvoiceNotesDto,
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

  @Patch('billing/:id/notes')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Notes about invoicing one ticket, and its number in NetSuite (admins and supervisors)' })
  saveNotes(@Param('id') id: string, @Body() dto: InvoiceNotesDto) {
    return this.service.saveInvoiceNotes(id, dto);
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
}
