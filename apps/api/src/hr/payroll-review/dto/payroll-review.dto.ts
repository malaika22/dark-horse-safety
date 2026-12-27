import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { ListQueryDto } from '../../../common/dto/list-query.dto';

// Review statuses (payroll review) plus export statuses (ADP export); both lists share this DTO.
const PAYROLL_STATUSES = [
  'ANY',
  'READY',
  'REVIEW',
  'BLOCK',
  'EXPORTED',
  'HOLD',
  'ERROR',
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

  @ApiPropertyOptional({
    description: 'Show pay amounts (masked by default); the reveal is logged',
  })
  @IsOptional()
  @IsIn(['0', '1', 'true', 'false'])
  reveal?: string;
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

export class ResolveGpsDto {
  @IsIn(['confirm', 'error'])
  action!: 'confirm' | 'error';
}

export class UnlockCycleDto {
  @IsString()
  @MaxLength(2000)
  reason!: string;
}
