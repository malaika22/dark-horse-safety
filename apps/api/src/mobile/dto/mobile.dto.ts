import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsStrongPassword } from '../../common/validators/is-strong-password.decorator';

export class Idem {
  @ApiPropertyOptional({ example: '3f1c2a40-7b1e-4d2a-9c11-0a1b2c3d4e5f', maxLength: 100 })
  @IsOptional() @IsString() @MaxLength(100) clientRequestId?: string;
}

export class PageQuery {
  @ApiPropertyOptional({ example: 1, minimum: 1 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ example: 25, minimum: 1, maximum: 100 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

/** A file sent inline as base64 (raw or data URL). The server stores it and keeps the URL. */
export class FileInput {
  @ApiProperty({ example: 'signature.png' })
  @IsString() @IsNotEmpty() @MaxLength(200) fileName!: string;
  @ApiPropertyOptional({ example: 'image/png' })
  @IsOptional() @IsString() @MaxLength(100) mimeType?: string;
  @ApiProperty({ description: 'Raw base64 or a data URL. About 5 MB at most.' })
  @IsString() @IsNotEmpty() @MaxLength(7_000_000) contentBase64!: string;
}

export class OtpRequestDto {
  @ApiProperty({ example: 'tech@example.com', description: 'Email or phone. Phone is matched on digits only.' })
  @IsString() @IsNotEmpty() @MaxLength(255) identifier!: string;
  @ApiProperty({ enum: ['LOGIN', 'RESET_PASSWORD'], example: 'LOGIN' })
  @IsIn(['LOGIN', 'RESET_PASSWORD']) purpose!: 'LOGIN' | 'RESET_PASSWORD';
}
export class OtpVerifyDto extends OtpRequestDto {
  @ApiProperty({ example: '04821', minLength: 5, maxLength: 5 })
  @IsString() @MinLength(5) @MaxLength(5) code!: string;
}
export class ResetPasswordDto {
  @ApiProperty({ example: 'hex-reset-token-from-verify' })
  @IsString() @IsNotEmpty() resetToken!: string;
  @ApiProperty({ example: 'Newpass1', description: '7–128 chars, at least one letter and one number.' })
  @IsStrongPassword() newPassword!: string;
}
export class LockedHelpDto {
  @ApiProperty({ example: 'tech@example.com', description: 'The email or phone the person tried to sign in with.' })
  @IsString() @IsNotEmpty() @MaxLength(255) identifier!: string;
}
export class LogoutDto {
  @ApiPropertyOptional({ example: 'install-uuid' })
  @IsOptional() @IsString() deviceId?: string;
}

export class UpdateProfileDto {
  @ApiPropertyOptional({ example: '15550101234' })
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @ApiPropertyOptional({ example: 'Sam' })
  @IsOptional() @IsString() @MaxLength(60) emergencyContactName?: string;
  @ApiPropertyOptional({ example: '15550109999' })
  @IsOptional() @IsString() @MaxLength(30) emergencyContactPhone?: string;
}
export class HomeLocationDto {
  @ApiProperty({ example: '1 Main St, Dallas, TX' })
  @IsString() @Matches(/\S/, { message: 'address should not be empty' }) @MaxLength(300) address!: string;
  @ApiPropertyOptional({ example: 32.78, minimum: -90, maximum: 90, description: 'With lng, or neither: an address typed by hand has no map pin.' })
  @ValidateIf((dto: HomeLocationDto) => dto.lat != null || dto.lng != null) @IsNumber() @Min(-90) @Max(90) lat?: number | null;
  @ApiPropertyOptional({ example: -96.8, minimum: -180, maximum: 180 })
  @ValidateIf((dto: HomeLocationDto) => dto.lat != null || dto.lng != null) @IsNumber() @Min(-180) @Max(180) lng?: number | null;
}
export class HomeLocationChangeDto extends HomeLocationDto {
  @ApiPropertyOptional({ example: 'a1b2c3', description: 'Makes a double tap safe.' })
  @IsOptional() @IsString() @MaxLength(100) clientRequestId?: string;
  @ApiPropertyOptional({ example: 'Moved across town' })
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}
export class ChangePasswordDto {
  @ApiProperty({ example: 'Oldpass1' })
  @IsString() @IsNotEmpty() currentPassword!: string;
  @ApiProperty({ example: 'Newpass1' })
  @IsStrongPassword() newPassword!: string;
}
export class SettingsDto {
  @ApiPropertyOptional({ enum: ['REGULAR', 'ON_JOB_TRAINING', 'NON_BILLABLE'], example: 'REGULAR' })
  @IsOptional() @IsIn(['REGULAR', 'ON_JOB_TRAINING', 'NON_BILLABLE']) defaultTimeCategory?: string;
  @ApiPropertyOptional({ example: true })
  @IsOptional() @IsBoolean() notificationsEnabled?: boolean;
  @ApiPropertyOptional({ example: 'Safety training', description: 'Used at clock-in when defaultTimeCategory is NON_BILLABLE and no reason is sent. An empty text removes it.' })
  @IsOptional() @IsString() @MaxLength(500) defaultNonBillableReason?: string;
  @ApiPropertyOptional({ example: true })
  @IsOptional() @IsBoolean() autoSync?: boolean;
  @ApiPropertyOptional({ example: 15, description: 'Minutes, 5 to 1440' })
  @IsOptional() @IsInt() @Min(5) @Max(1440) syncEveryMinutes?: number;
}
export class DeviceDto {
  @ApiProperty({ example: 'install-uuid' })
  @IsString() @IsNotEmpty() @MaxLength(120) deviceId!: string;
  @ApiProperty({ enum: ['ios', 'android'], example: 'ios' })
  @IsIn(['ios', 'android']) platform!: 'ios' | 'android';
  @ApiPropertyOptional({ example: 'apns-or-fcm-token' })
  @IsOptional() @IsString() @MaxLength(500) pushToken?: string;
  @ApiPropertyOptional({ example: '1.4.0' })
  @IsOptional() @IsString() @MaxLength(30) appVersion?: string;
  @ApiPropertyOptional({ enum: ['ALWAYS', 'WHILE_USING', 'DENIED'], example: 'WHILE_USING' })
  @IsOptional() @IsIn(['ALWAYS', 'WHILE_USING', 'DENIED']) locationPermission?: string;
  @ApiPropertyOptional({ example: true })
  @IsOptional() @IsBoolean() pushEnabled?: boolean;
}
export class NoteDto extends Idem {
  @ApiPropertyOptional({ example: 'Need a hand with the vessel entry' })
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}
export const HELP_ISSUE_TYPES = ['SAFETY_ISSUE', 'EQUIPMENT_ISSUE', 'CUSTOMER_ISSUE', 'SCHEDULE_ISSUE', 'FORM_DOCUMENT_ISSUE', 'OTHER'] as const;
export class RequestHelpDto extends NoteDto {
  @ApiProperty({ enum: HELP_ISSUE_TYPES, example: 'SAFETY_ISSUE' })
  @IsIn(HELP_ISSUE_TYPES) issueType!: (typeof HELP_ISSUE_TYPES)[number];
  @ApiPropertyOptional({ type: () => FileInput, description: 'One photo: JPEG, PNG, WebP, HEIC or GIF, sent inline.' })
  @IsOptional() @ValidateNested() @Type(() => FileInput) photo?: FileInput;
}
export class SupervisorMessageDto extends Idem {
  @ApiPropertyOptional({ example: 'Gate code' })
  @IsOptional() @IsString() @MaxLength(150) subject?: string;
  @ApiProperty({ example: 'Customer changed the muster point.' })
  @IsString() @Matches(/\S/, { message: 'body should not be empty' }) @MaxLength(1000) body!: string;
  @ApiPropertyOptional({ example: 'work-order-uuid' })
  @IsOptional() @IsString() workOrderId?: string;
}

export class GeoDto extends Idem {
  @ApiPropertyOptional({ example: 32.78 })
  @IsOptional() @IsNumber() lat?: number;
  @ApiPropertyOptional({ example: -96.8 })
  @IsOptional() @IsNumber() lng?: number;
  @ApiPropertyOptional({ example: 8 })
  @IsOptional() @IsNumber() accuracyM?: number;
  @ApiPropertyOptional({ example: '2026-11-07T12:05:00.000Z' })
  @IsOptional() @IsDateString() capturedAt?: string;
}
export class ClockInDto extends GeoDto {
  @ApiPropertyOptional({ example: 'work-order-uuid' })
  @IsOptional() @IsString() workOrderId?: string;
  @ApiPropertyOptional({ example: 'assignment-uuid' })
  @IsOptional() @IsString() assignmentId?: string;
  @ApiPropertyOptional({ enum: ['REGULAR', 'ON_JOB_TRAINING', 'NON_BILLABLE'], example: 'REGULAR' })
  @IsOptional() @IsIn(['REGULAR', 'ON_JOB_TRAINING', 'NON_BILLABLE']) category?: string;
  @ApiPropertyOptional({ example: 'Waiting on customer', description: 'Required when category is NON_BILLABLE.' })
  @IsOptional() @IsString() @MaxLength(200) nonBillableReason?: string;
  @ApiPropertyOptional({ example: 'Arrived at north gate' })
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}
export class ClockOutDto extends GeoDto {
  @ApiPropertyOptional({ example: 'Site handover done, gate locked.' })
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}
export class PauseDto extends Idem {
  @ApiProperty({
    enum: ['BREAK', 'WAITING_ON_CUSTOMER', 'EQUIPMENT_ISSUE', 'TRAVEL_STANDBY', 'ADMIN_TASK', 'NON_BILLABLE_CUSTOMER_DELAY', 'OTHER'],
    example: 'BREAK',
  })
  @IsIn(['BREAK', 'WAITING_ON_CUSTOMER', 'EQUIPMENT_ISSUE', 'TRAVEL_STANDBY', 'ADMIN_TASK', 'NON_BILLABLE_CUSTOMER_DELAY', 'OTHER'])
  reason!: string;
  @ApiPropertyOptional({ example: 'Lunch', description: 'Required when reason is EQUIPMENT_ISSUE or OTHER.' })
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @ApiPropertyOptional({ type: () => FileInput, description: 'Send the photo inline.' })
  @IsOptional() @ValidateNested() @Type(() => FileInput) photo?: FileInput;
  @ApiPropertyOptional({ example: '2026-11-07T16:00:00.000Z' })
  @IsOptional() @IsDateString() capturedAt?: string;
}
export class ResumeDto extends Idem {
  @ApiPropertyOptional({ example: '2026-11-07T16:30:00.000Z' })
  @IsOptional() @IsDateString() capturedAt?: string;
}
export class SyncEventDto {
  @ApiProperty({ example: 'uuid-1' })
  @IsString() @IsNotEmpty() clientRequestId!: string;
  @ApiProperty({ enum: ['CLOCK_IN', 'CLOCK_OUT', 'PAUSE', 'RESUME'], example: 'CLOCK_IN' })
  @IsIn(['CLOCK_IN', 'CLOCK_OUT', 'PAUSE', 'RESUME']) type!: string;
  @ApiProperty({
    example: { workOrderId: 'uuid', lat: 32.78, lng: -96.8, capturedAt: '2026-11-07T12:05:00.000Z' },
  })
  @IsObject() payload!: Record<string, unknown>;
}
export class SyncDto {
  @ApiProperty({ type: [SyncEventDto] })
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => SyncEventDto) events!: SyncEventDto[];
  @ApiPropertyOptional({ example: 'install-uuid', description: 'The phone that sends them, as registered with DV-1.' })
  @IsOptional() @IsString() @MaxLength(120) deviceId?: string;
}
export const QUEUE_TYPES = ['TIME_EVENT', 'GPS_EVENT', 'FORM_SUBMISSION', 'FORM_DRAFT', 'PHOTO', 'NOTE', 'SIGNATURE', 'ADDITIONAL_FORM_REQUEST', 'TIME_CORRECTION', 'TIME_OFF', 'SALES_TICKET', 'CLOSEOUT', 'OTHER'] as const;
export class QueueItemDto {
  @ApiProperty({ example: 'uuid-1' })
  @IsString() @IsNotEmpty() @MaxLength(100) clientRequestId!: string;
  @ApiProperty({ enum: QUEUE_TYPES, example: 'FORM_SUBMISSION' })
  @IsIn(QUEUE_TYPES) type!: string;
  @ApiProperty({ enum: ['QUEUED', 'FAILED'], example: 'FAILED' })
  @IsIn(['QUEUED', 'FAILED']) status!: 'QUEUED' | 'FAILED';
  @ApiPropertyOptional({ example: 'JSA, WO-100', description: 'What it belongs to, in words' })
  @IsOptional() @IsString() @MaxLength(120) relatedTo?: string;
  @ApiProperty({ example: '2026-11-07T14:11:00.000Z' })
  @IsDateString() createdAt!: string;
  @ApiPropertyOptional({ example: 'Server timeout' })
  @IsOptional() @IsString() @MaxLength(200) errorMessage?: string;
  @ApiPropertyOptional({ example: 48213 })
  @IsOptional() @IsInt() @Min(0) sizeBytes?: number;
}
export class QueueReportDto {
  @ApiProperty({ example: 'install-uuid' })
  @IsString() @IsNotEmpty() @MaxLength(120) deviceId!: string;
  @ApiProperty({ type: [QueueItemDto], description: 'Everything the phone still holds. Empty when all is sent.' })
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => QueueItemDto) items!: QueueItemDto[];
}
export class GpsExplanationDto extends Idem {
  @ApiProperty({ example: 'gps-flag-uuid' })
  @IsString() @IsNotEmpty() gpsFlagId!: string;
  @ApiProperty({ example: 'Clocked in from the yard gate, job pin is on the pad.' })
  @IsString() @IsNotEmpty() @MaxLength(500) text!: string;
  @ApiPropertyOptional({ type: () => FileInput, description: 'Send the file inline instead of a URL.' })
  @IsOptional() @ValidateNested() @Type(() => FileInput) attachment?: FileInput;
}

export class JobsQuery extends PageQuery {
  @ApiPropertyOptional({ enum: ['ASSIGNED', 'ACCEPTED', 'RECENT', 'COMPLETED'], example: 'ASSIGNED' })
  @IsOptional() @IsIn(['ASSIGNED', 'ACCEPTED', 'RECENT', 'COMPLETED']) tab?: string;
  @ApiPropertyOptional({ example: 'wolfcamp', description: 'Matches the work order code, title, customer and location.' })
  @IsOptional() @IsString() @MaxLength(100) q?: string;
}
export class JobPhotoDto extends Idem {
  @ApiProperty({ type: () => FileInput, description: 'JPEG, PNG, WebP, HEIC or GIF, sent inline.' })
  @IsNotEmpty() @ValidateNested() @Type(() => FileInput) photo!: FileInput;
  @ApiPropertyOptional({ example: 'Job Safety Analysis' })
  @IsOptional() @IsString() @MaxLength(200) formName?: string;
  @ApiPropertyOptional({ example: 'Site photos' })
  @IsOptional() @IsString() @MaxLength(200) columnName?: string;
  @ApiPropertyOptional({ example: 32.78 })
  @IsOptional() @IsNumber() @Min(-90) @Max(90) lat?: number;
  @ApiPropertyOptional({ example: -96.8 })
  @IsOptional() @IsNumber() @Min(-180) @Max(180) lng?: number;
  @ApiPropertyOptional({ example: '2026-11-07T18:00:00.000Z' })
  @IsOptional() @IsDateString() capturedAt?: string;
}
export class DeclineDto extends Idem {
  @ApiProperty({
    enum: ['NOT_AVAILABLE', 'WRONG_ASSIGNMENT', 'CERTIFICATION_ISSUE', 'EQUIPMENT_ISSUE', 'SCHEDULE_CONFLICT', 'OTHER'],
    example: 'SCHEDULE_CONFLICT',
  })
  @IsIn(['NOT_AVAILABLE', 'WRONG_ASSIGNMENT', 'CERTIFICATION_ISSUE', 'EQUIPMENT_ISSUE', 'SCHEDULE_CONFLICT', 'OTHER'])
  reason!: string;
  @ApiPropertyOptional({ example: 'Already on another pad', description: 'Required when reason is OTHER.' })
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}
export class CloseoutDto extends Idem {
  @ApiPropertyOptional({ example: 'Job complete, customer signed.' })
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @ApiPropertyOptional({ type: () => FileInput, description: 'Send the signature inline.' })
  @IsOptional() @ValidateNested() @Type(() => FileInput) signature?: FileInput;
}
export class ExtraCostDto {
  @ApiProperty({ example: 'Parking' })
  @IsString() @Matches(/\S/, { message: 'item should not be empty' }) @MaxLength(150) item!: string;
  @ApiProperty({ example: 25.5, minimum: 0 })
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1_000_000) amount!: number;
}
export class JobTravelDto extends Idem {
  @ApiPropertyOptional({ example: 42.5, minimum: 0, nullable: true, description: 'Miles driven for this job. null clears it; left out, it stays.' })
  @IsOptional() @IsNumber({ maxDecimalPlaces: 1 }) @Min(0) @Max(10_000) mileage?: number | null;
  @ApiPropertyOptional({ type: [ExtraCostDto], description: 'The whole list. [] says there were none; left out, it stays.' })
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => ExtraCostDto) extraCosts?: ExtraCostDto[];
}
export class SalesLineDto {
  @ApiProperty({ example: 'Technician labor' })
  @IsString() @IsNotEmpty() item!: string;
  @ApiProperty({ example: 8, minimum: 0 })
  @IsNumber() @Min(0) hours!: number;
  @ApiProperty({ example: 95, minimum: 0 })
  @IsNumber() @Min(0) rate!: number;
  @ApiPropertyOptional({ enum: ['HOUR', 'DAY', 'MILE', 'EACH'], example: 'HOUR', description: 'What `hours` counts. EACH is a part or an item: it is never counted as hours worked. Left out, it is read from the name of the item.' })
  @IsOptional() @IsIn(['HOUR', 'DAY', 'MILE', 'EACH']) unit?: 'HOUR' | 'DAY' | 'MILE' | 'EACH';
}
export class SalesTicketDetailsDto {
  @ApiPropertyOptional({ example: 'SALES PERSON' })
  @IsOptional() @IsString() @MaxLength(100) employeeType?: string;
  @ApiPropertyOptional({ example: 'RESALE' })
  @IsOptional() @IsString() @MaxLength(100) purchaseType?: string;
  @ApiPropertyOptional({ enum: ['IN-PERSON PICK UP', 'REGULAR SHIPPING'], example: 'IN-PERSON PICK UP' })
  @IsOptional() @IsIn(['IN-PERSON PICK UP', 'REGULAR SHIPPING']) shippingMethod?: string;
  @ApiPropertyOptional({ example: 'PO-4410', description: 'The purchase order, AFE or cost code of the customer.' })
  @IsOptional() @IsString() @MaxLength(100) purchaseOrder?: string;
  @ApiPropertyOptional({ example: 'OILFIELD SERVICES' })
  @IsOptional() @IsString() @MaxLength(100) serviceType?: string;
  @ApiPropertyOptional({ example: '2026-12-30' })
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'serviceStart must be a date (YYYY-MM-DD)' }) @IsDateString() serviceStart?: string;
  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'serviceEnd must be a date (YYYY-MM-DD)' }) @IsDateString() serviceEnd?: string;
  @ApiPropertyOptional({ example: 'Gate code from the site contact' })
  @IsOptional() @IsString() @MaxLength(1000) customerComments?: string;
}
export class SalesTicketDto extends Idem {
  @ApiProperty({ type: [SalesLineDto] })
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => SalesLineDto) lineItems!: SalesLineDto[];
  @ApiPropertyOptional({ example: 'Standby included' })
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @ApiPropertyOptional({ type: () => SalesTicketDetailsDto, description: 'What else the ticket form asks. Left out in a correction, what was sent before stays.' })
  @IsOptional() @ValidateNested() @Type(() => SalesTicketDetailsDto) details?: SalesTicketDetailsDto;
  @ApiPropertyOptional({ type: () => FileInput, description: 'Picture of the location sign. Left out in a correction, the earlier one stays.' })
  @IsOptional() @ValidateNested() @Type(() => FileInput) locationSign?: FileInput;
  @ApiPropertyOptional({ type: () => FileInput, description: 'Signature under the ticket. Left out in a correction, the earlier one stays.' })
  @IsOptional() @ValidateNested() @Type(() => FileInput) signature?: FileInput;
}

