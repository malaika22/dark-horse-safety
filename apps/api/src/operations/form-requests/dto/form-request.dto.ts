import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class FormRequestActionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  note?: string;

  @ApiPropertyOptional({ description: 'Deny / reject reason' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reason?: string;

  @ApiPropertyOptional({ description: 'More-info message to technician' })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  message?: string;

  @ApiPropertyOptional({ description: 'Issue flagged for correction' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  issue?: string;

  @ApiPropertyOptional({ description: 'Correction instructions for tech' })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  instructions?: string;
}

export class CreateFormCorrectionDto {
  @ApiProperty({
    description: 'SafetyFormSubmission id the correction is raised on',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  submissionId!: string;

  @ApiProperty({ description: 'What is wrong with the submitted form' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  issue!: string;

  @ApiProperty({ description: 'What the technician should do' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  instructions!: string;
}

export class FormCorrectionSourceQueryDto {
  @ApiPropertyOptional({
    description: 'Search code, WO, form, technician or customer',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;

  @ApiPropertyOptional({ description: 'One submission by id' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  id?: string;
}
