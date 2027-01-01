import { PartialType } from '@nestjs/swagger';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { ListQueryDto } from '../../../common/dto/list-query.dto';
import { toOptionalBool } from '../../../common/utils/optional-bool.util';

export class LocationListQueryDto extends ListQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  county?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) => toOptionalBool(value))
  gpsRequired?: boolean;

  @ApiPropertyOptional({ description: 'TX, NM; none: the site has no state' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  state?: string;

  @ApiPropertyOptional({ enum: ['any', 'none'], description: 'Sites with at least one work order, or without' })
  @IsOptional()
  @IsIn(['any', 'none'])
  workOrders?: string;

  @ApiPropertyOptional({ enum: ['set', 'missing'], description: 'Set: the site has coordinates' })
  @IsOptional()
  @IsIn(['set', 'missing'])
  gps?: string;

  @ApiPropertyOptional({ enum: ['yes'] })
  @IsOptional()
  @IsIn(['yes'])
  hasOpenJobs?: string;

  @ApiPropertyOptional({ description: 'ISO date YYYY-MM-DD' })
  @IsOptional()
  @IsDateString()
  lastVisitedFrom?: string;

  @ApiPropertyOptional({ description: 'ISO date YYYY-MM-DD' })
  @IsOptional()
  @IsDateString()
  lastVisitedTo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) => toOptionalBool(value))
  includeArchived?: boolean;
}

export class CreateLocationDto {
  @ApiProperty()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Enter a location name.' })
  @MaxLength(200)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  wellPadNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  apiNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  county?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  state?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsLatitude({ message: 'Latitude must be between -90 and 90.' })
  @Type(() => Number)
  latitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsLongitude({ message: 'Longitude must be between -180 and 180.' })
  @Type(() => Number)
  longitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  siteType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  accessNotes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  siteContact?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  siteContactId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  geofenceRadius?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  geofenceOverride?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  gpsRequired?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  nearestHospital?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  hospitalPhone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  hospitalAddress?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  hospitalDriveTime?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fireEmergency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fireNonEmergency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  policeEmergency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  policeNonEmergency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  ambulance?: string;

  @ApiPropertyOptional({ description: 'EMS emergency number (imported from the client site contacts)' })
  @IsOptional()
  @IsString()
  emsEmergency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  musterPoint?: string;

  @ApiPropertyOptional()
  @IsOptional()
  sitePhotos?: unknown;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  evacuationMapUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  city?: string;

  @ApiProperty()
  @IsUUID('4', { message: 'Select a customer.' })
  customerId!: string;
}

export class UpdateLocationDto extends PartialType(CreateLocationDto) {}

export class BulkLocationIdsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsUUID('4', { each: true })
  ids!: string[];
}
