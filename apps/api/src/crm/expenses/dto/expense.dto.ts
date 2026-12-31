import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ListQueryDto } from '../../../common/dto/list-query.dto';

/** What the list calls a status; `open` is every app-made expense that is not approved. */
export const EXPENSE_STATES = ['waiting', 'returned', 'approved', 'draft', 'client'] as const;
export type ExpenseState = (typeof EXPENSE_STATES)[number];
export const EXPENSE_RECEIPTS = ['yes', 'statement', 'no'] as const;
export type ExpenseReceipt = (typeof EXPENSE_RECEIPTS)[number];

export class ExpenseListQueryDto extends ListQueryDto {
  @ApiPropertyOptional({ description: '14d, 30d, 90d, 12m (the default), 2023, 2023-Q3, 2023-07 or all' })
  @IsOptional()
  @IsString()
  period?: string;

  @ApiPropertyOptional({ description: 'ISO date YYYY-MM-DD' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ description: 'ISO date YYYY-MM-DD' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ description: 'Employee id, or the name on the expense when it has no employee' })
  @IsOptional()
  @IsString()
  person?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional({ enum: [...EXPENSE_STATES, 'open'] })
  @IsOptional()
  @IsIn([...EXPENSE_STATES, 'open'])
  status?: ExpenseState | 'open';

  @ApiPropertyOptional({ enum: EXPENSE_RECEIPTS, description: 'statement: only on the client card statement form' })
  @IsOptional()
  @IsIn(EXPENSE_RECEIPTS)
  receipt?: ExpenseReceipt;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customer?: string;

  @ApiPropertyOptional({ description: 'Work order id' })
  @IsOptional()
  @IsUUID()
  job?: string;
}

export class ExpenseExportDto extends ExpenseListQueryDto {
  @ApiPropertyOptional({ enum: ['csv', 'pdf', 'xlsx'], default: 'csv' })
  @IsOptional()
  @IsIn(['csv', 'pdf', 'xlsx'])
  format?: 'csv' | 'pdf' | 'xlsx' = 'csv';
}

export class ExpenseAttendeeDto {
  @ApiProperty()
  @IsString()
  id!: string;

  @ApiProperty()
  @IsString()
  label!: string;

  @ApiPropertyOptional({ enum: ['contact', 'user'] })
  @IsOptional()
  @IsString()
  kind?: string;
}

/** No status here: the server decides it. A field that is not listed is refused with 400. */
export class CreateExpenseDto {
  @ApiProperty({ description: 'ISO date YYYY-MM-DD or datetime; the day is kept' })
  @IsDateString()
  expenseDate!: string;

  @ApiProperty()
  @IsString()
  @Matches(/\S/, { message: 'Enter the vendor' })
  @MaxLength(200)
  merchant!: string;

  @ApiProperty()
  @IsString()
  @Matches(/\S/, { message: 'Choose a category' })
  @MaxLength(80)
  category!: string;

  @ApiProperty()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Enter the amount, like 142.60' })
  @Min(0.01, { message: 'The amount must be more than zero' })
  @Max(999_999_999, { message: 'That amount is too high' })
  amount!: number;

  @ApiPropertyOptional({ description: 'Keep it as a draft. Only a new expense or a draft can be one' })
  @IsOptional()
  @IsBoolean()
  draft?: boolean;

  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsUUID()
  customerId?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'The site' })
  @IsOptional()
  @IsUUID()
  locationId?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'The job; its customer and site are taken over' })
  @IsOptional()
  @IsUUID()
  workOrderId?: string | null;

  @ApiPropertyOptional({ description: 'Who spent it. Admins and supervisors only; for anyone else it is the person signed in' })
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  paymentMethod?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  reimbursable?: boolean;

  @ApiPropertyOptional({ type: [ExpenseAttendeeDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ExpenseAttendeeDto)
  attendees?: ExpenseAttendeeDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  noReceipt?: boolean;

  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsString()
  missingReceiptReason?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'A file uploaded to the expenses folder' })
  @IsOptional()
  @IsString()
  receiptUrl?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsString()
  receiptFileName?: string | null;

  @ApiPropertyOptional({ nullable: true, type: Number })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  receiptFileSizeBytes?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  receiptCaptureMethod?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  receiptLat?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  receiptLng?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  receiptCapturedAt?: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsString()
  notes?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  salesActivityId?: string;
}

export class UpdateExpenseDto extends PartialType(CreateExpenseDto) {}

export class ReturnExpenseDto {
  @ApiProperty({ description: 'What must be fixed; the person sees it' })
  @IsString({ message: 'Write why you send it back' })
  @Matches(/\S/, { message: 'Write why you send it back' })
  @MaxLength(500)
  reason!: string;
}
