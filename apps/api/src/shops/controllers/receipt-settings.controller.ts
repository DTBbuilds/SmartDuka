import {
  Controller,
  Get,
  Put,
  Post,
  Body,
  Param,
  UseGuards,
  Request,
  Header,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { ReceiptSettingsService } from '../services/receipt-settings.service';
import { UpdateReceiptSettingsDto } from '../dto/receipt-settings.dto';

type ReceiptActor = { shopId?: string; role?: string; sub?: string };

@Controller('receipt-settings')
@UseGuards(JwtAuthGuard)
export class ReceiptSettingsController {
  constructor(private receiptSettingsService: ReceiptSettingsService) {}

  private shopOf(actor: ReceiptActor, adminOnly = false): string {
    if (!actor.shopId || (adminOnly && actor.role !== 'admin')) {
      throw new ForbiddenException(adminOnly ? 'Shop admin required' : 'Shop access required');
    }
    return actor.shopId;
  }

  /**
   * Get receipt settings for current user's shop
   */
  @Get()
  @Header('Cache-Control', 'private, no-store')
  async getSettings(@Request() req: { user: ReceiptActor }) {
    return this.receiptSettingsService.getSettings(this.shopOf(req.user));
  }

  /**
   * Update receipt settings
   */
  @Put()
  async updateSettings(
    @Request() req: { user: ReceiptActor },
    @Body() updateDto: UpdateReceiptSettingsDto,
  ) {
    return this.receiptSettingsService.updateSettings(
      this.shopOf(req.user, true),
      updateDto,
      req.user.sub,
    );
  }

  /**
   * Apply a preset template
   */
  @Post('presets/:presetId/apply')
  async applyPreset(
    @Request() req: { user: ReceiptActor },
    @Param('presetId') presetId: string,
  ) {
    return this.receiptSettingsService.applyPreset(
      this.shopOf(req.user, true),
      presetId,
      req.user.sub,
    );
  }

  /**
   * Get available presets
   */
  @Get('presets')
  getPresets() {
    return this.receiptSettingsService.getPresets();
  }

  /**
   * Reset to defaults
   */
  @Post('reset')
  async resetToDefaults(@Request() req: { user: ReceiptActor }) {
    return this.receiptSettingsService.resetToDefaults(this.shopOf(req.user, true));
  }

  /**
   * Upload logo URL
   */
  @Post('logo')
  async uploadLogo(
    @Request() req: { user: ReceiptActor },
    @Body() body: { logoUrl: string },
  ) {
    if (!body.logoUrl) {
      throw new BadRequestException('logoUrl is required');
    }
    return this.receiptSettingsService.updateLogo(this.shopOf(req.user, true), body.logoUrl, req.user.sub);
  }

  /**
   * Remove logo
   */
  @Post('logo/remove')
  async removeLogo(@Request() req: { user: ReceiptActor }) {
    return this.receiptSettingsService.removeLogo(this.shopOf(req.user, true), req.user.sub);
  }
}
