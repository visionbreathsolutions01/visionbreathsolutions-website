import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { AmcService } from './amc.service';
import { CreateAmcDto, RecordAmcPaymentDto, UpdateAmcDto } from './dto/amc.dto';

@ApiTags('AMC')
@Controller('amc')
export class AmcController {
  constructor(private readonly amcService: AmcService) {}

  @Get()
  @RequirePermissions('amc.read')
  findAll(
    @Query('status') status?: string,
    @Query('clientId') clientId?: string,
    @Query('search') search?: string,
  ) {
    return this.amcService.findAll({
      status,
      clientId: clientId ? Number(clientId) : undefined,
      search,
    });
  }

  @Post()
  @RequirePermissions('amc.write')
  create(@Body() dto: CreateAmcDto, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.amcService.create(dto, user, req.ip);
  }

  @Patch(':id')
  @RequirePermissions('amc.write')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateAmcDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.amcService.update(id, dto, user, req.ip);
  }

  @Post(':id/payments')
  @RequirePermissions('amc.write')
  recordPayment(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RecordAmcPaymentDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.amcService.recordPayment(id, dto, user, req.ip);
  }

  @Post('check-reminders')
  @RequirePermissions('amc.write')
  runReminderCheck() {
    return this.amcService.evaluateAmcStatusesAndReminders();
  }
}
