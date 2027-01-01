import { IsOptionalDay } from '../../../common/validators/day.decorator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ListQueryDto } from '../../../common/dto/list-query.dto';

export class TimeEntryQueryDto extends ListQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  technicianId?: string;

  @ApiPropertyOptional()
  @IsOptionalDay()
  dateFrom?: string;

  @ApiPropertyOptional()
  @IsOptionalDay()
  dateTo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  gpsFlagged?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  missingClockOut?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  billable?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  locked?: string;

  @ApiPropertyOptional({ description: 'A pay cycle id, or "all"; left out: the cycle every screen opens on' })
  @IsOptional()
  @IsString()
  cycle?: string;

  @ApiPropertyOptional({ description: 'Customer name as on the entry' })
  @IsOptional()
  @IsString()
  customer?: string;

  @ApiPropertyOptional({ description: 'Job type as on the entry' })
  @IsOptional()
  @IsString()
  jobType?: string;

  @ApiPropertyOptional({ description: 'yes, no, or missing (regular time without a job)' })
  @IsOptional()
  @IsString()
  wo?: string;

  @ApiPropertyOptional({ description: 'repeated, week, number, several or unknown' })
  @IsOptional()
  @IsString()
  flag?: string;
}

export class BulkApproveTimeEntriesDto {
  @IsArray()
  @IsUUID('4', { each: true })
  ids!: string[];
}

export class AddTimeEntryNoteDto {
  @IsString()
  text!: string;
}

export class RequestCorrectionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  nonBillableReason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  nonBillableHours?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  nonBillableContext?: string;
}

export class SaveAdminNoteDto {
  @IsString()
  adminNote!: string;
}

export class RejectTimeEntryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

export class UpdateTimeEntryAdminDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  hours?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  payrollHours?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  billableHours?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  correctionApplied?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  correctionReason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  clockIn?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  clockOut?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  adminNote?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  nonBillableReason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  nonBillableHours?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  nonBillableContext?: string;
}
