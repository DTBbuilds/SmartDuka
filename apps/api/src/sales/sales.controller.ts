import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
  BadRequestException,
  ForbiddenException,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { Model, Types } from 'mongoose';
import { InjectModel } from '@nestjs/mongoose';
import { SalesService } from './sales.service';
import { ReceiptService } from './services/receipt.service';
import { InvoiceService } from './services/invoice.service';
import { CheckoutDto } from './dto/checkout.dto';
import { OrdersQueryDto } from './dto/orders-query.dto';
import { CreateReceiptDto } from './dto/receipt.dto';
import { CreateInvoiceDto, RecordPaymentDto } from './dto/invoice.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Branch } from '../branches/branch.schema';

@Controller('sales')
export class SalesController {
  constructor(
    private readonly salesService: SalesService,
    private readonly receiptService: ReceiptService,
    private readonly invoiceService: InvoiceService,
    @InjectModel(Branch.name) private readonly branchModel: Model<any>,
  ) {}

  /**
   * CASHIER-P0 F-16: branch-level authorization, enforced server-side.
   *
   * The BranchValidationMiddleware written for this purpose was never
   * registered (and could never work as middleware — it reads req.user,
   * which guards populate after middleware runs). Access is therefore
   * asserted here, per endpoint:
   *   - the branch must exist inside the caller's shop (cross-tenant → 403);
   *   - admin: any branch in their shop;
   *   - branch_admin: branches assigned via user.branches;
   *   - branch_manager / supervisor / cashier: their own branch only.
   */
  private async assertBranchAccess(user: any, branchId: string): Promise<void> {
    if (!branchId) {
      throw new BadRequestException('Branch id is required');
    }

    let branchObjectId: Types.ObjectId;
    try {
      branchObjectId = new Types.ObjectId(branchId);
    } catch {
      // Malformed ids (e.g. a user id passed as a branch id) are a clean 403,
      // never a 500 from the BSON parser.
      throw new ForbiddenException('Invalid branch id');
    }

    const branch = await this.branchModel
      .findOne({
        _id: branchObjectId,
        shopId: new Types.ObjectId(user.shopId),
      })
      .lean()
      .exec();

    if (!branch) {
      throw new ForbiddenException('Branch not found in your shop');
    }

    if (user.role === 'admin') return;

    const assignedBranches: string[] = (user.branches ?? []).map((b: any) =>
      b?.toString(),
    );
    if (user.role === 'branch_admin') {
      if (!assignedBranches.includes(branchId)) {
        throw new ForbiddenException('You are not assigned to this branch');
      }
      return;
    }

    if (user.branchId?.toString() !== branchId) {
      throw new ForbiddenException('You can only access your own branch');
    }
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Get('owner-daily-summary')
  async getOwnerDailySummary(@CurrentUser() user: any, @Query('branchId') branchId?: string) {
    if (user.role !== 'admin' || !user.shopId) throw new ForbiddenException('Shop admin required');
    if (branchId !== undefined) await this.assertBranchAccess(user, branchId);
    return this.salesService.getOwnerDailySummary(user.shopId, branchId);
  }

  // CASHIER-P0 F-16: shop-wide revenue is business-sensitive — staff roles
  // only. Cashiers read their own numbers via GET /sales/cashier-stats.
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'branch_admin', 'branch_manager')
  @Get('stats')
  async getStats(
    @CurrentUser() user: any,
    @Query('branchId') branchId?: string,
  ) {
    return this.salesService.getShopStats(user.shopId, branchId);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'branch_admin', 'branch_manager')
  @Get('today')
  async getTodaySales(@CurrentUser() user: any) {
    return this.salesService.getDailySales(user.shopId, new Date());
  }

