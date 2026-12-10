import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/auth.guards';
import { PrismaService } from '../prisma/prisma.service';
import { linkedRecordPhotos, linkedWorkOrderPhotos } from './r2-media';

/** R2 photo links from the GoCanvas handoff (standard tier only, never media-restricted/). */
@ApiTags('media')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('media')
export class MediaController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('record')
  @ApiOperation({
    summary:
      'Photos for a record. table: work_order | dhs_fleet_seed | dhs_safety_seed | dhs_jobsite_compliance_seed | dhs_timeoff_seed | dhs_training_seed | dhs_seed_records_without_wo',
  })
  async record(@Query('table') table = '', @Query('id') id = '') {
    const key = id.trim();
    if (!table.trim() || !key) return { data: [] };
    const photos =
      table === 'work_order'
        ? await linkedWorkOrderPhotos(this.prisma, key)
        : await linkedRecordPhotos(this.prisma, table.trim(), key);
    return { data: photos };
  }
}
