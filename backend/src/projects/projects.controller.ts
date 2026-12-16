import {
  Body,
  Controller,
  Get,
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
import { CreateProjectDto, UpdateProjectDto, UpsertMilestoneDto } from './dto/project.dto';
import { ProjectsService } from './projects.service';

@ApiTags('Projects')
@Controller('projects')
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @Get()
  @RequirePermissions('projects.read')
  findAll(
    @CurrentUser() user: AuthUser,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('serviceId') serviceId?: string,
    @Query('clientId') clientId?: string,
    @Query('partnerId') partnerId?: string,
  ) {
    return this.projectsService.findAll(user, {
      search,
      status,
      serviceId: serviceId ? Number(serviceId) : undefined,
      clientId: clientId ? Number(clientId) : undefined,
      partnerId: partnerId ? Number(partnerId) : undefined,
    });
  }

  @Get(':id')
  @RequirePermissions('projects.read')
  findOne(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser) {
    return this.projectsService.findOne(id, user);
  }

  @Post()
  @RequirePermissions('projects.write')
  create(@Body() dto: CreateProjectDto, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.projectsService.create(dto, user, req.ip);
  }

  @Patch(':id')
  @RequirePermissions('projects.write')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateProjectDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.projectsService.update(id, dto, user, req.ip);
  }

  @Post(':id/milestones')
  @RequirePermissions('projects.write')
  addMilestone(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpsertMilestoneDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.projectsService.addMilestone(id, dto, user, req.ip);
  }

  @Patch(':id/milestones/:milestoneId')
  @RequirePermissions('projects.write')
  updateMilestone(
    @Param('id', ParseIntPipe) id: number,
    @Param('milestoneId', ParseIntPipe) milestoneId: number,
    @Body() dto: Partial<UpsertMilestoneDto>,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.projectsService.updateMilestone(id, milestoneId, dto, user, req.ip);
  }
}