export class FormsQuery {
  @ApiPropertyOptional({ enum: ['REQUIRED', 'DRAFT', 'OPTIONAL', 'SUBMITTED'], example: 'REQUIRED' })
  @IsOptional() @IsIn(['REQUIRED', 'DRAFT', 'OPTIONAL', 'SUBMITTED']) tab?: string;
  @ApiPropertyOptional({ example: 'jsa', description: 'Matches the form title and code.' })
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional({ example: 'work-order-uuid' })
  @IsOptional() @IsString() workOrderId?: string;
}
export class FormSubmitDto extends Idem {
  @ApiPropertyOptional({ example: 'work-order-uuid' })
  @IsOptional() @IsString() workOrderId?: string;
  @ApiProperty({ example: { hazard: 'H2S', controls: 'Monitor' } })
  @IsObject() values!: Record<string, unknown>;
  @ApiPropertyOptional({ type: () => FileInput, description: 'Send the signature inline.' })
  @IsOptional() @ValidateNested() @Type(() => FileInput) signature?: FileInput;
  @ApiPropertyOptional({ example: '2026-11-07T18:00:00.000Z' })
  @IsOptional() @IsDateString() capturedAt?: string;
  @ApiPropertyOptional({ example: 32.78 })
  @IsOptional() @IsNumber() lat?: number;
  @ApiPropertyOptional({ example: -96.8 })
  @IsOptional() @IsNumber() lng?: number;
  @ApiPropertyOptional({ example: 'SM-TAB-07', description: 'The device it was filled in on. Comes back in meta.' })
  @IsOptional() @IsString() @MaxLength(100) deviceId?: string;
  @ApiPropertyOptional({ example: 'V1.0', description: 'The version of the template it was filled in on. The form is checked and kept as that version, also when the office published a newer one since. Left out: the version that is on the phones now.' })
  @IsOptional() @IsString() @MaxLength(20) formVersion?: string;
}
export class FormResubmitDto extends OmitType(FormSubmitDto, ['workOrderId', 'formVersion'] as const) {}
export class CorrectionDraftDto extends Idem {
  @ApiProperty({ example: { hazard: 'H2S' }, description: 'The answers changed so far.' })
  @IsObject() values!: Record<string, unknown>;
  @ApiPropertyOptional({ example: 'Added the missing hazard' })
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}
export class CorrectionResubmitDto extends Idem {
  @ApiProperty({ example: { hazard: 'H2S' } })
  @IsObject() values!: Record<string, unknown>;
  @ApiPropertyOptional({ example: 'Signed and resent' })
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @ApiPropertyOptional({ type: () => FileInput, description: 'A new signature. Without one the earlier signature stays.' })
  @IsOptional() @ValidateNested() @Type(() => FileInput) signature?: FileInput;
  @ApiPropertyOptional({ example: '2026-11-07T21:00:00.000Z' })
  @IsOptional() @IsDateString() capturedAt?: string;
  @ApiPropertyOptional({ example: 32.78 })
  @IsOptional() @IsNumber() lat?: number;
  @ApiPropertyOptional({ example: -96.8 })
  @IsOptional() @IsNumber() lng?: number;
  @ApiPropertyOptional({ example: 'SM-TAB-07', description: 'The device it was corrected on. Comes back in meta.' })
  @IsOptional() @IsString() @MaxLength(100) deviceId?: string;
}
export class AdditionalFormDto extends Idem {
  @ApiProperty({ example: 'work-order-uuid' })
  @IsString() @IsNotEmpty() workOrderId!: string;
  @ApiPropertyOptional({ example: 'SF-MOBILE-JSA', description: 'The form id or form code from GET /forms. Send this or formType.' })
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(100) formId?: string;
  @ApiPropertyOptional({ example: 'Confined space', description: 'Free text, for a form that is not in the list. Ignored when formId is sent.' })
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(150) formType?: string;
  @ApiProperty({ example: 'Customer added a vessel' })
  @IsString() @IsNotEmpty() @MaxLength(300) reason!: string;
  @ApiProperty({ example: 'Entry into the new vessel was not on the original scope.' })
  @IsString() @IsNotEmpty() @MaxLength(500) scopeChangeDescription!: string;
  @ApiProperty({ enum: ['LOW', 'MEDIUM', 'HIGH', 'HIGH_WORK_STOPPED'], example: 'HIGH' })
  @IsIn(['LOW', 'MEDIUM', 'HIGH', 'HIGH_WORK_STOPPED']) urgency!: string;
  @ApiPropertyOptional({ type: () => FileInput, description: 'Send the photo or document inline.' })
  @IsOptional() @ValidateNested() @Type(() => FileInput) photo?: FileInput;
}
export class AdditionalFormRespondDto extends Idem {
  @ApiProperty({ example: 'Vessel is the west separator.' })
  @IsString() @IsNotEmpty() @MaxLength(500) message!: string;
  @ApiPropertyOptional({ type: () => FileInput, description: 'Send the attachment inline.' })
  @IsOptional() @ValidateNested() @Type(() => FileInput) attachment?: FileInput;
}

