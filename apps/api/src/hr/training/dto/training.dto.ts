import { IsOptionalDay } from '../../../common/validators/day.decorator';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  TrainingAssignReason,
  TrainingTopicKind,
  TrainingVerification,
} from '@prisma/client';
import { ListQueryDto } from '../../../common/dto/list-query.dto';

export class TrainingQueryDto extends ListQueryDto {
  @IsOptional()
  @IsEnum(TrainingTopicKind)
  kind?: TrainingTopicKind;

  /** The record's result group (unset = every record). */
  @IsOptional()
  @IsIn(['certified', 'rostered', 'failed', 'not_current', 'expired'])
  result?: string;

  /** Employees (on payroll) or outside trainees (EXT-/TRN- training-file people). */
  @IsOptional()
  @IsIn(['employees', 'outside'])
  people?: string;
}

export class CreateTrainingRecordDto {
  @IsString()
  employeeId!: string;

  @IsOptional()
  @IsString()
  courseId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  topic?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  issuingBody?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  instructor?: string;

  @IsOptionalDay()
  completedAt?: string;

  @IsOptionalDay()
  expiryAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  score?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  cost?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  certificateName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  certificateSize?: string;

  /** URL from POST /crm/uploads. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  certificateUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  reminderLead?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsEnum(TrainingTopicKind)
  kind?: TrainingTopicKind;
}

export class AssignTrainingDto {
  @IsOptional()
  @IsString()
  courseId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  courseName?: string;

  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  employeeIds!: string[];

  @IsOptionalDay()
  dueDate?: string;

  // No default: the person assigning says why.
  @IsEnum(TrainingAssignReason, { message: 'Choose a reason' })
  reason!: TrainingAssignReason;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  notify?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  linkedSource?: string;
}

export class CreateCertificateDto {
  @IsString()
  employeeId!: string;

  @Matches(/\S/, { message: 'Certificate label is required' })
  @MaxLength(200)
  label!: string;

  @IsOptionalDay()
  expiryAt?: string;

  @IsOptional()
  @IsEnum(TrainingVerification)
  verification?: TrainingVerification;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  issuingBody?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  fileName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  fileSize?: string;

  /** URL from POST /crm/uploads. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  fileUrl?: string;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  renewalReminder?: boolean;
}

export class CreateSsePairingDto {
  @IsString()
  mentorId!: string;

  @IsString()
  menteeId!: string;
}
