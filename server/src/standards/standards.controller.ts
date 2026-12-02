import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common'
import { Public } from '../auth/public.decorator'
import { StandardsService } from './standards.service'

@Controller('standards')
export class StandardsController {
  constructor(private readonly standards: StandardsService) {}

  @Public()
  @Get('construction-machinery')
  machinery(@Query('q') query = '', @Query('limit') limit = '20') {
    return query.trim()
      ? this.standards.searchMachinery(query, Number(limit))
      : this.standards.listMachinery()
  }

  @Public()
  @Get('construction-machinery/:standardNo')
  machineryDetail(@Param('standardNo', ParseIntPipe) standardNo: number) {
    return this.standards.getMachinery(standardNo)
  }

  @Public()
  @Get('transport-factors')
  transport(@Query('q') query = '') {
    return this.standards.listTransportFactors(query)
  }

  @Public()
  @Get('transport-factors/:standardNo')
  transportDetail(@Param('standardNo', ParseIntPipe) standardNo: number) {
    return this.standards.getTransportFactor(standardNo)
  }

  @Public()
  @Get('transport-default-distance')
  defaultDistance(@Query('materialName') materialName = '') {
    return {
      materialName,
      transportDistanceKm: this.standards.getDefaultTransportDistance(materialName),
      source: 'GB/T 51366-2019 附录E 表E.0.1 条文说明',
    }
  }
}
