import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { Request } from 'express';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { ServicesService } from './services.service';

class CreateServiceDto {
  @IsString() @IsNotEmpty() code!: string;
  @IsString() @IsNotEmpty() name!: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsInt() sortOrder?: number;
}

class UpdateServiceDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsInt() sortOrder?: number;
}

@ApiTags('Services')
@Controller()
export class ServicesController {
  constructor(private readonly servicesService: ServicesService) {}

  @Public()
  @Get('public/services')
  async findPublic() {
    const all = await this.servicesService.findAll();
    return all.filter((s) => s.isActive !== false);
  }

  @Get('services')
  @RequirePermissions('services.read')
  findAll() {
    return this.servicesService.findAll();
  }

  @Post('services')
  @RequirePermissions('services.write')
  create(@Body() dto: CreateServiceDto, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.servicesService.create(dto, user, req.ip);
  }

  @Patch('services/:id')
  @RequirePermissions('services.write')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateServiceDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.servicesService.update(id, dto, user, req.ip);
  }
}
