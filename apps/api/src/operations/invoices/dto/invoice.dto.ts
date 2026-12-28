import {
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';

export class SendInvoiceDto {
  @IsString()
  @MinLength(3)
  recipient!: string;

  @IsOptional()
  @IsString()
  cc?: string;

  @IsString()
  @MinLength(3)
  subject!: string;

  @IsOptional()
  @IsString()
  message?: string;
}

export class SaveInvoiceDto {
  @IsOptional()
  @IsString()
  invoiceNotes?: string;

  @IsOptional()
  @IsString()
  netsuiteRef?: string;
}
