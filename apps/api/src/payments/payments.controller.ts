import {
  Body,
  Controller,
  Post,
  Get,
  Query,
  UseGuards,
  Res,
  Param,
  Inject,
} from '@nestjs/common';
import type { Response } from 'express';
import { PaymentsService } from './payments.service';
import { PaymentTransactionService } from './services/payment-transaction.service';
import { InitiateStkDto } from './dto/initiate-stk.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';
import { StripeService } from '../stripe/stripe.service';

@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly paymentsService: PaymentsService,
    private readonly paymentTransactionService: PaymentTransactionService,
    private readonly stripeService: StripeService,
  ) {}

  // M-Pesa endpoints
  @UseGuards(JwtAuthGuard)
  @Post('stk-push')
  async initiateStkPush(
    @CurrentUser() user: JwtPayload,
    @Body() dto: InitiateStkDto,
  ) {
    // P0-10C/D: tenant identity comes from the JWT — never the request body.
    return this.paymentsService.initiateStkPush(user.shopId, dto, user.sub, user.name || user.email);
  }

  @UseGuards(JwtAuthGuard)
  @Get('stk-status')
  async queryStkStatus(
    @Query('checkoutRequestId') checkoutRequestId: string,
    @Query('merchantRequestId') merchantRequestId: string,
  ) {
    return this.paymentsService.queryStkStatus(
      checkoutRequestId,
      merchantRequestId,
    );
  }

  @Post('callback')
  async handleMpesaCallback(@Body() payload: any) {
    return this.paymentsService.handleCallback(payload);
  }

  // Stripe configuration endpoint
  @UseGuards(JwtAuthGuard)
  @Get('stripe/config/status')
  async getStripeConfigStatus() {
    return {
      isConfigured: this.stripeService.isStripeConfigured(),
      publishableKey: this.stripeService.getPublishableKey(),
    };
  }

  // Payment transaction management endpoints
  @UseGuards(JwtAuthGuard)
  @Get('transactions')
  async getTransactions(
    @CurrentUser() user: JwtPayload,
    @Query('method') method?: string,
    @Query('status') status?: string,
    @Query('cashierId') cashierId?: string,
    @Query('branchId') branchId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
    @Query('skip') skip?: string,
  ) {
    return this.paymentTransactionService.getTransactions(user.shopId, {
      method,
      status,
      cashierId,
      branchId,
      from,
      to,
      limit: limit ? parseInt(limit) : 100,
      skip: skip ? parseInt(skip) : 0,
    });
  }

  @UseGuards(JwtAuthGuard)
  @Get('stats')
  async getStats(
    @CurrentUser() user: JwtPayload,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.paymentTransactionService.getStats(user.shopId, {
      from,
      to,
      branchId,
    });
  }

  @UseGuards(JwtAuthGuard)
  @Get('export')
  async exportTransactions(
    @Res() res: Response,
    @CurrentUser() user: JwtPayload,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('branchId') branchId?: string,
  ) {
    try {
      const csvContent =
        await this.paymentTransactionService.exportTransactions(user.shopId, {
          from,
          to,
          branchId,
        });

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename=payments.csv');
      res.send(csvContent);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  }

  @UseGuards(JwtAuthGuard)
  @Get('cashier/:cashierId/stats')
  async getCashierStats(
    @CurrentUser() user: JwtPayload,
    @Param('cashierId') cashierId: string,
  ) {
    return this.paymentTransactionService.getCashierStats(
      user.shopId,
      cashierId,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get('order/:orderId')
  async getOrderTransactions(@CurrentUser() user: JwtPayload, @Param('orderId') orderId: string) {
    return this.paymentTransactionService.getTransactionsByOrderId(user.shopId, orderId);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Get('analytics')
  async getPaymentsAnalytics(
    @CurrentUser() user: JwtPayload,
    @Query('branchId') branchId?: string,
  ) {
    // Support both shop-level and branch-level analytics
    return this.paymentTransactionService.getPaymentsAnalytics(
      user.shopId,
      branchId,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Get('analytics/branch/:branchId')
  async getBranchPaymentsAnalytics(
    @CurrentUser() user: JwtPayload,
    @Param('branchId') branchId: string,
  ) {
    return this.paymentTransactionService.getBranchPaymentsAnalytics(
      user.shopId,
      branchId,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Get('analytics/summary')
  async getShopPaymentsSummary(@CurrentUser() user: JwtPayload) {
    return this.paymentTransactionService.getShopPaymentsSummary(user.shopId);
  }
}
