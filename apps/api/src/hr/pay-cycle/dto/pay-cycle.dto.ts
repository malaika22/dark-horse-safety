import { IsDay, IsLeftOutOrSet, IsOptionalDay } from '../../../common/validators/day.decorator';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsNumber,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class UpdateOvertimeRulesDto {
  @IsLeftOutOrSet()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(24)
  dailyOtThresholdHrs?: number;

  @IsLeftOutOrSet()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(168)
  weeklyOtThresholdHrs?: number;

  @IsLeftOutOrSet()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(10)
  otMultiplier?: number;

  @IsLeftOutOrSet()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(168)
  doubleTimeAfterHrs?: number;

  @IsLeftOutOrSet()
  @IsString()
  @MaxLength(40)
  minBillableBlock?: string;

  @IsLeftOutOrSet()
  @IsString()
  @MaxLength(40)
  roundTo?: string;
}

export class UpdatePtoRulesDto {
  @IsLeftOutOrSet()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(366)
  annualPtoDays?: number;

  @IsLeftOutOrSet()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(366)
  accrualRatePerPeriod?: number;

  @IsLeftOutOrSet()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(366)
  annualSickDays?: number;

  @IsLeftOutOrSet()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(366)
  carryoverCapDays?: number;

  @IsLeftOutOrSet()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(366)
  noticeRequiredDays?: number;

  @IsLeftOutOrSet()
  @IsString()
  @MaxLength(120)
  blackout?: string;
}

export class UpdateCadenceDto {
  @IsLeftOutOrSet()
  @IsString()
  @MaxLength(40)
  cadence?: string;

  @IsLeftOutOrSet()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(366)
  cycleLengthDays?: number;

  @IsLeftOutOrSet()
  @IsString()
  @MaxLength(60)
  lockTime?: string;

  @IsLeftOutOrSet()
  @IsString()
  @MaxLength(200)
  autoApproveRules?: string;

  @IsLeftOutOrSet()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(366)
  gracePeriodDays?: number;
}

export class UpdateHolidayDto {
  @IsLeftOutOrSet()
  @Matches(/\S/, { message: 'Name is required' })
  @MaxLength(120)
  name?: string;

  @IsLeftOutOrSet()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(24)
  hoursCredited?: number;

  @IsOptionalDay()
  observedOn?: string;
}

export class AddHolidayDto {
  @Matches(/\S/, { message: 'Name is required' })
  @MaxLength(120)
  name!: string;

  @IsDay()
  observedOn!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(24)
  hoursCredited!: number;
}

export class AddPayCycleNoteDto {
  @IsString()
  @MaxLength(2000)
  text!: string;
}
