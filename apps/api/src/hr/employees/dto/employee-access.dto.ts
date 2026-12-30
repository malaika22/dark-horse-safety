import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { IsLoginIdentifier } from '../../../common/validators/is-login-identifier.decorator';

export class ChangeLoginRoleDto {
  @ApiProperty({ enum: UserRole, example: 'TECHNICIAN' })
  @IsEnum(UserRole)
  role!: UserRole;
}

export class CreateLoginDto extends ChangeLoginRoleDto {
  @ApiProperty({
    example: 'name@example.com',
    description: 'Email address or mobile number the person signs in with',
  })
  @IsLoginIdentifier()
  signInName!: string;
}

const OFFICE_ROLES = [
  UserRole.ADMIN,
  UserRole.SUPERVISOR,
  UserRole.OPERATOR,
] as const;

/** A login for someone who is not an employee. */
export class CreateOfficeLoginDto {
  @ApiProperty()
  @Matches(/\S/, { message: 'First name is required' })
  @MaxLength(80)
  firstName!: string;

  @ApiProperty()
  @Matches(/\S/, { message: 'Last name is required' })
  @MaxLength(80)
  lastName!: string;

  @ApiProperty({
    example: 'name@example.com',
    description: 'Email address or mobile number the person signs in with',
  })
  @IsLoginIdentifier()
  signInName!: string;

  @ApiProperty({ enum: OFFICE_ROLES })
  @IsIn(OFFICE_ROLES, {
    message:
      "Choose Admin, Supervisor or Operator. A technician's login is made on the employee's page.",
  })
  role!: (typeof OFFICE_ROLES)[number];
}

export class ApproveSignUpDto extends ChangeLoginRoleDto {
  @ApiProperty({ description: 'The waiting sign-up, as chosen by the admin' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  signUpId!: string;

  @ApiProperty({
    example: 'name@example.com',
    description:
      'The email the person says they signed up with (the mobile number when there was no email), typed in full. It has to match the sign-up.',
  })
  @IsLoginIdentifier()
  signInName!: string;
}

/** A sign-up of someone who is not on the employee list yet. */
export class ApproveNewSignUpDto {
  @ApiProperty({
    example: 'name@example.com',
    description:
      'The email the person says they signed up with (the mobile number when there was no email), typed in full. It has to match the sign-up.',
  })
  @IsLoginIdentifier()
  signInName!: string;

  @ApiProperty({ example: 'Alex' })
  @Matches(/\S/, { message: 'First name is required' })
  @MaxLength(80)
  firstName!: string;

  @ApiProperty({ example: 'Rivera' })
  @Matches(/\S/, { message: 'Last name is required' })
  @MaxLength(80)
  lastName!: string;

  @ApiProperty({ example: 'Field Technician' })
  @Matches(/\S/, { message: 'Role is required' })
  @MaxLength(80)
  roleTitle!: string;

  @ApiPropertyOptional({ description: 'The employee who supervises them' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  supervisorId?: string;
}

export class EnableLoginDto {
  @ApiPropertyOptional({ description: 'Also turn the phone app back on' })
  @IsOptional()
  @IsBoolean()
  phoneApp?: boolean;
}

export class TurnOffLoginDto {
  @ApiPropertyOptional({ description: 'Why, for the history' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}
