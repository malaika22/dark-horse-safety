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
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { ExportQueryDto } from '../../common/dto/list-query.dto';
import {
  AddQuoteAttachmentDto,
  ConvertQuoteToWorkOrderDto,
  CreateQuoteDto,
  QuoteLineItemInputDto,
  QuoteListQueryDto,
  SendQuoteDto,
  UpdateQuoteDto,
  UpdateQuoteLineItemDto,
} from './dto/quote.dto';
import { QuotesService } from './quotes.service';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';

@ApiTags('crm-quotes')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('crm/quotes')
export class QuotesController {
  constructor(private readonly quotes: QuotesService) {}

  @Get()
  @ApiOperation({ summary: 'List quotes' })
  list(@Query() query: QuoteListQueryDto) {
    return this.quotes.list(query);
  }

  @Get('filters')
  @ApiOperation({ summary: 'Figures and filter choices of the quote list, each with its number of quotes' })
  filters(@Query() query: QuoteListQueryDto) {
    return this.quotes.filters(query);
  }

  @Get('export')
  @ApiOperation({ summary: 'Export quotes CSV' })
  export(@Query() query: ExportQueryDto & QuoteListQueryDto) {
    return this.quotes.exportCsv(query);
  }

  @Post()
  @ApiOperation({ summary: 'Create quote' })
  create(@Body() dto: CreateQuoteDto, @CurrentUser() user: AuthUser) {
    return this.quotes.create(dto, user);
  }

  @Post('bulk/archive')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Bulk archive quotes' })
  bulkArchive(@Body() body: { ids: string[] }) {
    return this.quotes.bulkArchive(body.ids ?? []);
  }

  @Post('send-due')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Send quotes whose scheduledSendAt is due' })
  sendDue() {
    return this.quotes.sendDueScheduled();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Quote detail' })
  get(@Param('id') id: string) {
    return this.quotes.getById(id);
  }

  @Get(':id/overview')
  @ApiOperation({ summary: 'Quote page: the quote with its jobs, possible jobs, contact matches and other quotes' })
  overview(@Param('id') id: string) {
    return this.quotes.overview(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update quote' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateQuoteDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.quotes.update(id, dto, user);
  }

  @Post(':id/send')
  @ApiOperation({ summary: 'Send quote by email and mark as sent' })
  send(@Param('id') id: string, @Body() dto: SendQuoteDto) {
    return this.quotes.send(id, dto);
  }

  @Get(':id/versions')
  @ApiOperation({ summary: 'Quote version history' })
  listVersions(@Param('id') id: string) {
    return this.quotes.listVersions(id);
  }

  @Get(':id/versions/compare')
  @ApiOperation({ summary: 'Compare two quote versions' })
  compareVersions(
    @Param('id') id: string,
    @Query('left') left?: string,
    @Query('right') right?: string,
  ) {
    return this.quotes.compareVersions(
      id,
      left ? Number(left) : undefined,
      right ? Number(right) : undefined,
    );
  }

  @Post(':id/duplicate')
  @ApiOperation({ summary: 'Duplicate quote' })
  duplicate(@Param('id') id: string) {
    return this.quotes.duplicate(id);
  }

  @Post(':id/convert-to-work-order')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Convert quote to work order' })
  convertToWorkOrder(
    @Param('id') id: string,
    @Body() dto: ConvertQuoteToWorkOrderDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.quotes.convertToWorkOrder(id, dto, user);
  }

  @Get(':id/convert-eligibility')
  @ApiOperation({ summary: 'Check quote → work order conversion eligibility' })
  convertEligibility(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.quotes.convertEligibility(id, user);
  }

  @Get(':id/attachments')
  @ApiOperation({ summary: 'List quote attachments' })
  listAttachments(@Param('id') id: string) {
    return this.quotes.listAttachments(id);
  }

  @Post(':id/attachments')
  @ApiOperation({ summary: 'Add quote attachment (base64 JSON body)' })
  addAttachment(@Param('id') id: string, @Body() dto: AddQuoteAttachmentDto) {
    return this.quotes.addAttachment(id, dto);
  }

  @Delete(':id/attachments/:attachmentId')
  @ApiOperation({ summary: 'Delete quote attachment' })
  deleteAttachment(
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
  ) {
    return this.quotes.deleteAttachment(id, attachmentId);
  }

  @Post(':id/mark-won')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Mark quote won' })
  markWon(@Param('id') id: string) {
    return this.quotes.markWon(id);
  }

  @Post(':id/mark-lost')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Mark quote lost' })
  markLost(@Param('id') id: string) {
    return this.quotes.markLost(id);
  }

  @Post(':id/archive')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Archive / delete draft quote' })
  archive(@Param('id') id: string) {
    return this.quotes.archive(id);
  }

  @Post(':id/line-items')
  @ApiOperation({ summary: 'Add quote line item' })
  addLineItem(@Param('id') id: string, @Body() dto: QuoteLineItemInputDto) {
    return this.quotes.addLineItem(id, dto);
  }

  @Patch(':id/line-items/:lineId')
  @ApiOperation({ summary: 'Update quote line item' })
  updateLineItem(
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body() dto: UpdateQuoteLineItemDto,
  ) {
    return this.quotes.updateLineItem(id, lineId, dto);
  }

  @Delete(':id/line-items/:lineId')
  @ApiOperation({ summary: 'Delete quote line item' })
  deleteLineItem(
    @Param('id') id: string,
    @Param('lineId') lineId: string,
  ) {
    return this.quotes.deleteLineItem(id, lineId);
  }
}
