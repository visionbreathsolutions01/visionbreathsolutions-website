import { AmcFrequency, AmcStatus, PaymentMethod } from '../../common/types/domain.enums';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
} from 'class-validator';

export class CreateAmcDto {
  @IsInt()
  clientId!: number;

  @IsOptional()
  @IsInt()
  projectId?: number;

  @IsString()
  @IsNotEmpty()
  serviceDescription!: string;

  @IsDateString()
  startDate!: string;

  @IsDateString()
  endDate!: string;

  @IsNumber()
  @IsPositive()
  amount!: number;

  @IsEnum(AmcFrequency)
  billingFrequency!: AmcFrequency;

  @IsOptional()
  @IsString()
  paymentTerms?: string;

  @IsOptional()
  @IsDateString()
  nextDueDate?: string;

  @IsOptional()
  @IsEnum(AmcStatus)
  status?: AmcStatus;

  @IsOptional()
  @IsInt()
  contractDocumentId?: number;

  @IsOptional()
  @IsString()
  maintenanceHistory?: string;
}

export class UpdateAmcDto {
  @IsOptional()
  @IsString()
  serviceDescription?: string;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;

  @IsOptional()
  @IsNumber()
  @IsPositive()
  amount?: number;

  @IsOptional()
  @IsEnum(AmcFrequency)
  billingFrequency?: AmcFrequency;

  @IsOptional()
  @IsString()
  paymentTerms?: string;

  @IsOptional()
  @IsDateString()
  nextDueDate?: string;

  @IsOptional()
  @IsEnum(AmcStatus)
  status?: AmcStatus;

  @IsOptional()
  @IsInt()
  contractDocumentId?: number | null;

  @IsOptional()
  @IsString()
  maintenanceHistory?: string;
}

export class RecordAmcPaymentDto {
  @IsNumber()
  @IsPositive()
  amount!: number;

  @IsDateString()
  paymentDate!: string;

  @IsEnum(PaymentMethod)
  paymentMethod!: PaymentMethod;

  @IsOptional()
  @IsString()
  transactionRef?: string;

  @IsOptional()
  @IsDateString()
  periodStart?: string;

  @IsOptional()
  @IsDateString()
  periodEnd?: string;

  @IsOptional()
  @IsDateString()
  nextDueDate?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}
