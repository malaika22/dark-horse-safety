import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

class OnRoundDto {
  @ApiPropertyOptional({ description: 'The round the reviewer has on the screen (`review.round`). 409 when the form was sent again since. Left out, only the state is compared' })
  @IsOptional()
  @IsInt()
  @Min(1)
  round?: number;
}

export class ApproveFormDto extends OnRoundDto {
  @ApiPropertyOptional({ enum: ['RETURNED'], description: 'Send RETURNED to approve a form after all that is still with the technician; without it such a form is refused with 409' })
  @IsOptional()
  @IsIn(['RETURNED'])
  expectedState?: 'RETURNED';

  @ApiPropertyOptional({ description: 'A note to the technician, who reads it on the phone', maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class ReturnFormDto extends OnRoundDto {
  @ApiProperty({ description: 'What has to be corrected. The technician reads it on the phone', maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;

  @ApiPropertyOptional({ type: [String], description: 'The sections that need the correction: keys of `review.parts`. The phone marks them' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  sections?: string[];
}
