import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayNotEmpty,
  Equals,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { ListQueryDto } from '../../../common/dto/list-query.dto';

// Payroll Review and Payroll Export list the same rows with the same statuses (payrollStatus()).
const PAYROLL_STATUSES = [
  'ANY',
  'READY',
  'REVIEW',
  'BLOCK',
  'EXPORTED',
  'PAID',
  'NO_CHECK',
];

export class PayrollReviewQueryDto extends ListQueryDto {
  @ApiPropertyOptional({
    description: 'Pay cycle id (defaults to current open)',
  })
  @IsOptional()
  @IsString()
  cycleId?: string;

  @ApiPropertyOptional({
    enum: PAYROLL_STATUSES,
    default: 'ANY',
  })
  @IsOptional()
  @IsIn(PAYROLL_STATUSES)
  status?: string = 'ANY';

  @ApiPropertyOptional({
    description: 'Filter to rows that have exceptions',
    enum: ['ANY', 'YES', 'NO'],
    default: 'ANY',
  })
  @IsOptional()
  @IsIn(['ANY', 'YES', 'NO'])
  hasExceptions?: string = 'ANY';
}

export class ResolveClockOutDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  clockOut?: string;
}

export class AskEmployeeDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  message?: string;
}

export class ProcessOffCycleDto {
  /** The requests the preview showed: nothing else is processed. */
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  ids!: string[];

  /** Never by accident: the page sends it after its question was answered with yes. */
  @Equals(true, { message: 'Confirm the run first' })
  confirm!: boolean;
}

export class UnlockCycleDto {
  /** The history keeps 500 characters. */
  @IsString()
  @MaxLength(500)
  reason!: string;
}
