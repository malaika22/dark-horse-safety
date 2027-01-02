import { IsDay } from '../../../common/validators/day.decorator';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  OnCallCoverage,
  OnCallPattern,
  OnCallStatus,
  OnCallSwapType,
  OnCallZone,
} from '@prisma/client';

export class OnCallMonthQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month?: number;
}

export class UpdateOnCallAssignmentDto {
  @IsOptional()
  @IsString()
  employeeId?: string | null;

  @IsOptional()
  @IsString()
  backupId?: string | null;

  @IsOptional()
  @IsEnum(OnCallZone)
  zone?: OnCallZone | null;

  @IsOptional()
  @IsEnum(OnCallStatus)
  status?: OnCallStatus;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;

  /** "HH:mm" Texas time; null goes back to the on-call rules' default. */
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'startTime must be HH:mm' })
  startTime?: string | null;

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'endTime must be HH:mm' })
  endTime?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  responseMinutes?: number | null;

  /** The dispatch assignment (job) this shift covers. */
  @IsOptional()
  @IsString()
  dispatchAssignmentId?: string | null;
}

export class CreateOnCallSwapDto {
  @IsString()
  assignmentId!: string;

  @IsString()
  @Matches(/\S/, { message: 'Choose who takes the shift' })
  toEmployeeId!: string;

  @IsOptional()
  @IsEnum(OnCallSwapType)
  swapType?: OnCallSwapType;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class DecideOnCallSwapDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class GenerateOnCallDto {
  @IsDay()
  fromDate!: string;

  @IsDay()
  toDate!: string;

  @IsOptional()
  @IsEnum(OnCallCoverage)
  coverage?: OnCallCoverage;

  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  technicianIds!: string[];

  @IsOptional()
  @IsEnum(OnCallPattern)
  pattern?: OnCallPattern;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  maxConsecutive?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minGap?: number;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  respectTimeOff?: boolean;

  /** Must be true when assignments already exist in the period: they are replaced. */
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  replaceExisting?: boolean;
}
