import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  MinLength,
} from 'class-validator';

const FREQUENCIES = [
  'WEEKLY',
  'FORTNIGHTLY',
  'MONTHLY',
  'QUARTERLY',
  'ANNUALLY',
] as const;

const YMD = /^\d{4}-\d{2}-\d{2}$/;

export class RecurringSeriesListQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;

  @IsOptional()
  @IsString()
  q?: string;

  /** ALL | ACTIVE | ENDED */
  @IsOptional()
  @IsString()
  status?: string;
}

export class CreateRecurringSeriesDto {
  @IsUUID()
  customerId!: string;

  @IsString()
  @MinLength(1)
  jobType!: string;

  /** WEEKLY, FORTNIGHTLY (every 2 weeks), MONTHLY, QUARTERLY, ANNUALLY. */
  @IsIn([...FREQUENCIES])
  frequency!: (typeof FREQUENCIES)[number];

  /** First service day, a yard (Texas) day "YYYY-MM-DD". */
  @Matches(YMD, { message: 'Start date must be a YYYY-MM-DD day' })
  nextOccurrence!: string;

  /** How many occurrences the series has in all. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  endsAfterOccurrences?: number;

  /** Older callers send the plan as made + remaining instead of endsAfterOccurrences. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(500)
  generatedCount?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(500)
  remainingCount?: number;

  /** A work order already made for the first day; it becomes occurrence 01. */
  @IsOptional()
  @IsUUID()
  firstWorkOrderId?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsString()
  crewTemplate?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  estimatedDurationHours?: number;

  @IsOptional()
  @IsString()
  requiredForms?: string;

  @IsOptional()
  @IsString()
  requiredEquipment?: string;
}

/** Text fields and hours: null clears them. */
export class UpdateRecurringSeriesDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  jobType?: string;

  @IsOptional()
  @IsIn([...FREQUENCIES])
  frequency?: (typeof FREQUENCIES)[number];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  endsAfterOccurrences?: number;

  @IsOptional()
  @IsString()
  crewTemplate?: string | null;

  @IsOptional()
  @IsNumber()
  @Min(0)
  estimatedDurationHours?: number | null;

  @IsOptional()
  @IsString()
  requiredForms?: string | null;

  @IsOptional()
  @IsString()
  requiredEquipment?: string | null;

  @IsOptional()
  @IsString()
  notes?: string | null;
}

export class CancelRecurringSeriesDto {
  @IsString()
  @MinLength(1, { message: 'Give a reason for ending the series' })
  reason!: string;
}
