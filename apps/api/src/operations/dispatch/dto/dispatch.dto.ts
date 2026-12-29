import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { DispatchAssignmentStatus, DispatchJobType } from '@prisma/client';

export class DispatchRangeQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsString()
  crew?: string;

  @IsOptional()
  @IsString()
  customerId?: string;

  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pageSize?: number;
}

export class AssignDispatchJobDto {
  @IsUUID()
  workOrderId!: string;

  @IsUUID()
  employeeId!: string;

  @IsDateString()
  scheduledDate!: string;

  @IsOptional()
  @IsEnum(DispatchJobType)
  jobType?: DispatchJobType;

  @IsOptional()
  @IsString()
  @MaxLength(16)
  startTime?: string;

  @IsOptional()
  @IsString()
  @MaxLength(16)
  endTime?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsBoolean()
  postToMobile?: boolean;

  /** The truck this technician takes, by its fleet name. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  truck?: string | null;
}

export class AssignmentTruckDto {
  /** Null takes the truck off. */
  @ValidateIf((dto: AssignmentTruckDto) => dto.truck !== null)
  @IsString()
  @MaxLength(80)
  truck!: string | null;
}

export class RescheduleDispatchDto {
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @IsOptional()
  @IsDateString()
  scheduledDate?: string;

  @IsOptional()
  @IsBoolean()
  force?: boolean;

  /** Required when force is true (the confirmed move). */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reason?: string;
}

export class CancelDispatchDto {
  @IsString()
  @MaxLength(2000)
  reason!: string;
}

export class ReassignDispatchDto {
  @IsUUID()
  employeeId!: string;

  @IsOptional()
  @IsBoolean()
  notifyTechnician?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;

  /** Left out: the truck the assignment already has. Null: no truck. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  truck?: string | null;
}

export class RequestReassignOverrideDto {
  @IsUUID()
  employeeId!: string;

  @IsString()
  @MaxLength(2000)
  justification!: string;
}

export class OverrideDispatchDto {
  @IsString()
  @MaxLength(2000)
  reason!: string;
}

export class PostNotifyDispatchDto {
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  ids?: string[];

  @IsOptional()
  @IsDateString()
  date?: string;
}

export class DispatchAcceptanceQueryDto {
  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @IsString()
  crew?: string;

  @IsOptional()
  @IsString()
  customerId?: string;

  @IsOptional()
  @IsEnum(DispatchAssignmentStatus)
  status?: DispatchAssignmentStatus;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pageSize?: number;
}
