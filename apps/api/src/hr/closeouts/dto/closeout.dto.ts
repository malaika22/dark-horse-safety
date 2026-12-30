import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class CloseoutDecisionDto {
  @IsIn(['ACCEPT', 'RETURN', 'HOLD'])
  decision!: 'ACCEPT' | 'RETURN' | 'HOLD';

  /** Required for RETURN and HOLD: the reason the technician sees. */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}
