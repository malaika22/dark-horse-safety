import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class SalesTicketListQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  pageSize?: number;

  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  customerId?: string;

  /** Days of work, with `billed`: the rows behind a billed total of the Operations dashboard. */
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  /** What was billed on the row: a sales ticket, or another document (cash sale, field ticket, PO request). */
  @IsOptional()
  @IsIn(['ticket', 'other'])
  billed?: 'ticket' | 'other';

  @IsOptional()
  @IsString()
  sort?: string;

  /** "0": skip the queue KPIs (they don't depend on the filters; the page asks once). */
  @IsOptional()
  @IsString()
  kpi?: string;
}

export class SaveSalesTicketDto {
  @IsOptional()
  @IsString()
  netsuiteReason?: string;

  @IsOptional()
  @IsString()
  netsuiteReference?: string;

  @IsOptional()
  @IsBoolean()
  markNetsuiteUpdated?: boolean;
}

export class AdjustSalesTicketRateDto {
  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  adjustedRate!: number;

  @IsString()
  @MinLength(3)
  reason!: string;
}

export class SalesTicketCorrectionItemDto {
  @IsString()
  @MinLength(1)
  field!: string;

  @IsString()
  @MinLength(1)
  issue!: string;

  @IsString()
  @MinLength(1)
  expected!: string;
}

export class ReturnSalesTicketDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SalesTicketCorrectionItemDto)
  corrections!: SalesTicketCorrectionItemDto[];

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsDateString()
  dueBackBy?: string;
}
