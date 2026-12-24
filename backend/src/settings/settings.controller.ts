import { Body, Controller, Get, Patch, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsNumber, IsOptional, IsString } from 'class-validator';
import { Request } from 'express';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import { bpsToPercent, percentToBps } from '../common/utils/money.util';
import { serializeDoc } from '../common/utils/firestore.util';

class UpdateCompanySettingsDto {
  @IsOptional() @IsString() companyName?: string;
  @IsOptional() @IsString() addressLine1?: string;
  @IsOptional() @IsString() addressLine2?: string;
  @IsOptional() @IsString() email?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() website?: string;
  @IsOptional() @IsBoolean() gstRegistered?: boolean;
  @IsOptional() @IsString() gstin?: string;
  @IsOptional() @IsString() pan?: string;
  @IsOptional() @IsString() cin?: string;
  @IsOptional() @IsString() defaultTaxLabel?: string;
  @IsOptional() @IsNumber() defaultTaxRate?: number;
  @IsOptional() @IsString() invoicePrefix?: string;
  @IsOptional() @IsString() defaultPayTerms?: string;
  @IsOptional() @IsString() bankDetails?: string;
}

const DEFAULT_SETTINGS = {
  id: 1,
  companyName: 'Vision Breath Solutions Pvt. Ltd.',
  addressLine1: 'Pathuru Cross Road, Kunchanapalli',
  addressLine2: 'Vijayawada, Andhra Pradesh, India',
  email: 'contact@visionbreathsolutions.com',
  phone: '+91 9963416422',
  website: 'https://visionbreathsolutions.com',
  gstRegistered: false,
  gstin: null as string | null,
  pan: null as string | null,
  cin: null as string | null,
  defaultTaxLabel: 'GST',
  defaultTaxRateBps: 1800,
  invoicePrefix: 'VBS-INV',
  defaultPayTerms: 'Payment due within 15 days from invoice date.',
  bankDetails: null as string | null,
};

@ApiTags('Settings')
@Controller('settings')
export class SettingsController {
  constructor(
    private readonly firebase: FirebaseService,
    private readonly audit: AuditLogsService,
  ) {}

  @Get()
  @RequirePermissions('settings.manage')
  async getSettings() {
    const snap = await this.firebase.db.collection('settings').doc('company').get();
    const raw = snap.exists ? serializeDoc(snap.data()!) : DEFAULT_SETTINGS;
    return {
      ...DEFAULT_SETTINGS,
      ...raw,
      defaultTaxRate: bpsToPercent(raw.defaultTaxRateBps ?? DEFAULT_SETTINGS.defaultTaxRateBps),
    };
  }

  @Patch()
  @RequirePermissions('settings.manage')
  async updateSettings(
    @Body() dto: UpdateCompanySettingsDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    const ref = this.firebase.db.collection('settings').doc('company');
    const beforeSnap = await ref.get();
    const before = beforeSnap.exists ? serializeDoc(beforeSnap.data()!) : DEFAULT_SETTINGS;

    const { defaultTaxRate, ...rest } = dto;
    const next = {
      ...DEFAULT_SETTINGS,
      ...before,
      ...rest,
      ...(defaultTaxRate !== undefined ? { defaultTaxRateBps: percentToBps(defaultTaxRate) } : {}),
      updatedAt: new Date(),
    };

    await ref.set(next, { merge: true });
    await this.audit.log({
      userId: user.id,
      userName: user.name,
      action: 'SETTINGS_UPDATED',
      entityType: 'settings',
      entityId: 'company',
      summary: 'Updated company and tax configuration',
      beforeData: before,
      afterData: next,
      ipAddress: req.ip,
    });

    return {
      ...next,
      defaultTaxRate: bpsToPercent(next.defaultTaxRateBps),
    };
  }
}