export class TimesheetQuery {
  @ApiPropertyOptional({ enum: ['CURRENT_WEEK', 'PREVIOUS_DAY', 'LAST_WEEK'], example: 'CURRENT_WEEK' })
  @IsOptional() @IsIn(['CURRENT_WEEK', 'PREVIOUS_DAY', 'LAST_WEEK']) range?: string;
  @ApiPropertyOptional({ example: '2026-11-02' })
  @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional({ example: '2026-11-08' })
  @IsOptional() @IsDateString() to?: string;
}
export class EditPreviewDto extends Idem {
  @ApiProperty({ example: 'time-entry-uuid' })
  @IsString() @IsNotEmpty() timeEntryId!: string;
  @ApiPropertyOptional({ example: '07:00', description: 'HH:mm. At least one of clock in or clock out is required.' })
  @IsOptional() @IsString() @MaxLength(5) requestedClockIn?: string;
  @ApiPropertyOptional({ example: '17:30' })
  @IsOptional() @IsString() @MaxLength(5) requestedClockOut?: string;
}
export class EditRequestDto extends EditPreviewDto {
  @ApiProperty({ example: 'FORGOT_CLOCK_OUT' })
  @IsString() @IsNotEmpty() @MaxLength(60) reasonCode!: string;
  @ApiPropertyOptional({ example: 'Radio was dead' })
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}
export class EditRespondDto extends Idem {
  @ApiProperty({ example: 'Arrived at 07:00, radio was dead.' })
  @IsString() @IsNotEmpty() @MaxLength(500) message!: string;
  @ApiPropertyOptional({ type: () => FileInput, description: 'Send the attachment inline.' })
  @IsOptional() @ValidateNested() @Type(() => FileInput) attachment?: FileInput;
}
export class EntryNotesDto {
  @ApiProperty({ example: 'Waited on crane', description: 'Send an empty string to clear the note.' })
  @IsString() @MaxLength(500) notes!: string;
}

