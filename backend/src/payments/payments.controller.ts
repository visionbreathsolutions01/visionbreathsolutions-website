import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { DatePreset } from '../common/utils/date.util';
import { CreatePaymentDto, ReversePaymentDto } from './dto/payment.dto';
import { PaymentsService } from './payments.service';

@ApiTags('Payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Get()
  @RequirePermissions('payments.read')
  findAll(
    @Query('search') search?: string,
    @Query('clientId') clientId?: string,
    @Query('projectId') projectId?: string,
    @Query('method') method?: string,
    @Query('preset') preset?: DatePreset,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.paymentsService.findAll({
      search,
      clientId: clientId ? Number(clientId) : undefined,
      projectId: projectId ? Number(projectId) : undefined,
      method,
      preset,
      from,
      to,
    });
  }

  @Get('receivables')
  @RequirePermissions('payments.read')
  receivables() {
    return this.paymentsService.getReceivablesSummary();
  }

  @Get('export')
  @RequirePermissions('payments.read')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="vbs-payments.csv"')
  exportCsv(
    @Query('preset') preset?: DatePreset,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.paymentsService.exportCsv({ preset, from, to });
  }

  @Post()
  @RequirePermissions('payments.write')
  create(@Body() dto: CreatePaymentDto, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.paymentsService.create(dto, user, req.ip);
  }

  @Post(':id/reverse')
  @RequirePermissions('payments.write')
  reverse(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReversePaymentDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.paymentsService.reverse(id, dto, user, req.ip);
  }
}
