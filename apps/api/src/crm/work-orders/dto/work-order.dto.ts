import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { ListQueryDto } from '../../../common/dto/list-query.dto';
import { JOB_STATUSES } from '../job-flow';

export class TechnicianTruckDto {
  @ApiProperty({ description: 'One of technicianIds' })
  @IsUUID('all')
  technicianId!: string;

  @ApiProperty({ description: 'The truck this technician takes, by its fleet name (DHS-1012)' })
  @IsString()
  @MaxLength(80)
  truck!: string;
}

export class WorkOrderListQueryDto extends ListQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional({ description: 'Jobs of this contact: picked on it, or named on the client\'s work order' })
  @IsOptional()
  @IsUUID()
  contactId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  quoteId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({
    description:
      'Comma-separated date chips: TODAY, THIS WEEK, FUTURE, MULTI-DAY, ROLLED OVER',
  })
  @IsOptional()
  @IsString()
  dates?: string;

  @ApiPropertyOptional({ description: 'Comma-separated exception chips' })
  @IsOptional()
  @IsString()
  exceptions?: string;

  @ApiPropertyOptional({ description: 'Job date from this day on' })
  @IsOptional()
  @IsDateString({ strict: true })
  from?: string;

  @ApiPropertyOptional({ description: 'Job date up to this day' })
  @IsOptional()
  @IsDateString({ strict: true })
  to?: string;

  @ApiPropertyOptional({ description: "The customer's rep: a user id, or the name of a rep with no login" })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  rep?: string;

  @ApiPropertyOptional({ description: 'Job dates by name: 30d, 12m, 2026, 2026-Q3, 2026-07 (instead of from / to)' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  period?: string;

  @ApiPropertyOptional({ description: 'One job type, as the client writes it; RIG for rig work orders' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  jobType?: string;

  @ApiPropertyOptional({ description: 'Employee id of someone on the job, or NONE for nobody' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  tech?: string;

  @ApiPropertyOptional({ description: 'Truck of the job: given to a technician on it, or named on the work order' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  truck?: string;

  @ApiPropertyOptional({ enum: ['BILLED', 'WAITING', 'NOT_BILLED'] })
  @IsOptional()
  @IsIn(['BILLED', 'WAITING', 'NOT_BILLED'])
  billing?: 'BILLED' | 'WAITING' | 'NOT_BILLED';

  @ApiPropertyOptional({ enum: ['FILED', 'NONE'] })
  @IsOptional()
  @IsIn(['FILED', 'NONE'])
  forms?: 'FILED' | 'NONE';
}

export class HoldCancelWorkOrderDto {
  @ApiProperty()
  @IsString()
  @MaxLength(2000)
  reason!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  note?: string;

  @ApiPropertyOptional({ description: 'The status the job showed when the person decided; refused with 409 if it has moved since' })
  @IsOptional()
  @IsIn(JOB_STATUSES)
  expectedStatus?: string;
}

export class JobEquipmentDto {
  @ApiProperty({ example: 'GM-0001', description: 'The code of a fleet asset' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  assetCode!: string;
}

export class AllowStartDto {
  @ApiProperty({ description: "Why the work may start without the forms, kept in the job's history" })
  @IsString()
  @MaxLength(500)
  reason!: string;
}

export class ReleaseWorkOrderDto {
  @ApiPropertyOptional({ description: 'Why it goes on, kept in the history' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;

  @ApiPropertyOptional({ description: 'The status the job showed when the person decided; refused with 409 if it has moved since' })
  @IsOptional()
  @IsIn(JOB_STATUSES)
  expectedStatus?: string;

  @ApiPropertyOptional({ description: 'Why it goes ahead although a dispatch check blocks it; without it a block refuses the save (409 DISPATCH_BLOCKED)' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  overrideReason?: string;
}

export class CancelWorkOrderDto {
  @ApiProperty({
    example: 'CUSTOMER CANCELLED',
  })
  @IsString()
  @MaxLength(200)
  reason!: string;

  @ApiPropertyOptional({
    enum: ['KEEP_BILLABLE', 'KEEP_NON_BILLABLE'],
    description: "How the job's worked hours are marked. They are never deleted; approved and locked ones, and those of a closed pay cycle, stay as they are",
  })
  @IsOptional()
  @IsIn(['KEEP_BILLABLE', 'KEEP_NON_BILLABLE'])
  timeHandling?: 'KEEP_BILLABLE' | 'KEEP_NON_BILLABLE';

  @ApiPropertyOptional({
    description: 'PO keep/cancel decisions keyed by PO code',
  })
  @IsOptional()
  @IsObject()
  poActions?: Record<string, 'KEEP' | 'CANCEL'>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  notifyTechnicians?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  note?: string;

  @ApiPropertyOptional({ description: 'The status the job showed when the person decided; refused with 409 if it has moved since' })
  @IsOptional()
  @IsIn(JOB_STATUSES)
  expectedStatus?: string;
}

export class RequestPurchaseOrderDto {
  @ApiProperty()
  @IsString()
  @MaxLength(300)
  to!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  cc?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(500)
  subject!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(8000)
  message?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  neededBy?: string;
}

export class AttachPurchaseOrderDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  poNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(260)
  fileName?: string;

  @ApiPropertyOptional({ description: 'The date on the PO, YYYY-MM-DD' })
  @IsOptional()
  @IsDateString({ strict: true })
  poDate?: string;

  @ApiPropertyOptional({ description: 'The PO file: the url POST /crm/uploads answered with' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Matches(/^(\/uploads\/|https:\/\/)\S+$/, { message: 'fileUrl must come from POST /crm/uploads' })
  fileUrl?: string;
}

export class ExportJobPacketDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  include?: string[];

  @ApiPropertyOptional({ enum: ['NONE', 'DRAFT', 'FINAL'] })
  @IsOptional()
  @IsIn(['NONE', 'DRAFT', 'FINAL'])
  watermark?: 'NONE' | 'DRAFT' | 'FINAL';
}

export class RequestDocumentDto {
  @ApiProperty()
  @IsString()
  @MaxLength(200)
  documentName!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;
}

export class CreateWorkOrderDto {
  @ApiProperty()
  @IsUUID()
  customerId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  category?: string;

  @ApiPropertyOptional({ enum: ['DRAFT', 'OPEN'] })
  @IsOptional()
  @IsIn(['DRAFT', 'OPEN'])
  status?: 'DRAFT' | 'OPEN';

  @ApiPropertyOptional({ description: 'Job day, YYYY-MM-DD (yard day)' })
  @IsOptional()
  @IsDateString({ strict: true })
  serviceDate?: string;

  @ApiPropertyOptional({
    description: 'Last day of a multi-day job, YYYY-MM-DD',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  serviceEndDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  scheduledStart?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  scheduledEnd?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(8000)
  notes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  quoteId?: string;

  @ApiPropertyOptional({ description: 'The person knows the quote became a job already and wants another one from it; without it such a quote is refused (409 ALREADY_CONVERTED)' })
  @IsOptional()
  @IsBoolean()
  anotherJob?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assignedRepId?: string;

  @ApiPropertyOptional({ description: 'Customer PO / AFE / cost code' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  poNumber?: string;

  @ApiPropertyOptional({ description: "The customer's contact for the job: one of the customer's contacts" })
  @IsOptional()
  @IsUUID()
  contactId?: string;

  @ApiPropertyOptional({ description: 'What is to be done' })
  @IsOptional()
  @IsString()
  @MaxLength(8000)
  scope?: string;

  @ApiPropertyOptional({ type: [String], description: 'Forms this job needs besides what the rules ask for; they count as missing until filed' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  requiredForms?: string[];

  @ApiPropertyOptional({ description: 'Urgent: the phone shows "High priority" on the job' })
  @IsOptional()
  @IsBoolean()
  highPriority?: boolean;

  @ApiPropertyOptional({ description: 'Does the customer need a PO for this job? A new job takes the customer\'s setting when this is left out' })
  @IsOptional()
  @IsBoolean()
  poRequired?: boolean;

  @ApiPropertyOptional({ description: 'The date on the customer PO, YYYY-MM-DD' })
  @IsOptional()
  @IsDateString({ strict: true })
  poDate?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Technicians to put on the dispatch board (to dispatch)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsUUID('all', { each: true })
  technicianIds?: string[];

  @ApiPropertyOptional({ type: [TechnicianTruckDto], description: 'The truck of each technician put on the board here' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => TechnicianTruckDto)
  trucks?: TechnicianTruckDto[];

  @ApiPropertyOptional({ description: 'Why it goes ahead although a dispatch check blocks it; without it a block refuses the save (409 DISPATCH_BLOCKED)' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  overrideReason?: string;
}

/** PATCH body: approve (complete) and small edits. Completed work orders are read-only (the service refuses). */
export class UpdateWorkOrderDto {
  @ApiPropertyOptional({ enum: ['DRAFT', 'OPEN', 'IN_PROGRESS', 'COMPLETE'] })
  @IsOptional()
  @IsIn(['DRAFT', 'OPEN', 'IN_PROGRESS', 'COMPLETE'])
  status?: 'DRAFT' | 'OPEN' | 'IN_PROGRESS' | 'COMPLETE';

  @ApiPropertyOptional({ description: 'The status the job showed when the person decided; refused with 409 if it has moved since' })
  @IsOptional()
  @IsIn(JOB_STATUSES)
  expectedStatus?: string;

  @ApiPropertyOptional({ description: 'updatedAt of the job when the form was opened; refused with 409 JOB_CHANGED if anything on it was saved since' })
  @IsOptional()
  @IsISO8601()
  expectedUpdatedAt?: string;

  @ApiPropertyOptional({ description: 'Another customer: only while the job is open, nobody accepted it and it is not from a quote' })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString({ strict: true })
  serviceDate?: string;

  @ApiPropertyOptional({ description: 'Last day of a multi-day job, YYYY-MM-DD; null for a job of one day', nullable: true, type: String })
  @IsOptional()
  @IsDateString({ strict: true })
  serviceEndDate?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  scheduledStart?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  scheduledEnd?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(8000)
  notes?: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsUUID()
  locationId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assignedRepId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  poNumber?: string;

  @ApiPropertyOptional({ description: "The customer's contact for the job: one of the customer's contacts", nullable: true, type: String })
  @IsOptional()
  @IsUUID()
  contactId?: string | null;

  @ApiPropertyOptional({ description: 'What is to be done' })
  @IsOptional()
  @IsString()
  @MaxLength(8000)
  scope?: string;

  @ApiPropertyOptional({ type: [String], description: 'The forms this job needs besides what the rules ask for: the whole list, one left out is taken off' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  requiredForms?: string[];

  @ApiPropertyOptional({ description: 'Urgent: the phone shows "High priority" on the job' })
  @IsOptional()
  @IsBoolean()
  highPriority?: boolean;

  @ApiPropertyOptional({ description: 'Does the customer need a PO for this job? A new job takes the customer\'s setting when this is left out' })
  @IsOptional()
  @IsBoolean()
  poRequired?: boolean;

  @ApiPropertyOptional({ description: 'The date on the customer PO, YYYY-MM-DD', nullable: true, type: String })
  @IsOptional()
  @IsDateString({ strict: true })
  poDate?: string | null;

  @ApiPropertyOptional({
    type: [String],
    description: 'Add technicians to the dispatch board (to dispatch)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsUUID('all', { each: true })
  technicianIds?: string[];

  @ApiPropertyOptional({ type: [TechnicianTruckDto], description: 'The truck of each technician put on the board here' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => TechnicianTruckDto)
  trucks?: TechnicianTruckDto[];

  @ApiPropertyOptional({
    description: 'Stamp crew assigned (needs a live dispatch)',
  })
  @IsOptional()
  @IsBoolean()
  crewAssigned?: boolean;

  @ApiPropertyOptional({
    description: 'Stamp equipment assigned (needs a fleet asset on the job)',
  })
  @IsOptional()
  @IsBoolean()
  equipmentAssigned?: boolean;

  @ApiPropertyOptional({
    description: 'Stamp forms completed (needs filed forms)',
  })
  @IsOptional()
  @IsBoolean()
  formsCompleted?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  eligibilityVerified?: boolean;

  @ApiPropertyOptional({ description: 'Why it goes ahead although a dispatch check blocks it; without it a block refuses the save (409 DISPATCH_BLOCKED)' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  overrideReason?: string;
}
