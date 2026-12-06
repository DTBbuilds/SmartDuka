import {
  Controller,
  ConflictException,
  Get,
  Post,
  Body,
  Request,
  UseGuards,
  Param,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { ExpiryTrackingService } from '../services/expiry-tracking.service';

@Controller('inventory')
@UseGuards(JwtAuthGuard)
export class ExpiryTrackingController {
  constructor(private expiryService: ExpiryTrackingService) {}

  /**
   * Get all expiring products for the current shop
   */
  @Get('expiring')
  async getExpiringProducts(@Request() req: { user: { shopId: string } }): Promise<any> {
    return this.expiryService.getExpiringProducts(req.user.shopId);
  }

  /**
   * Get only expired products
   */
  @Get('expired')
  async getExpiredProducts(@Request() req: { user: { shopId: string } }): Promise<any> {
    const products = await this.expiryService.getExpiredProducts(req.user.shopId);
    return { products };
  }

  /**
   * Get products expiring within specific days
   */
  @Get('expiring-within/:days')
  async getProductsExpiringWithinDays(
    @Request() req: { user: { shopId: string } },
    @Param('days') days: string,
  ): Promise<any> {
    const products = await this.expiryService.getProductsExpiringWithinDays(
      req.user.shopId,
      parseInt(days, 10),
    );
    return { products };
  }

  /**
   * Get FEFO (First Expired First Out) recommendations
   */
  @Get('fefo-recommendations')
  async getFEFORecommendations(
    @Request() req: { user: { shopId: string } },
    @Body() body?: { productName?: string },
  ): Promise<any> {
    const recommendations = await this.expiryService.getFEFORecommendation(
      req.user.shopId,
      body?.productName,
    );
    return { recommendations };
  }

  /**
   * Generate disposal report for expired products
   */
  @Get('disposal-report')
  async getDisposalReport(@Request() req: { user: { shopId: string } }) {
    const estimate = await this.expiryService.generateDisposalReport(req.user.shopId);
    return {...estimate, scope:'estimated-expiry-exposure', isRecordedLoss:false, valuationBasis:'current-product-cost', notice:'Current stock exposure only; no write-off or historical financial loss is confirmed.'};
  }

  /**
   * Check if business type requires expiry tracking
   */
  @Get('requires-expiry/:businessType')
  async checkRequiresExpiry(@Param('businessType') businessType: string) {
    return {
      businessType,
      requiresExpiry: this.expiryService.requiresExpiryTracking(businessType),
    };
  }

  /**
   * Dispose an expired product (write-off)
   */
  @Post(':id/dispose')
  async disposeProduct(
    @Request() req: { user: { shopId: string; userId: string } },
    @Param('id') productId: string,
    @Body() body: { reason?: string; method?: string },
  ) {
    // No durable write-off has been performed. Never acknowledge disposal
    // until the canonical inventory mutation and audit are established.
    throw new ConflictException('Disposal is not implemented; review the inventory record and use the authorized stock adjustment workflow');
  }
}
