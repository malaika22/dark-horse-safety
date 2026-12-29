import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { FormStage } from '@prisma/client';
import { IsBoolean, IsEnum, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { ListQueryDto } from '../../../common/dto/list-query.dto';

export class FormRuleListQueryDto extends ListQueryDto {
  @ApiPropertyOptional({ description: 'The rules for this customer: its own, and those for all customers' })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ description: 'The rules for this job type: its own, and those for all types' })
  @IsOptional()
  @IsString()
  jobType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  formId?: string;

  @ApiPropertyOptional({ enum: FormStage })
  @IsOptional()
  @IsEnum(FormStage)
  stage?: FormStage;

  @ApiPropertyOptional({ enum: ['yes', 'no'] })
  @IsOptional()
  @IsIn(['yes', 'no'])
  on?: 'yes' | 'no';
}

/** Null means "all", and has to be said: a field left out of a new rule is refused. */
const saidOrAll = (_: object, value: unknown) => value !== null;

export class CreateFormRuleDto {
  @ApiProperty({ nullable: true, type: String, description: 'Null: all customers' })
  @ValidateIf(saidOrAll)
  @IsUUID(undefined, { message: 'Choose a customer, or all customers' })
  customerId!: string | null;

  @ApiProperty({ nullable: true, type: String, description: 'One job type. Null: all types' })
  @ValidateIf(saidOrAll)
  @IsString({ message: 'Choose a job type, or all job types' })
  @MaxLength(120)
  jobType!: string | null;

  @ApiProperty({ description: 'A form technicians can open (SafetyForm id)' })
  @IsString({ message: 'Choose a form' })
  @MinLength(1, { message: 'Choose a form' })
  formId!: string;

  @ApiProperty({ enum: FormStage })
  @IsEnum(FormStage, { message: 'Choose when the form is needed' })
  stage!: FormStage;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  on?: boolean;
}

export class TestFormRulesDto {
  @ApiPropertyOptional({ description: 'Left out: a customer no rule names' })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ description: 'As on the work order: several types are separated by ";"' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  jobType?: string;

  @ApiPropertyOptional({ description: 'A work order number. That job is tested, and the other two are not read' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  workOrder?: string;
}

export class StartCheckDto {
  @ApiProperty({ description: 'True: work is refused while a before-work form is missing. False: it only warns' })
  @IsBoolean()
  on!: boolean;
}

export class UpdateFormRuleDto extends PartialType(CreateFormRuleDto) {}
