import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { Request } from 'express';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { PortfolioService } from './portfolio.service';

class CreatePortfolioDto {
  @IsString() @IsNotEmpty() slug!: string;
  @IsOptional() @IsInt() clientId?: number;
  @IsOptional() @IsInt() projectId?: number;
  @IsString() @IsNotEmpty() clientName!: string;
  @IsOptional() @IsString() clientLogoUrl?: string;
  @IsOptional() @IsString() industry?: string;
  @IsString() @IsNotEmpty() projectTitle!: string;
  @IsString() @IsNotEmpty() serviceProvided!: string;
  @IsOptional() @IsArray() @IsString({ each: true }) stack?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) scope?: string[];
  @IsString() @IsNotEmpty() description!: string;
  @IsOptional() @IsInt() completionMonth?: number;
  @IsInt() completionYear!: number;
  @IsOptional() @IsString() projectUrl?: string;
  @IsOptional() @IsString() displayImageUrl?: string;
  @IsOptional() @IsBoolean() showOnPublicWebsite?: boolean;
  @IsOptional() @IsInt() displayOrder?: number;
}

class UpdatePortfolioDto {
  @IsOptional() @IsString() clientName?: string;
  @IsOptional() @IsString() clientLogoUrl?: string;
  @IsOptional() @IsString() industry?: string;
  @IsOptional() @IsString() projectTitle?: string;
  @IsOptional() @IsString() serviceProvided?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) stack?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) scope?: string[];
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsInt() completionMonth?: number | null;
  @IsOptional() @IsInt() completionYear?: number;
  @IsOptional() @IsString() projectUrl?: string;
  @IsOptional() @IsString() displayImageUrl?: string;
  @IsOptional() @IsBoolean() showOnPublicWebsite?: boolean;
  @IsOptional() @IsInt() displayOrder?: number;
}

@ApiTags('Portfolio')
@Controller()
export class PortfolioController {
  constructor(private readonly portfolioService: PortfolioService) {}

  @Public()
  @Get('public/portfolio')
  findPublic() {
    return this.portfolioService.findPublicApproved();
  }

  @Get('portfolio')
  @RequirePermissions('portfolio.read')
  findAll() {
    return this.portfolioService.findAllAdmin();
  }

  @Post('portfolio')
  @RequirePermissions('portfolio.write')
  create(@Body() dto: CreatePortfolioDto, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.portfolioService.create(dto, user, req.ip);
  }

  @Patch('portfolio/:id')
  @RequirePermissions('portfolio.write')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdatePortfolioDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.portfolioService.update(id, dto, user, req.ip);
  }
}
