import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ExpenseCategory, PaymentMethod } from '../common/types/domain.enums';
import { IsDateString, IsEnum, IsInt, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString } from 'class-validator';
import { Request } from 'express';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { DatePreset } from '../common/utils/date.util';
import { ExpensesService } from './expenses.service';

class CreateExpenseDto {
  @IsEnum(ExpenseCategory) category!: ExpenseCategory;
  @IsString() @IsNotEmpty() description!: string;
  @IsNumber() @IsPositive() amount!: number;
  @IsDateString() expenseDate!: string;
  @IsEnum(PaymentMethod) paymentMethod!: PaymentMethod;
  @IsOptional() @IsString() vendor?: string;
  @IsOptional() @IsInt() receiptDocumentId?: number;
  @IsOptional() @IsString() notes?: string;
}

class UpdateExpenseDto {
  @IsOptional() @IsEnum(ExpenseCategory) category?: ExpenseCategory;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsNumber() @IsPositive() amount?: number;
  @IsOptional() @IsDateString() expenseDate?: string;
  @IsOptional() @IsEnum(PaymentMethod) paymentMethod?: PaymentMethod;
  @IsOptional() @IsString() vendor?: string;
  @IsOptional() @IsInt() receiptDocumentId?: number | null;
  @IsOptional() @IsString() notes?: string;
}

@ApiTags('Expenses')
@Controller('expenses')
export class ExpensesController {
  constructor(private readonly expensesService: ExpensesService) {}

  @Get()
  @RequirePermissions('expenses.read')
  findAll(
    @Query('category') category?: string,
    @Query('search') search?: string,
    @Query('preset') preset?: DatePreset,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.expensesService.findAll({ category, search, preset, from, to });
  }

  @Post()
  @RequirePermissions('expenses.write')
  create(@Body() dto: CreateExpenseDto, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.expensesService.create(dto, user, req.ip);
  }

  @Patch(':id')
  @RequirePermissions('expenses.write')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateExpenseDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.expensesService.update(id, dto, user, req.ip);
  }
}
