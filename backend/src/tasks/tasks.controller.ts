import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { TaskPriority, TaskStatus } from '../common/types/domain.enums';
import { IsDateString, IsEnum, IsInt, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { Request } from 'express';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { TasksService } from './tasks.service';

class CreateTaskDto {
  @IsString() @IsNotEmpty() title!: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsInt() projectId?: number;
  @IsOptional() @IsInt() assignedToId?: number;
  @IsOptional() @IsEnum(TaskPriority) priority?: TaskPriority;
  @IsOptional() @IsDateString() startDate?: string;
  @IsOptional() @IsDateString() dueDate?: string;
  @IsOptional() @IsEnum(TaskStatus) status?: TaskStatus;
}

class UpdateTaskDto {
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsInt() projectId?: number | null;
  @IsOptional() @IsInt() assignedToId?: number | null;
  @IsOptional() @IsEnum(TaskPriority) priority?: TaskPriority;
  @IsOptional() @IsDateString() startDate?: string | null;
  @IsOptional() @IsDateString() dueDate?: string | null;
  @IsOptional() @IsEnum(TaskStatus) status?: TaskStatus;
}

@ApiTags('Tasks')
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasksService: TasksService) {}

  @Get()
  @RequirePermissions('tasks.read')
  findAll(
    @Query('status') status?: string,
    @Query('assignedToId') assignedToId?: string,
    @Query('projectId') projectId?: string,
    @Query('search') search?: string,
  ) {
    return this.tasksService.findAll({
      status,
      assignedToId: assignedToId ? Number(assignedToId) : undefined,
      projectId: projectId ? Number(projectId) : undefined,
      search,
    });
  }

  @Post()
  @RequirePermissions('tasks.write')
  create(@Body() dto: CreateTaskDto, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.tasksService.create(dto, user, req.ip);
  }

  @Patch(':id')
  @RequirePermissions('tasks.write')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateTaskDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.tasksService.update(id, dto, user, req.ip);
  }
}
