import { Controller, Get, Header, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { DatePreset } from '../common/utils/date.util';
import { ReportsService } from './reports.service';

@ApiTags('Reports')
@Controller('reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get()
  @RequirePermissions('reports.read')
  getSummary(
    @Query('preset') preset?: DatePreset,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.reportsService.generateSummary(preset || 'this_fy', from, to);
  }

  @Get('export')
  @RequirePermissions('reports.read')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="vbs-business-report.csv"')
  exportCsv(
    @Query('preset') preset?: DatePreset,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.reportsService.exportSummaryCsv(preset || 'this_fy', from, to);
  }
}
