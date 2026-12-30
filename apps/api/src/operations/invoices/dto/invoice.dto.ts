import { Transform, type TransformFnParams } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { ListQueryDto } from '../../../common/dto/list-query.dto';
import { INVOICE_STATES, type InvoiceState } from '../invoice-state';

/** An emptied field is null: nothing is written on the invoice. */
const Blank = () => Transform(({ value }: TransformFnParams): unknown => (typeof value === 'string' ? value.trim() || null : value));
const Day = () => IsDateString({ strict: true }, { message: 'Enter a valid date.' });

/** What the office writes on an invoice. One that is left out stays as it was. */
export class InvoiceFieldsDto {
  @IsOptional() @Blank() @IsString() @MaxLength(60)
  number?: string | null;

  @Day()
  invoiceDate!: string;

  @IsOptional() @Blank() @Day()
  dueDate?: string | null;

  @IsOptional() @Blank() @IsString() @MaxLength(100)
  terms?: string | null;

  @IsOptional() @Blank() @IsString() @MaxLength(200)
  poNumber?: string | null;

  @IsOptional() @Blank() @IsString() @MaxLength(300)
  recipient?: string | null;
}

export class CreateInvoiceDto extends InvoiceFieldsDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Choose at least one ticket.' })
  @ArrayMaxSize(200)
  @IsString({ each: true })
  ticketIds!: string[];

  /** Why it goes ahead although a job still needs its customer PO. */
  @IsOptional() @IsString() @MaxLength(1000)
  poReason?: string;
}

export class SendInvoiceDto {
  @IsString() @Matches(/\S/, { message: 'Say who the invoice went to.' }) @MaxLength(300)
  recipient!: string;

  @Day()
  sentOn!: string;
}

export class UndoInvoiceDto {
  @IsString({ message: 'Write down why the invoice is undone.' }) @Matches(/\S/, { message: 'Write down why the invoice is undone.' }) @MaxLength(1000)
  reason!: string;
}

export class InvoiceListQueryDto extends ListQueryDto {
  @IsOptional() @IsIn(INVOICE_STATES)
  state?: InvoiceState;

  @IsOptional() @IsString()
  customerId?: string;

  @IsOptional() @IsString()
  workOrderId?: string;

  @IsOptional() @IsString()
  ticketId?: string;
}

export class InvoiceDraftQueryDto {
  /** Ids with a comma between them. */
  @IsString() @Matches(/\S/, { message: 'Choose at least one ticket.' })
  ticketIds!: string;
}
