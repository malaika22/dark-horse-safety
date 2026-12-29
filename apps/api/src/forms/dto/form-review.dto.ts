import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class ApproveFormDto {
  @ApiPropertyOptional({ enum: ['RETURNED'], description: 'Send RETURNED to approve a form after all that is still with the technician; without it such a form is refused with 409' })
  @IsOptional()
  @IsIn(['RETURNED'])
  expectedState?: 'RETURNED';
}

export class ReturnFormDto {
  @ApiProperty({ description: 'What has to be corrected. The technician reads it on the phone', maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}
