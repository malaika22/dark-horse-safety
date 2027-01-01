import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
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
  @IsDateString({ strict: true })
  from?: string;

  @IsOptional()
  @IsDateString({ strict: true })
  to?: string;

  /** What was billed on the row: a sales ticket, another document (cash sale, field ticket, PO request), or any of them. */
  @IsOptional()
  @IsIn(['ticket', 'other', 'any'])
  billed?: 'ticket' | 'other' | 'any';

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

export class SalesTicketOfficeLineDto {
  @IsIn(['CORRECTION', 'DISCOUNT'])
  kind!: 'CORRECTION' | 'DISCOUNT';

  /** Signed: a discount is below zero, a correction either way. */
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'The amount must be in dollars and cents.' })
  @Min(-10_000_000)
  @Max(10_000_000)
  amount!: number;

  @IsString()
  @Matches(/\S/, { message: 'Say why: the reason stays with the line.' })
  @MaxLength(1000)
  reason!: string;
}

export class SalesTicketCorrectionItemDto {
  /** One of correction-fields, or LINE for one line of the ticket: `issue` then names the line. */
  @IsString()
  @Matches(/\S/)
  @MaxLength(60)
  field!: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  issue?: string;

  /** What it should be, when the office knows. */
  @IsOptional()
  @IsString()
  @MaxLength(300)
  expected?: string;
}

export class ReturnSalesTicketDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Tick at least one thing to correct.' })
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => SalesTicketCorrectionItemDto)
  corrections!: SalesTicketCorrectionItemDto[];

  @IsString()
  @Matches(/\S/, { message: 'Say why the ticket goes back: the technician reads it on the phone.' })
  @MaxLength(1000)
  note!: string;

  @IsOptional()
  @IsDateString({ strict: true })
  dueBackBy?: string;
}
