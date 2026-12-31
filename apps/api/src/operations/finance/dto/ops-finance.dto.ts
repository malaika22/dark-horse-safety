import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { ListQueryDto } from '../../../common/dto/list-query.dto';
import { HOURS_RESULTS, type HoursResult } from '../../common/ticket-billing';
import { BILLING_VIEWS, type BillingView } from '../billing-list';

const YMD = /^\d{4}-\d{2}-\d{2}$/;

export class PurchaseOrderListQueryDto extends ListQueryDto {
  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  workOrderId?: string;
}

export class MarkBillingReviewedDto {
  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsString()
  netsuiteRef?: string;

  @IsOptional()
  @IsBoolean()
  @Type(() => Boolean)
  markNetsuiteUpdated?: boolean;
}

/** The Billing page: one view, and in it one hours result. status: a link from before the views. cycleId: a pay cycle, "current" or "all". */
export class BillingListQueryDto extends ListQueryDto {
  @IsOptional()
  @IsIn(BILLING_VIEWS)
  view?: BillingView;

  @IsOptional()
  @IsIn(HOURS_RESULTS)
  hours?: HoursResult;

  @IsOptional()
  @IsString()
  customerId?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  cycleId?: string;

  /** Each app ticket with its lines, for the export that is typed into NetSuite. */
  @IsOptional()
  @IsIn(['1'])
  lines?: '1';
}

export class InvoiceNotesDto {
  @IsOptional()
  @IsString()
  invoiceNotes?: string;

  @IsOptional()
  @IsString()
  netsuiteRef?: string;
}

export class PoLineItemDto {
  @IsString()
  @MinLength(1)
  item!: string;

  @IsNumber()
  @IsPositive()
  @Type(() => Number)
  qty!: number;

  @IsNumber()
  @Min(0)
  @Type(() => Number)
  unitPrice!: number;
}

export class CreatePurchaseOrderDto {
  @IsString()
  @MinLength(1)
  vendor!: string;

  @IsOptional()
  @IsString()
  vendorContact?: string;

  @IsOptional()
  @Matches(YMD, { message: 'orderDate must be YYYY-MM-DD' })
  orderDate?: string;

  @IsOptional()
  @Matches(YMD, { message: 'expectedDelivery must be YYYY-MM-DD' })
  expectedDelivery?: string;

  @IsOptional()
  @IsString()
  workOrderId?: string;

  @IsOptional()
  @IsString()
  ticketId?: string;

  @IsOptional()
  @IsString()
  category?: string;

  @IsString()
  @MinLength(1)
  description!: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PoLineItemDto)
  lineItems?: PoLineItemDto[];

  @IsOptional()
  @IsString()
  deliveryLocation?: string;

  @IsOptional()
  @IsBoolean()
  @Type(() => Boolean)
  received?: boolean;

  @IsOptional()
  @IsString()
  receivedBy?: string;

  @IsOptional()
  @Matches(YMD, { message: 'receivedDate must be YYYY-MM-DD' })
  receivedDate?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsBoolean()
  @Type(() => Boolean)
  billBack?: boolean;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  markupPct?: number;

  @IsOptional()
  @IsBoolean()
  @Type(() => Boolean)
  blocksPayroll?: boolean;
}
