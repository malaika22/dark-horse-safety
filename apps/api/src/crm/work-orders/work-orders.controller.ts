import {
  Body,
  Controller,
  Delete,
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
  AttachPurchaseOrderDto,
  CancelWorkOrderDto,
  CreateWorkOrderDto,
  ExportJobPacketDto,
  AllowStartDto,
  HoldCancelWorkOrderDto,
  JobEquipmentDto,
  ReleaseWorkOrderDto,
  RequestDocumentDto,
  RequestPurchaseOrderDto,
  UpdateWorkOrderDto,
  WorkOrderListQueryDto,
} from './dto/work-order.dto';
import { JobEditService } from './job-edit.service';
import { WorkOrdersService } from './work-orders.service';
import { isAdmin, ManagerGuard } from '../../auth/guards/admin.guard';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';

@ApiTags('crm-work-orders')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('crm/work-orders')
export class WorkOrdersController {
  constructor(
    private readonly workOrders: WorkOrdersService,
    private readonly prisma: PrismaService,
    private readonly edits: JobEditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List work orders (ops-enriched rows)' })
  list(@Query() query: WorkOrderListQueryDto) {
    return this.workOrders.list(query);
  }

  @Get('filters')
  @ApiOperation({ summary: 'Figures and filter choices of the work order list, each with its number of jobs' })
  filters(@Query() query: WorkOrderListQueryDto) {
    return this.workOrders.filters(query);
  }

  @Get('kpi')
  @ApiOperation({ summary: 'Work orders KPI strip' })
  kpi() {
    return this.workOrders.kpi();
  }

  @Get('form-options')
  @ApiOperation({ summary: 'Create work-order form options' })
  formOptions() {
    return this.workOrders.formOptions();
  }

  @Get('form-options/search')
  @ApiOperation({
    summary:
      'Create form pickers: customers, locations, quotes or technicians matching q (or one id)',
  })
  formSearch(
    @Query('kind') kind?: string,
    @Query('q') q?: string,
    @Query('id') id?: string,
    @Query('customerId') customerId?: string,
  ) {
    return this.workOrders.formSearch({ kind, q, id, customerId });
  }

  // Writes: admins and supervisors only (ManagerGuard), as on the Fleet and HR screens. Reads stay open.
  @Post()
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Create work order' })
  create(@Body() dto: CreateWorkOrderDto, @CurrentUser() user: AuthUser) {
    return this.workOrders.create(dto, user);
  }

  @Get(':id/packet')
  @ApiOperation({
    summary: 'Job packet detail aggregate; the pay summary for admins only',
  })
  async jobPacket(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.workOrders.jobPacket(id, await isAdmin(this.prisma, user.id));
  }

  @Get(':id/equipment-readiness')
  @ApiOperation({ summary: 'The equipment the rules ask for on this job, against its trucks and the equipment on it' })
  equipmentReadiness(@Param('id') id: string) {
    return this.workOrders.equipmentReadiness(id);
  }

  @Get(':id/overview')
  @ApiOperation({ summary: 'What the forms say was done, how to reach contact and site, and the jobs around this one' })
  overview(@Param('id') id: string) {
    return this.workOrders.overview(id);
  }

  @Get(':id/hours-by-pay-cycle')
  @ApiOperation({ summary: 'Hours by pay cycle for work order' })
  hoursByPayCycle(@Param('id') id: string) {
    return this.workOrders.hoursByPayCycle(id);
  }

  @Get(':id/po-status')
  @ApiOperation({ summary: 'PO required gate status for NetSuite / invoicing' })
  poStatus(@Param('id') id: string) {
    return this.workOrders.poStatus(id);
  }

  @Post(':id/export-packet')
  @ApiOperation({ summary: 'Export / preview job packet sections' })
  exportPacket(@Param('id') id: string, @Body() dto: ExportJobPacketDto) {
    return this.workOrders.exportPacket(id, dto);
  }

  @Get(':id/cancel-preview')
  @ApiOperation({ summary: 'Cancel work order preview / blocked gate' })
  cancelPreview(@Param('id') id: string) {
    return this.workOrders.cancelPreview(id);
  }

  @Get(':id/edit')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'What the Edit work order form starts from, and what can\'t be changed any more' })
  openEdit(@Param('id') id: string) {
    return this.edits.open(id);
  }

  @Post(':id/check-edit')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'What saving this edit would say, while the form is filled in; nothing is saved' })
  checkEdit(@Param('id') id: string, @Body() dto: UpdateWorkOrderDto, @CurrentUser() user: AuthUser) {
    return this.workOrders.checkEdit(id, dto, user);
  }

  @Post(':id/hold')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Hold work order (requires reason)' })
  hold(
    @Param('id') id: string,
    @Body() dto: HoldCancelWorkOrderDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.workOrders.hold(id, dto, user);
  }

  @Post(':id/allow-start')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Let the work start without its before-work forms (requires reason)' })
  allowStart(@Param('id') id: string, @Body() dto: AllowStartDto, @CurrentUser() user: AuthUser) {
    return this.workOrders.allowStart(id, dto, user);
  }

  @Post(':id/release')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Release a held work order: it goes back to the step it was at' })
  release(
    @Param('id') id: string,
    @Body() dto: ReleaseWorkOrderDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.workOrders.release(id, dto, user);
  }

  @Post(':id/cancel')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Cancel work order (requires reason)' })
  cancel(
    @Param('id') id: string,
    @Body() dto: CancelWorkOrderDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.workOrders.cancel(id, dto, user);
  }

  @Post(':id/request-po')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Request purchase order from customer' })
  requestPo(@Param('id') id: string, @Body() dto: RequestPurchaseOrderDto, @CurrentUser() user: AuthUser) {
    return this.workOrders.requestPurchaseOrder(id, dto, user);
  }

  @Post(':id/mark-po-received')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Mark purchase order received' })
  markPoReceived(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.workOrders.markPoReceived(id, user);
  }

  @Post(':id/attach-po')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Add the customer PO to the work order: number, and its date and file when given' })
  attachPo(@Param('id') id: string, @Body() dto: AttachPurchaseOrderDto, @CurrentUser() user: AuthUser) {
    return this.workOrders.attachPurchaseOrder(id, dto, user);
  }

  @Post(':id/equipment')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Put a fleet item on the job; the technician sees it on the phone' })
  addEquipment(@Param('id') id: string, @Body() dto: JobEquipmentDto, @CurrentUser() user: AuthUser) {
    return this.workOrders.addEquipment(id, dto.assetCode, user);
  }

  @Delete(':id/equipment/:assetCode')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Take a fleet item off the job' })
  removeEquipment(@Param('id') id: string, @Param('assetCode') assetCode: string, @CurrentUser() user: AuthUser) {
    return this.workOrders.removeEquipment(id, assetCode, user);
  }

  @Post(':id/request-document')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Request a missing document for the work order' })
  requestDocument(@Param('id') id: string, @Body() dto: RequestDocumentDto) {
    return this.workOrders.requestDocument(id, dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Work order detail' })
  get(@Param('id') id: string) {
    return this.workOrders.getById(id);
  }

  @Patch(':id')
  @UseGuards(ManagerGuard)
  @ApiOperation({
    summary:
      'Update work order (complete / dispatch readiness); completed work orders are read-only',
  })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateWorkOrderDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.workOrders.update(id, dto, user);
  }
}
