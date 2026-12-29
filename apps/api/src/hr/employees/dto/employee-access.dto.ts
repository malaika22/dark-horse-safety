import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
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

export class EnableLoginDto {
  @ApiPropertyOptional({ description: 'Also turn the phone app back on' })
  @IsOptional()
  @IsBoolean()
  phoneApp?: boolean;
}
