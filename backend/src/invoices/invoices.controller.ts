import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { CreateInvoiceDto } from './dto/invoice.dto';
import { InvoicesService } from './invoices.service';

@ApiTags('Invoices')
@Controller('invoices')
export class InvoicesController {
  constructor(private readonly invoicesService: InvoicesService) {}

  @Get()
  @RequirePermissions('invoices.read')
  findAll(
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('clientId') clientId?: string,
  ) {
    return this.invoicesService.findAll({
      search,
      status,
      clientId: clientId ? Number(clientId) : undefined,
    });
  }

  @Get(':id')
  @RequirePermissions('invoices.read')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.invoicesService.findOne(id);
  }

  @Get(':id/pdf')
  @RequirePermissions('invoices.read')
  async downloadPdf(@Param('id', ParseIntPipe) id: number, @Res() res: Response) {
    const { filename, buffer } = await this.invoicesService.generatePdfBuffer(id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Post()
  @RequirePermissions('invoices.write')
  create(@Body() dto: CreateInvoiceDto, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.invoicesService.create(dto, user, req.ip);
  }

  @Post(':id/cancel')
  @RequirePermissions('invoices.write')
  cancel(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.invoicesService.cancel(id, user, req.ip);
  }
}