export class EntryNoteDto extends Idem {
  @ApiProperty({ example: 'Waited on crane' })
  @IsString() @Matches(/\S/, { message: 'text should not be empty' }) @MaxLength(500) text!: string;
}

export class TimeOffPreviewDto {
  @ApiProperty({ enum: ['PTO', 'SICK', 'HOLIDAY', 'UNPAID'], example: 'PTO' })
  @IsIn(['PTO', 'SICK', 'HOLIDAY', 'UNPAID']) type!: string;
  @ApiProperty({ example: '2026-11-20' })
  @IsDateString() startAt!: string;
  @ApiProperty({ example: '2026-11-21' })
  @IsDateString() endAt!: string;
  @ApiPropertyOptional({ example: false })
  @IsOptional() @IsBoolean() partialDay?: boolean;
  @ApiPropertyOptional({ example: 4, minimum: 0.5, maximum: 24 })
  @IsOptional() @IsNumber() @Min(0.5) @Max(24) partialHours?: number;
  @ApiPropertyOptional({ example: '07:00', description: 'HH:mm, for a part day. With endTime it gives the hours.' })
  @IsOptional() @IsString() @MaxLength(5) startTime?: string;
  @ApiPropertyOptional({ example: '11:00' })
  @IsOptional() @IsString() @MaxLength(5) endTime?: string;
}
export class TimeOffCreateDto extends TimeOffPreviewDto {
  @ApiPropertyOptional({ example: '3f1c2a40-7b1e-4d2a-9c11-0a1b2c3d4e5f' })
  @IsOptional() @IsString() clientRequestId?: string;
  @ApiPropertyOptional({ example: 'Family' })
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
  @ApiPropertyOptional({ type: () => FileInput, description: 'Send the signature inline.' })
  @IsOptional() @ValidateNested() @Type(() => FileInput) signature?: FileInput;
}

