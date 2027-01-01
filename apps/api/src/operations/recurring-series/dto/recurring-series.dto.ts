import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { IsLeftOutOrSet } from '../../../common/validators/day.decorator';
import { CreateWorkOrderDto } from '../../../crm/work-orders/dto/work-order.dto';
import type { Frequency } from '../recurring-schedule';

const FREQUENCIES: Frequency[] = [
  'WEEKLY',
  'FORTNIGHTLY',
  'MONTHLY',
  'QUARTERLY',
  'ANNUALLY',
];
const YMD = /^\d{4}-\d{2}-\d{2}$/;
/** "06:00", or empty to clear it. */
const CLOCK = /^(([01]\d|2[0-3]):[0-5]\d)?$/;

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

  @IsOptional()
  @IsIn(['ACTIVE', 'PAUSED', 'ENDED'])
  status?: 'ACTIVE' | 'PAUSED' | 'ENDED';
}

/** A series starts with its first work order: both are made, or neither. */
export class CreateRecurringSeriesDto {
  /** The first work order, as POST /crm/work-orders takes it. It needs a day and a job type. */
  @ValidateNested()
  @Type(() => CreateWorkOrderDto)
  @IsNotEmpty()
  job!: CreateWorkOrderDto;

  @IsIn(FREQUENCIES)
  frequency!: Frequency;

  /** How many work orders the series makes in all, the first one included. */
  @IsInt()
  @Min(1)
  @Max(500)
  endsAfterOccurrences!: number;
}

export class SeriesTechnicianDto {
  @IsUUID('all')
  technicianId!: string;

  /** The truck this person takes, by its fleet name. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  truck?: string | null;
}

/** Only what is sent changes, for the work orders not made yet. Null or empty clears a field. */
export class UpdateRecurringSeriesDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  jobType?: string;

  @IsLeftOutOrSet()
  @IsIn(FREQUENCIES)
  frequency?: Frequency;

  /** The day the planned days are counted from, "YYYY-MM-DD". */
  @IsOptional()
  @Matches(YMD, { message: 'The first day must be a YYYY-MM-DD day' })
  @IsISO8601({ strict: true })
  startDate?: string;

  @IsLeftOutOrSet()
  @IsInt()
  @Min(1)
  @Max(500)
  endsAfterOccurrences?: number;

  @IsOptional()
  @IsUUID()
  locationId?: string | null;

  @IsOptional()
  @IsUUID()
  contactId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(8000)
  scope?: string | null;

  @IsOptional()
  @Matches(CLOCK, { message: 'The start time must look like 06:00' })
  startTime?: string | null;

  @IsOptional()
  @Matches(CLOCK, { message: 'The end time must look like 14:00' })
  endTime?: string | null;

  /** How many days each work order runs. */
  @IsLeftOutOrSet()
  @IsInt()
  @Min(1)
  @Max(366)
  jobDays?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  poNumber?: string | null;

  /** Everybody who usually goes: replaces the list. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => SeriesTechnicianDto)
  crew?: SeriesTechnicianDto[];
}

export class MakeNextWorkOrderDto {
  /** The planned day the person saw, "YYYY-MM-DD". Refused (409) when it is not the next one any more. */
  @Matches(YMD, { message: 'The planned day must be a YYYY-MM-DD day' })
  day!: string;

  /** Employee ids of the usual people who don't go this time. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  leaveOut?: string[];

  /** Why it goes ahead although the customer or a dispatch check stops it. */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  overrideReason?: string;
}

export class SeriesReasonDto {
  @IsString()
  @MaxLength(2000)
  reason!: string;
}
