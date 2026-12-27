import { CloseoutStatus } from '@prisma/client';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class CloseoutDecisionDto {
  @IsIn(['ACCEPT', 'RETURN', 'HOLD'])
  decision!: 'ACCEPT' | 'RETURN' | 'HOLD';

  /** Required for RETURN: the reason the technician sees. */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class CloseoutListQueryDto {
  @IsOptional()
  @IsIn([CloseoutStatus.PENDING, CloseoutStatus.HELD, CloseoutStatus.RETURNED])
  status?: CloseoutStatus;
}