export class MobileChecklistItemDto {
  @ApiProperty({ example: 'HOUSING INTACT' })
  @IsString() @MaxLength(160) label!: string;
  @ApiProperty({ enum: ['PASS', 'FAIL', 'N/A'], example: 'PASS' })
  @IsIn(['PASS', 'FAIL', 'N/A', 'NA']) result!: string;
  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(40) tag?: string;
}

/** Writes a fleet inspection through the same record the admin inspections page lists. */
export class MobileInspectionDto {
  @ApiPropertyOptional({ example: '3f1c2a40-7b1e-4d2a-9c11-0a1b2c3d4e5f' })
  @IsOptional() @IsString() clientRequestId?: string;
  @ApiProperty({ example: 'GAS-001' })
  @IsString() @MaxLength(40) assetCode!: string;
  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(160) assetLabel?: string;
  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(80) serial?: string;
  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(80) parentTruck?: string;
  @ApiProperty({ example: '2026-11-08T14:00:00.000Z' })
  @IsString() inspectedAt!: string;
  @ApiProperty({ enum: ['MONTHLY', 'PRE-JOB', 'ANNUAL', 'POST-INCIDENT', 'RE-INSPECTION'] })
  @IsIn(['MONTHLY', 'PRE-JOB', 'ANNUAL', 'POST-INCIDENT', 'RE-INSPECTION']) type!: string;
  @ApiProperty({ type: [MobileChecklistItemDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => MobileChecklistItemDto) checklistItems!: MobileChecklistItemDto[];
  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(4000) findingsSummary?: string;
  @ApiPropertyOptional({ type: [String], description: 'Already-stored photo paths. Prefer photos for new uploads.' })
  @IsOptional() @IsArray() @IsString({ each: true }) photoUrls?: string[];
  @ApiPropertyOptional({ type: () => [FileInput], description: 'Send inspection photos inline.' })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => FileInput) photos?: FileInput[];
  @ApiPropertyOptional()
  @IsOptional() @IsBoolean() createRepair?: boolean;
  @ApiPropertyOptional()
  @IsOptional() @IsBoolean() markOutOfService?: boolean;
  @ApiPropertyOptional()
  @IsOptional() @IsBoolean() reinspectionRequired?: boolean;
  @ApiPropertyOptional()
  @IsOptional() @IsString() reinspectionDueAt?: string;
  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(80) parentInspectionId?: string;
  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(80) incidentReference?: string;
}

export class MobileCalibrationDto {
  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(100) clientRequestId?: string;
  @ApiProperty({ example: 'GAS-001' })
  @IsString() @MaxLength(40) assetCode!: string;
  @ApiPropertyOptional({ enum: ['PASS', 'PASS_WITH_ADJUSTMENT', 'FAILED', 'NOT_DONE'] })
  @IsOptional() @IsIn(['PASS', 'PASS_WITH_ADJUSTMENT', 'FAILED', 'NOT_DONE']) result?: 'PASS' | 'PASS_WITH_ADJUSTMENT' | 'FAILED' | 'NOT_DONE';
  @ApiPropertyOptional()
  @IsOptional() @IsString() lastCalAt?: string;
  @ApiPropertyOptional()
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) frequencyDays?: number;
  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(80) calType?: string;
  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(80) lot?: string;
  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

export class MobileRepairDto {
  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(100) clientRequestId?: string;
  @ApiProperty({ example: 'GAS-001' })
  @IsString() @MaxLength(40) assetCode!: string;
  @ApiProperty({ example: 'Sensor did not respond' })
  @IsString() @MaxLength(4000) issue!: string;
  @ApiPropertyOptional({ enum: ['URGENT', 'HIGH', 'MEDIUM', 'LOW'] })
  @IsOptional() @IsIn(['URGENT', 'HIGH', 'MEDIUM', 'LOW']) priority?: 'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW';
  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

export class MobileMoveDto {
  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(100) clientRequestId?: string;
  @ApiProperty({ example: 'TRK-05' })
  @IsString() @MaxLength(80) to!: string;
  @ApiProperty({ example: 'Returned after the job' })
  @IsString() @MaxLength(200) reason!: string;
}

export class MobileAssetNoteDto {
  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(100) clientRequestId?: string;
  @ApiProperty()
  @IsString() @MaxLength(2000) text!: string;
}

export class NotificationsQuery extends PageQuery {
  @ApiPropertyOptional({ enum: ['ALL', 'UNREAD', 'ACTION_REQUIRED', 'RESOLVED'], example: 'ALL' })
  @IsOptional() @IsIn(['ALL', 'UNREAD', 'ACTION_REQUIRED', 'RESOLVED']) tab?: string;
}