  @UseGuards(JwtAuthGuard)
  @Get('cashier-stats')
  async getCashierStats(@CurrentUser() user: any) {
    return this.salesService.getCashierStats(user.shopId, user.sub);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Get('cashier-stats/:cashierId')
  async getCashierStatsById(
    @Param('cashierId') cashierId: string,
    @CurrentUser() user: any,
  ) {
    return this.salesService.getCashierStats(user.shopId, cashierId);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Get('all-cashier-stats')
  async getAllCashierStats(@CurrentUser() user: any) {
    return this.salesService.getAllCashierStats(user.shopId);
  }

  @UseGuards(JwtAuthGuard)
  @Post('checkout')
  checkout(@Body() dto: CheckoutDto, @CurrentUser() user: any) {
    // PHASE 3: Pass branchId from user context
    // P0-3A: actor identity comes from the JWT, never from the body
    return this.salesService.checkout(
      user.shopId,
      user.sub,
      user.branchId,
      dto,
      user.name,
    );
  }

  /**
   * POS-CURRENCY-CHECKOUT-DEPLOY1 — CHECKOUT CAPABILITY PROBE.
   *
   * Exists ONLY in releases that accept the `expectedTotal` quote-integrity
   * field. The POS probes this endpoint to decide whether to send the
   * confirmed quote: 200 → capable; 404 → legacy API (field must NOT be
   * sent — the old forbidNonWhitelisted pipe would reject it). Deliberately
   * NOT reusing an endpoint that predates this release (e.g.
   * /shops/currency-policy) — that false-positives against the previous
   * deployment and would break checkout in a web-first deploy order.
   */
  @UseGuards(JwtAuthGuard)
  @Get('manual-pochi-availability')
  async manualPochiAvailability(@CurrentUser() user:any){
    return {available:await this.salesService.manualPochiAvailable(user?.shopId)};
  }

  @UseGuards(JwtAuthGuard)
  @Get('manual-airtel-availability')
  async manualAirtelAvailability() {
    return { available: await this.salesService.manualAirtelAvailable() };
  }

  @UseGuards(JwtAuthGuard)
  @Get('cash-outbox-availability')
  async cashOutboxAvailability(@CurrentUser() user:any){
    return {available:await this.salesService.cashOutboxAvailable(user.shopId)};
  }

  @UseGuards(JwtAuthGuard)
  @Get('checkout-capabilities')
  @HttpCode(HttpStatus.OK)
  checkoutCapabilities() {
    return { quoteIntegrity: true, expectedTotal: true };
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Get('orders')
  listOrders(@Query() query: OrdersQueryDto, @CurrentUser() user: any) {
    // Use paginated method for better performance
    return this.salesService.listOrdersPaginated(user.shopId, {
      page: query.page || 1,
      limit: query.limit || 20,
      status: query.status,
      paymentStatus: query.paymentStatus,
      dateFrom: query.from ? new Date(query.from) : undefined,
      dateTo: query.to ? new Date(query.to) : undefined,
      branchId: query.branchId,
      search: query.search || query.q,
    });
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Get('orders/analytics')
  async getOrdersAnalytics(
    @Query('branchId') branchId: string,
    @CurrentUser() user: any,
  ) {
    if (!user?.shopId) {
      console.error('[OrdersAnalytics] No shopId in user token:', user);
      throw new BadRequestException(
        'Shop ID not found in authentication token. Please log in again.',
      );
    }
    return this.salesService.getOrdersAnalytics(user.shopId, branchId);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Get('profit/analytics')
  async getProfitAnalytics(
    @Query('range') range: string = 'month',
    @Query('branchId') branchId: string,
    @CurrentUser() user: any,
  ) {
    if (!user?.shopId) {
      throw new BadRequestException(
        'Shop ID not found in authentication token.',
      );
    }
    return this.salesService.getProfitAnalytics(user.shopId, range, branchId);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Get('orders/:id')
  findOrder(@Param('id') id: string, @CurrentUser() user: any) {
    return this.salesService.findOrderById(user.shopId, id);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Get('daily-sales/:date')
  dailySales(@Param('date') dateStr: string, @CurrentUser() user: any) {
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) {
      throw new BadRequestException(
        'Invalid date format. Please use YYYY-MM-DD format',
      );
    }
    return this.salesService.getDailySales(user.shopId, date);
  }

  // PHASE 3: Branch-specific endpoints
  @UseGuards(JwtAuthGuard)
  @Get('branch/:branchId/orders')
  async listOrdersByBranch(
    @Param('branchId') branchId: string,
    @Query() query: OrdersQueryDto,
    @CurrentUser() user: any,
  ) {
    // CASHIER-P0 F-16: branch access enforced server-side.
    await this.assertBranchAccess(user, branchId);
    return this.salesService.listOrdersByBranch(
      user.shopId,
      branchId,
      query.limit,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get('branch/:branchId/daily-sales/:date')
  async dailySalesByBranch(
    @Param('branchId') branchId: string,
    @Param('date') dateStr: string,
    @CurrentUser() user: any,
  ) {
    // CASHIER-P0 F-16: branch access enforced server-side.
    await this.assertBranchAccess(user, branchId);
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) {
      throw new BadRequestException(
        'Invalid date format. Please use YYYY-MM-DD format',
      );
    }
    return this.salesService.getDailySalesByBranch(user.shopId, branchId, date);
  }

  // Analytics endpoints
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Get('analytics')
  async getSalesAnalytics(
    @Query('range') range: string = 'month',
    @Query('branchId') branchId: string,
    @CurrentUser() user: any,
  ) {
    return this.salesService.getSalesAnalytics(user.shopId, range, branchId);
  }

  // ==================== RECEIPT ENDPOINTS ====================

  @UseGuards(JwtAuthGuard)
  @Post('receipts')
  async createReceipt(@Body() dto: CreateReceiptDto, @CurrentUser() user: any) {
    return this.receiptService.createFromOrder(user.shopId, user.branchId, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Get('receipts')
  async getReceipts(
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('paymentMethod') paymentMethod: string,
    @Query('status') status: string,
    @Query('limit') limit: string,
    @Query('skip') skip: string,
    @CurrentUser() user: any,
  ) {
    return this.receiptService.getReceipts(user.shopId, {
      from,
      to,
      paymentMethod,
      status,
      limit: limit ? parseInt(limit) : undefined,
      skip: skip ? parseInt(skip) : undefined,
    });
  }

  @UseGuards(JwtAuthGuard)
  @Get('receipts/stats')
  async getReceiptStats(
    @Query('from') from: string,
    @Query('to') to: string,
    @CurrentUser() user: any,
  ) {
    return this.receiptService.getStats(user.shopId, from, to);
  }

  @UseGuards(JwtAuthGuard)
  @Get('receipts/:id')
  async getReceipt(@Param('id') id: string, @CurrentUser() user: any) {
    return this.receiptService.getById(user.shopId, id);
  }

  @UseGuards(JwtAuthGuard)
  @Get('receipts/order/:orderId')
  async getReceiptByOrder(
    @Param('orderId') orderId: string,
    @CurrentUser() user: any,
  ) {
    return this.receiptService.getByOrderId(user.shopId, orderId);
  }

  @UseGuards(JwtAuthGuard)
  @Get('receipts/:id/text')
  async getReceiptText(
    @Param('id') id: string,
    @Query('width') width: string,
    @CurrentUser() user: any,
  ) {
    const receipt = await this.receiptService.getById(user.shopId, id);
    const w = width === '42' ? 42 : 32;
    return { text: this.receiptService.generateReceiptText(receipt, w) };
  }

  @UseGuards(JwtAuthGuard)
  @Post('receipts/:id/reprint')
  async trackReprint(@Param('id') id: string, @CurrentUser() user: any) {
    return this.receiptService.trackReprint(user.shopId, id);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Post('receipts/:id/void')
  async voidReceipt(
    @Param('id') id: string,
    @Body('reason') reason: string,
    @CurrentUser() user: any,
  ) {
    return this.receiptService.voidReceipt(user.shopId, id, user.sub, reason);
  }

  // ==================== INVOICE ENDPOINTS ====================

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Post('invoices')
  async createInvoice(@Body() dto: CreateInvoiceDto, @CurrentUser() user: any) {
    if (dto.orderId) {
      return this.invoiceService.createFromOrder(
        user.shopId,
        user.branchId,
        dto,
      );
    }
    return this.invoiceService.create(
      user.shopId,
      user.branchId,
      user.sub,
      dto,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get('invoices')
  async getInvoices(
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('status') status: string,
    @Query('paymentStatus') paymentStatus: string,
    @Query('type') type: string,
    @Query('limit') limit: string,
    @Query('skip') skip: string,
    @CurrentUser() user: any,
  ) {
    return this.invoiceService.getInvoices(user.shopId, {
      from,
      to,
      status,
      paymentStatus,
      type,
      limit: limit ? parseInt(limit) : undefined,
      skip: skip ? parseInt(skip) : undefined,
    });
  }

  @UseGuards(JwtAuthGuard)
  @Get('invoices/stats')
  async getInvoiceStats(
    @Query('from') from: string,
    @Query('to') to: string,
    @CurrentUser() user: any,
  ) {
    return this.invoiceService.getStats(user.shopId, from, to);
  }

  @UseGuards(JwtAuthGuard)
  @Get('invoices/overdue')
  async getOverdueInvoices(@CurrentUser() user: any) {
    return this.invoiceService.getOverdueInvoices(user.shopId);
  }

  @UseGuards(JwtAuthGuard)
  @Get('invoices/:id')
  async getInvoice(@Param('id') id: string, @CurrentUser() user: any) {
    return this.invoiceService.getById(user.shopId, id);
  }

  @UseGuards(JwtAuthGuard)
  @Get('invoices/:id/html')
  async getInvoiceHTML(
    @Param('id') id: string,
    @CurrentUser() user: any,
    @Res() res: Response,
  ) {
    const invoice = await this.invoiceService.getById(user.shopId, id);
    const html = this.invoiceService.generateInvoiceHTML(invoice);
    res.setHeader('Content-Type', 'text/html');
    res.send(html);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Post('invoices/:id/send')
  async sendInvoice(@Param('id') id: string, @CurrentUser() user: any) {
    return this.invoiceService.sendInvoice(user.shopId, id);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Post('invoices/:id/payment')
  async recordInvoicePayment(
    @Param('id') id: string,
    @Body() dto: RecordPaymentDto,
    @CurrentUser() user: any,
  ) {
    if(user.role !== 'admin' || !user.shopId || !user.sub) throw new ForbiddenException('Shop admin required');
    return this.invoiceService.recordPayment(user.shopId, id, dto, user.sub);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Post('invoices/:id/cancel')
  async cancelInvoice(
    @Param('id') id: string,
    @Body('reason') reason: string,
    @CurrentUser() user: any,
  ) {
    return this.invoiceService.cancelInvoice(user.shopId, id, reason);
  }
}
