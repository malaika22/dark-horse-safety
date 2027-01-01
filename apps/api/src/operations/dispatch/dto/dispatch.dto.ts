import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { DispatchJobType } from '@prisma/client';

const CLOCK = /^(([01]\d|2[0-3]):[0-5]\d)?$/;

export class DispatchScheduleQueryDto {
  /** Left out: the week the page opens on. */
  @IsOptional()
  @IsDateString({ strict: true })
  from?: string;

  /** Left out: six days after `from`. */
  @IsOptional()
  @IsDateString({ strict: true })
  to?: string;

  @IsOptional()
  @IsString()
  crew?: string;

  @IsOptional()
  @IsString()
  customerId?: string;

  @IsOptional()
  @IsString()
  jobType?: string;

  /** An employee, or NONE: jobs without a technician. */
  @IsOptional()
  @IsString()
  tech?: string;

  /** What a card says (shownStatus), or NO_TECHNICIAN. */
  @IsOptional()
  @IsString()
  state?: string;

  @IsOptional()
  @IsIn(['HIGH', 'PROBLEM'])
  only?: 'HIGH' | 'PROBLEM';

  @IsOptional()
  @IsString()
  q?: string;
}

export class DispatchPositionsQueryDto {
  /** Left out: today. */
  @IsOptional()
  @IsDateString({ strict: true })
  day?: string;

  @IsOptional()
  @IsString()
  crew?: string;

  @IsOptional()
  @IsString()
  customerId?: string;

  @IsOptional()
  @IsString()
  jobType?: string;

  /** An employee, or NONE: jobs without a technician. */
  @IsOptional()
  @IsString()
  tech?: string;

  @IsOptional()
  @IsString()
  q?: string;
}

export class AssignDispatchJobDto {
  @IsUUID()
  workOrderId!: string;

  @IsUUID()
  employeeId!: string;

  @IsDateString({ strict: true })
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

  /** Why it goes ahead although a check blocks it. Without it a blocked choice is refused (409 DISPATCH_BLOCKED). */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  overrideReason?: string;
}

export class AssignmentTruckDto {
  /** Null takes the truck off. */
  @ValidateIf((dto: AssignmentTruckDto) => dto.truck !== null)
  @IsString()
  @MaxLength(80)
  truck!: string | null;

  /** Why it goes ahead although a check blocks it. Without it a blocked choice is refused (409 DISPATCH_BLOCKED). */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  overrideReason?: string;
}

export class RescheduleDispatchDto {
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @IsOptional()
  @IsDateString({ strict: true })
  scheduledDate?: string;

  /** This technician's own hours, "07:00". Left out: as they are. Empty: none. */
  @IsOptional()
  @Matches(CLOCK, { message: 'The start is a time like 07:00' })
  startTime?: string;

  @IsOptional()
  @Matches(CLOCK, { message: 'The end is a time like 15:00' })
  endTime?: string;

  @IsOptional()
  @IsBoolean()
  force?: boolean;

  /**
   * When the card leaves the job's own date: true moves the job with everybody on it by the same days, false only this
   * technician. Left out: only this technician.
   */
  @IsOptional()
  @IsBoolean()
  moveJob?: boolean;

  /** Required when force is true (the confirmed move). */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reason?: string;

  /** Why it goes ahead although a check blocks it. Without it a blocked choice is refused (409 DISPATCH_BLOCKED). */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  overrideReason?: string;
}

/** One choice to check before it is saved. Without a workOrderId: a job that is still being written on the create form. */
export class DispatchChecksQueryDto {
  @IsOptional()
  @IsUUID()
  workOrderId?: string;

  @IsOptional()
  @IsUUID()
  customerId?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  poRequired?: 'true' | 'false';

  @IsOptional()
  @IsString()
  @MaxLength(120)
  poNumber?: string;

  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @IsOptional()
  @IsDateString({ strict: true })
  date?: string;

  /** The last day of a job that is still being written, when it runs over several days. */
  @IsOptional()
  @IsDateString({ strict: true })
  endDate?: string;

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
  @MaxLength(80)
  truck?: string;

  /** The assignment that is moved: it is not another job of its own. */
  @IsOptional()
  @IsUUID()
  assignmentId?: string;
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

  /** Why it goes ahead although a check blocks it. Without it a blocked choice is refused (409 DISPATCH_BLOCKED). */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  overrideReason?: string;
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
  @IsDateString({ strict: true })
  date?: string;
}
