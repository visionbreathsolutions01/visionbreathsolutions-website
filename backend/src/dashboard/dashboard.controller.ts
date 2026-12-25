import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { DatePreset } from '../common/utils/date.util';
import { DashboardService } from './dashboard.service';

@ApiTags('Dashboard')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get()
  @RequirePermissions('dashboard.view')
  getOverview(
    @CurrentUser() user: AuthUser,
    @Query('preset') preset?: DatePreset,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('refresh') refresh?: string,
  ) {
    return this.dashboardService.getOverview(user, preset || 'this_fy', from, to, refresh === 'true');
  }
}
