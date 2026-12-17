import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { ClientsService } from './clients.service';
import { CreateClientDto, UpdateClientDto } from './dto/client.dto';

@ApiTags('Clients')
@Controller('clients')
export class ClientsController {
  constructor(private readonly clientsService: ClientsService) {}

  @Get()
  @RequirePermissions('clients.read')
  findAll(
    @CurrentUser() user: AuthUser,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('serviceId') serviceId?: string,
    @Query('year') year?: string,
    @Query('includeArchived') includeArchived?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortDir') sortDir?: 'asc' | 'desc',
  ) {
    return this.clientsService.findAll({
      search,
      status,
      serviceId: serviceId ? Number(serviceId) : undefined,
      year: year ? Number(year) : undefined,
      includeArchived: includeArchived === 'true',
      sortBy,
      sortDir,
    }, user);
  }

  @Get('export')
  @RequirePermissions('clients.read')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="vbs-clients.csv"')
  exportCsv(
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
    @Query('includeArchived') includeArchived?: string,
  ) {
    return this.clientsService.exportCsv({
      status,
      includeArchived: includeArchived === 'true',
    }, user);
  }

  @Get(':id')
  @RequirePermissions('clients.read')
  findOne(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser) {
    return this.clientsService.findOne(id, user);
  }

  @Post()
  @RequirePermissions('clients.write')
  create(@Body() dto: CreateClientDto, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.clientsService.create(dto, user, req.ip);
  }

  @Patch(':id')
  @RequirePermissions('clients.write')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateClientDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.clientsService.update(id, dto, user, req.ip);
  }

  @Post(':id/archive')
  @RequirePermissions('clients.archive')
  archive(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.clientsService.archive(id, user, req.ip);
  }

  @Post(':id/restore')
  @RequirePermissions('clients.archive')
  restore(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.clientsService.restore(id, user, req.ip);
  }
}
