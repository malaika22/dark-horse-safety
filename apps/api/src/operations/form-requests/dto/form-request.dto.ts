import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FormStage } from '@prisma/client';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export class ApproveFormRequestDto {
  @ApiProperty({ description: 'The published form that is added to the job' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  formId?: string;

  @ApiPropertyOptional({ enum: FormStage, description: 'When the form has to be in. Left out: BEFORE_WORK when the technician stopped work, else BEFORE_CLOSEOUT' })
  @IsOptional()
  @IsEnum(FormStage)
  stage?: FormStage;

  @ApiPropertyOptional({ description: 'The technician reads it on the phone', maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class DenyFormRequestDto {
  @ApiProperty({ description: 'Why. The technician reads it on the phone', maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class AskFormRequestDto {
  @ApiProperty({ description: 'The question. The technician reads it on the phone', maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  message?: string;
}
