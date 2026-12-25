import {
  Injectable,
  BadRequestException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  PaymentTransaction,
  PaymentTransactionDocument,
} from '../schemas/payment-transaction.schema';
import {
  MpesaTransaction,
  MpesaTransactionDocument,
} from '../schemas/mpesa-transaction.schema';
import { Order, OrderDocument } from '../../sales/schemas/order.schema';
import { LoyaltyService } from '../../loyalty/loyalty.service';
import { CustomersService } from '../../customers/customers.service';

export interface CreatePaymentTransactionDto {
  shopId: string;
  orderId: string;
  orderNumber: string;
  cashierId: string;
  cashierName: string;
  branchId?: string;
  paymentMethod:
    | 'cash'
    | 'card'
    | 'mpesa'
    | 'send_money'
    | 'airtel_money'
    | 'qr'
    | 'stripe'
    | 'bank'
    | 'other';
  amount: number;
  status?: 'completed' | 'pending' | 'failed';
  customerName?: string;
  customerPhone?: string;
  notes?: string;
  mpesaReceiptNumber?: string;
  mpesaTransactionId?: string;
  stripePaymentIntentId?: string;
  stripeChargeId?: string;
  cardLastFour?: string;
  cardBrand?: string;
  amountTendered?: number;
  change?: number;
  referenceNumber?: string;
}

export interface PaymentStatsDto {
  totalTransactions: number;
  totalAmount: number;
  averageTransaction: number;
  completedCount: number;
  pendingCount: number;
  failedCount: number;
  byMethod: {
    cash: { count: number; amount: number };
    card: { count: number; amount: number };
    mpesa: { count: number; amount: number };
    send_money: { count: number; amount: number };
    airtel_money: { count: number; amount: number };
    qr: { count: number; amount: number };
    stripe: { count: number; amount: number };
    bank: { count: number; amount: number };
    other: { count: number; amount: number };
  };
}

@Injectable()
export class PaymentTransactionService {
  private readonly logger = new Logger(PaymentTransactionService.name);

  constructor(
    @InjectModel(PaymentTransaction.name)
    private readonly paymentTransactionModel: Model<PaymentTransactionDocument>,
    @InjectModel(MpesaTransaction.name)
    private readonly mpesaTransactionModel: Model<MpesaTransactionDocument>,
    @InjectModel(Order.name)
    private readonly orderModel: Model<OrderDocument>,
    private readonly loyaltyService: LoyaltyService,
    private readonly customersService: CustomersService,
  ) {}

  async createTransaction(
    dto: CreatePaymentTransactionDto,
  ): Promise<PaymentTransactionDocument> {
    try {
      // Idempotency: the same provider transaction (same CheckoutRequestID)
      // must never produce two payment records, no matter how many times the
      // callback or a status query reports it.
      if (dto.mpesaTransactionId) {
        const existing = await this.paymentTransactionModel
          .findOne({ mpesaTransactionId: dto.mpesaTransactionId })
          .exec();
        if (existing) {
          // MPESA-P0 CONVERGENCE1: a query-settled payment may be recorded
          // without a receipt (the STK query response carried none); when the
          // provider query later delivers the receipt, backfill it instead of
          // silently dropping it.
          return this.replayConfirmedTransaction(existing, dto);
        }
      }

      // Idempotency: the same Stripe PaymentIntent must never produce two
      // payment records — duplicate webhooks, webhook/retrieve races, and
      // browser replays all converge on this one row.
      if (dto.stripePaymentIntentId) {
        const existing = await this.paymentTransactionModel
          .findOne({ stripePaymentIntentId: dto.stripePaymentIntentId })
          .exec();
        if (existing) {
          return this.replayConfirmedTransaction(existing, dto);
        }
      }

      const transaction = new this.paymentTransactionModel({
        shopId: new Types.ObjectId(dto.shopId),
        orderId: new Types.ObjectId(dto.orderId),
        orderNumber: dto.orderNumber,
        cashierId: new Types.ObjectId(dto.cashierId),
        cashierName: dto.cashierName,
        branchId: dto.branchId ? new Types.ObjectId(dto.branchId) : undefined,
        paymentMethod: dto.paymentMethod,
        amount: dto.amount,
        status: dto.status || 'completed',
        customerName: dto.customerName,
        customerPhone: dto.customerPhone,
        notes: dto.notes,
        mpesaReceiptNumber: dto.mpesaReceiptNumber,
        mpesaTransactionId: dto.mpesaTransactionId,
        stripePaymentIntentId: dto.stripePaymentIntentId,
        stripeChargeId: dto.stripeChargeId,
        cardLastFour: dto.cardLastFour,
        cardBrand: dto.cardBrand,
        amountTendered: dto.amountTendered,
        change: dto.change,
        referenceNumber: dto.referenceNumber,
        processedAt: new Date(),
        completedAt: dto.status === 'completed' ? new Date() : undefined,
      });

      const saved = await transaction.save();
      await this.syncOrderOnConfirmedPayment(dto);
      return saved;
    } catch (error: any) {
      // Lost the uniqueness race against a concurrent callback/status-query
      // reporting the same provider transaction: the winner already recorded
      // the payment and performed the order convergence. Return the canonical
      // row instead of surfacing an uncontrolled failure.
      if (error?.code === 11000 && (dto.mpesaTransactionId || dto.stripePaymentIntentId)) {
        const winner = await this.paymentTransactionModel
          .findOne(dto.mpesaTransactionId ? { mpesaTransactionId: dto.mpesaTransactionId } : { stripePaymentIntentId: dto.stripePaymentIntentId })
          .exec();
        if (winner) return this.replayConfirmedTransaction(winner, dto);
      }
      throw new InternalServerErrorException(
        `Failed to create payment transaction: ${error?.message || 'Unknown error'}`,
      );
    }
  }

  /**
   * Retry only from the durable, already-confirmed payment record. Never
   * accept a replay as fresh money or let it change the record's ownership.
   */
  private async replayConfirmedTransaction(existing: PaymentTransactionDocument, dto: CreatePaymentTransactionDto): Promise<PaymentTransactionDocument> {
    if (String(existing.shopId) !== dto.shopId || String(existing.orderId) !== dto.orderId || existing.paymentMethod !== dto.paymentMethod || existing.amount !== dto.amount) {
      throw new BadRequestException('Payment record does not match the confirmed transaction');
    }
    if (existing.status !== 'completed' || dto.status !== 'completed') return existing;
    // A historical ledger receipt may have come from an unsigned callback.
    // Only the independently confirmed value in this delivery can be copied.
    const confirmedReceipt = existing.paymentMethod === 'mpesa' &&
      existing.mpesaTransactionId === dto.mpesaTransactionId &&
      (!existing.mpesaReceiptNumber || existing.mpesaReceiptNumber === dto.mpesaReceiptNumber)
        ? dto.mpesaReceiptNumber : undefined;
    if (confirmedReceipt && !existing.mpesaReceiptNumber) {
      const recorded = await this.backfillMpesaReceipt(existing, confirmedReceipt);
      if (!recorded) return existing;
    }
    await this.syncOrderOnConfirmedPayment({
      shopId: String(existing.shopId), orderId: String(existing.orderId), orderNumber: existing.orderNumber,
      cashierId: String(existing.cashierId), cashierName: existing.cashierName, paymentMethod: existing.paymentMethod,
      amount: existing.amount, status: 'completed', mpesaTransactionId: existing.mpesaTransactionId,
      mpesaReceiptNumber: confirmedReceipt, stripePaymentIntentId: existing.stripePaymentIntentId,
    }, true);
    return existing;
  }

  /**
   * MPESA-P0 CONVERGENCE1: backfill the M-Pesa receipt number onto an already
   * recorded payment when the first settlement (e.g. a status query without
   * metadata) had none. Only enrich a completed allocation with the same
   * merchant, order, amount and checkout ID. Never overwrite an old value.
   */
  private async backfillMpesaReceipt(
    existing: PaymentTransactionDocument,
    receiptNumber: string,
  ): Promise<boolean> {
    if (!receiptNumber || !existing.mpesaTransactionId) return false;
    try {
      const result = await this.paymentTransactionModel.updateOne({
        _id: existing._id, shopId: existing.shopId, orderId: existing.orderId,
        mpesaTransactionId: existing.mpesaTransactionId,
        status: 'completed', mpesaReceiptNumber: { $exists: false },
      }, { $set: {
        mpesaReceiptNumber: receiptNumber,
        ...(!existing.referenceNumber ? { referenceNumber: receiptNumber } : {}),
      } }).exec();
      if (result.modifiedCount !== 1) return false;
      existing.mpesaReceiptNumber = receiptNumber;
      if (!existing.referenceNumber) existing.referenceNumber = receiptNumber;
      return true;
    } catch {
      this.logger.error('M-Pesa receipt backfill requires reconciliation');
      return false;
    }
  }

  /**
   * CONVERGENCE PRIMITIVE — synchronize the owning order when a payment is
   * provider-confirmed. Shared by every confirmation path (live callback,
   * Daraja status query, reconciliation) so there is exactly one convergence
   * semantics.
   *
   * Checkout creates M-Pesa orders as `pending`/`unpaid` with stock already
   * decremented (P0-3 server-authoritative rules) and defers loyalty earn and
   * customer purchase stats until the payment is confirmed. This function:
   *   - is tenant-scoped (order must belong to the transaction's shop);
   *   - is monotonic: only a `pending` order may transition, never a
   *     completed/void/refunded one (a late callback cannot reopen a voided
   *     sale — it is logged for manual reconciliation instead);
   *   - recalculates payment state from ALL confirmed tender, never from a
   *     single transaction;
   *   - claims the transition atomically (`status: 'pending'` in the update
   *     filter + modifiedCount check), so exactly one concurrent worker
   *     performs the once-only completion side effects (loyalty earn, customer
   *     stats) — duplicate callbacks and callback/query races converge on the
   *     same order with zero duplicated side effects;
   *   - never mutates inventory and never changes Order.total.
   * Sync failure is logged, never thrown — recording the payment must not
   * fail because the order update did.
   */
  private async syncOrderOnConfirmedPayment(
    dto: CreatePaymentTransactionDto,
    replay = false,
  ): Promise<void> {
    if (dto.status !== 'completed') return;
    // Local tender is already embedded in the checkout snapshot. Only an
    // external confirmation may advance the order here.
    if (dto.paymentMethod !== 'mpesa' && dto.paymentMethod !== 'stripe') return;

    try {
      const order = await this.orderModel
        .findOne({
          _id: new Types.ObjectId(dto.orderId),
          shopId: new Types.ObjectId(dto.shopId),
        })
        .exec();

      if (!order) {
        this.logger.warn(
          `Confirmed ${dto.paymentMethod} payment references unknown order ${dto.orderNumber} (shop ${dto.shopId})`,
        );
        return;
      }

      if (order.status === 'void') {
        this.logger.warn(
          `Provider-confirmed payment received for VOIDED order ${dto.orderNumber} - payment recorded financially, order state requires manual reconciliation`,
        );
        return;
      }

      // A previously settled allocation may need only the late receipt.
      // Reuse the scoped read so duplicate callbacks cause no additional writes.
      if (replay && dto.paymentMethod === 'mpesa' && dto.mpesaTransactionId) {
        const matched = (order.payments ?? []).filter(p =>
          p.method === 'mpesa' && p.mpesaCheckoutRequestId === dto.mpesaTransactionId,
        );
        if (matched.length > 1) return;
        const paid = matched[0];
        if (paid?.status === 'completed') {
          if (!paid.mpesaReceiptNumber && dto.mpesaReceiptNumber && paid.amount === dto.amount) {
            await this.orderModel.updateOne({
              _id: order._id, shopId: order.shopId, status: order.status,
              payments: { $elemMatch: {
                method: 'mpesa', status: 'completed', amount: dto.amount,
                mpesaCheckoutRequestId: dto.mpesaTransactionId,
                mpesaReceiptNumber: { $exists: false },
              } },
            }, { $set: { 'payments.$.mpesaReceiptNumber': dto.mpesaReceiptNumber } }).exec();
          }
          return;
        }
      }
      if (order.status !== 'pending') return;

      const alreadyConfirmed = (order.payments ?? [])
        .filter((p) => p.status === 'completed')
        .reduce((sum, p) => sum + (p.amount || 0), 0);
      const confirmedTotal = alreadyConfirmed + (dto.amount || 0);
      // Replay recovery is intentionally restricted to unambiguous final
      // settlement: one remaining pending allocation, exact amount, and all
      // other allocations already confirmed. Partial/legacy mismatches need
      // reconciliation, not another application of the same payment.
      const pending = (order.payments ?? []).filter(p => p.status === 'pending');
      const remaining = pending[0];
      if (dto.paymentMethod === 'mpesa') {
        const matching = pending.filter(p => p.method === 'mpesa');
        if (matching.length > 1 || (matching[0]?.mpesaCheckoutRequestId &&
            matching[0].mpesaCheckoutRequestId !== dto.mpesaTransactionId)) return;
      }
      if (replay && (pending.length !== 1 || !remaining || remaining.method !== dto.paymentMethod || remaining.amount !== dto.amount || !Number.isFinite(dto.amount) || dto.amount <= 0 || confirmedTotal !== order.total || (order.payments ?? []).some(p => p !== remaining && p.status !== 'completed') || (dto.paymentMethod === 'stripe' && (!dto.stripePaymentIntentId || (remaining.stripePaymentIntentId && remaining.stripePaymentIntentId !== dto.stripePaymentIntentId))) || (dto.paymentMethod === 'mpesa' && (!dto.mpesaTransactionId || (remaining.mpesaReceiptNumber && remaining.mpesaReceiptNumber !== dto.mpesaReceiptNumber))))) return;
      const paymentStatus =
        confirmedTotal >= order.total
          ? 'paid'
          : confirmedTotal > 0
            ? 'partial'
            : 'unpaid';

      // P0-10D: external methods (mpesa/stripe) flip their embedded pending
      // allocation to completed on provider-confirmed evidence. The
      // arrayFilter targets the METHOD'S record (not just mpesa) so Stripe
      // convergence shares the same once-only semantics.
      const isExternalMethod =
        dto.paymentMethod === 'mpesa' || dto.paymentMethod === 'stripe';
      const result = await this.orderModel.updateOne(
        { _id: order._id, shopId: order.shopId, status: 'pending', ...(replay ? { payments: { $elemMatch: { method: dto.paymentMethod, status: 'pending', amount: dto.amount } }, 'voidOperation.status': { $ne: 'in_progress' } } : {}) },
        {
          $set: {
            paymentStatus,
            ...(paymentStatus === 'paid' ? { status: 'completed' } : {}),
            ...(isExternalMethod
              ? {
                  'payments.$[p].status': 'completed',
                  ...(dto.paymentMethod === 'mpesa' && dto.mpesaTransactionId
                    ? { 'payments.$[p].mpesaCheckoutRequestId': dto.mpesaTransactionId }
                    : {}),
                  ...(dto.mpesaReceiptNumber
                    ? {
                        'payments.$[p].mpesaReceiptNumber':
                          dto.mpesaReceiptNumber,
                      }
                    : {}),
                  ...(dto.stripePaymentIntentId
                    ? {
                        'payments.$[p].stripePaymentIntentId':
                          dto.stripePaymentIntentId,
                      }
                    : {}),
                }
              : {}),
          },
        },
        isExternalMethod
          ? {
              arrayFilters: [
                { 'p.method': dto.paymentMethod, 'p.status': 'pending' },
              ],
            }
          : undefined,
      );

      if (
        result.modifiedCount > 0 &&
        paymentStatus === 'paid' &&
        order.customerId
      ) {
        // Exactly-once completion side effects: the atomic claim above means
        // only one worker can transition the order to paid/completed.
        try {
          await this.loyaltyService.earnPoints(
            dto.shopId,
            order.customerId.toString(),
            order.total,
            `Purchase: Order #${order.orderNumber}`,
            order._id.toString(),
          );
        } catch (error: any) {
          this.logger.error(
            `Failed to award loyalty points for order ${order.orderNumber}: ${error?.message}`,
          );
        }
        try {
          await this.customersService.updatePurchaseStats(
            dto.shopId,
            order.customerId.toString(),
            order.total,
          );
        } catch (error: any) {
          this.logger.error(
            `Failed to update customer purchase stats for order ${order.orderNumber}: ${error?.message}`,
          );
        }
      }

      this.logger.log(
        `Order ${dto.orderNumber} synchronized after confirmed ${dto.paymentMethod} payment (paymentStatus: ${paymentStatus})`,
      );
    } catch (error: any) {
      this.logger.error(
        `Failed to synchronize order ${dto.orderNumber} after confirmed payment: ${error?.message}`,
      );
    }
  }

  async getTransactions(
    shopId: string,
    filters?: {
      method?: string;
      status?: string;
      cashierId?: string;
      branchId?: string;
      from?: string;
      to?: string;
      limit?: number;
      skip?: number;
    },
  ): Promise<PaymentTransactionDocument[]> {
    try {
      const query: any = { shopId: new Types.ObjectId(shopId) };

      if (filters?.method && filters.method !== 'all') {
        query.paymentMethod = filters.method;
      }

      if (filters?.status && filters.status !== 'all') {
        query.status = filters.status;
      }

      if (filters?.cashierId) {
        query.cashierId = new Types.ObjectId(filters.cashierId);
      }

      if (filters?.branchId) {
        query.branchId = new Types.ObjectId(filters.branchId);
      }

      if (filters?.from || filters?.to) {
        query.createdAt = {};
        if (filters.from) {
          query.createdAt.$gte = new Date(filters.from);
        }
        if (filters.to) {
          query.createdAt.$lte = new Date(filters.to);
        }
      }

      const limit = filters?.limit || 100;
      const skip = filters?.skip || 0;

      return await this.paymentTransactionModel
        .find(query)
        .sort({ createdAt: -1 })
        .limit(limit)
        .skip(skip)
        .exec();
    } catch (error: any) {
      throw new InternalServerErrorException(
        `Failed to fetch transactions: ${error?.message || 'Unknown error'}`,
      );
    }
  }

  async getStats(
    shopId: string,
    filters?: { from?: string; to?: string; branchId?: string },
  ): Promise<PaymentStatsDto> {
    try {
      const query: any = { shopId: new Types.ObjectId(shopId) };

      // Branch filter for multi-tenant isolation
      if (filters?.branchId) {
        query.branchId = new Types.ObjectId(filters.branchId);
      }

      if (filters?.from || filters?.to) {
        query.createdAt = {};
        if (filters.from) {
          query.createdAt.$gte = new Date(filters.from);
        }
        if (filters.to) {
          query.createdAt.$lte = new Date(filters.to);
        }
      }

      // Get all transactions for stats
      const transactions = await this.paymentTransactionModel
        .find(query)
        .exec();

      // Calculate stats
      const totalTransactions = transactions.length;
      const totalAmount = transactions.reduce(
        (sum, t) => sum + (t.amount || 0),
        0,
      );
      const averageTransaction =
        totalTransactions > 0 ? totalAmount / totalTransactions : 0;
      const completedCount = transactions.filter(
        (t) => t.status === 'completed',
      ).length;
      const pendingCount = transactions.filter(
        (t) => t.status === 'pending',
      ).length;
      const failedCount = transactions.filter(
        (t) => t.status === 'failed',
      ).length;

      // Group by payment method
      const byMethod = {
        cash: { count: 0, amount: 0 },
        card: { count: 0, amount: 0 },
        mpesa: { count: 0, amount: 0 },
        send_money: { count: 0, amount: 0 },
        airtel_money: { count: 0, amount: 0 },
        qr: { count: 0, amount: 0 },
        stripe: { count: 0, amount: 0 },
        bank: { count: 0, amount: 0 },
        other: { count: 0, amount: 0 },
      };

      transactions.forEach((t) => {
        const method = t.paymentMethod;
        if (byMethod[method]) {
          byMethod[method].count += 1;
          byMethod[method].amount += t.amount || 0;
        }
      });

      return {
        totalTransactions,
        totalAmount,
        averageTransaction: Math.round(averageTransaction),
        completedCount,
        pendingCount,
        failedCount,
        byMethod,
      };
    } catch (error: any) {
      throw new InternalServerErrorException(
        `Failed to calculate stats: ${error?.message || 'Unknown error'}`,
      );
    }
  }

  async exportTransactions(
    shopId: string,
    filters?: { from?: string; to?: string; branchId?: string },
  ): Promise<string> {
    try {
      const transactions = await this.getTransactions(shopId, {
        limit: 10000,
        ...filters,
      });

      // Create CSV header
      const headers = [
        'Order Number',
        'Cashier Name',
        'Payment Method',
        'Amount',
        'Status',
        'Customer Name',
        'Date',
      ];

      // Create CSV rows
      const rows = transactions.map((t) => [
        t.orderNumber,
        t.cashierName,
        t.paymentMethod.toUpperCase(),
        t.amount.toLocaleString('en-KE'),
        t.status.toUpperCase(),
        t.customerName || '-',
        t.createdAt ? new Date(t.createdAt).toLocaleString('en-KE') : '-',
      ]);

      // Combine headers and rows
      const csvContent = [
        headers.map((h) => `"${h}"`).join(','),
        ...rows.map((r) => r.map((cell) => `"${cell}"`).join(',')),
      ].join('\n');

      return csvContent;
    } catch (error: any) {
      throw new InternalServerErrorException(
        `Failed to export transactions: ${error?.message || 'Unknown error'}`,
      );
    }
  }

  async updateTransactionStatus(
    transactionId: string,
    status: 'completed' | 'pending' | 'failed',
  ): Promise<PaymentTransactionDocument> {
    try {
      const transaction = await this.paymentTransactionModel.findByIdAndUpdate(
        new Types.ObjectId(transactionId),
        {
          status,
          completedAt: status === 'completed' ? new Date() : undefined,
        },
        { new: true },
      );

      if (!transaction) {
        throw new BadRequestException('Transaction not found');
      }

      return transaction;
    } catch (error: any) {
      throw new InternalServerErrorException(
        `Failed to update transaction: ${error?.message || 'Unknown error'}`,
      );
    }
  }

  async getTransactionsByOrderId(
    shopId: string,
    orderId: string,
  ): Promise<PaymentTransactionDocument[]> {
    try {
      return await this.paymentTransactionModel
        .find({ shopId: new Types.ObjectId(shopId), orderId: new Types.ObjectId(orderId) })
        .sort({ createdAt: -1 })
        .exec();
    } catch (error: any) {
      throw new InternalServerErrorException(
        `Failed to fetch transaction: ${error?.message || 'Unknown error'}`,
      );
    }
  }

  async getCashierStats(shopId: string, cashierId: string): Promise<any> {
    try {
      const transactions = await this.paymentTransactionModel
        .find({
          shopId: new Types.ObjectId(shopId),
          cashierId: new Types.ObjectId(cashierId),
        })
        .exec();

      const totalTransactions = transactions.length;
      const totalAmount = transactions.reduce(
        (sum, t) => sum + (t.amount || 0),
        0,
      );
      const completedCount = transactions.filter(
        (t) => t.status === 'completed',
      ).length;

      return {
        cashierId,
        totalTransactions,
        totalAmount,
        completedCount,
        averageTransaction:
          totalTransactions > 0
            ? Math.round(totalAmount / totalTransactions)
            : 0,
      };
    } catch (error: any) {
      throw new InternalServerErrorException(
        `Failed to fetch cashier stats: ${error?.message || 'Unknown error'}`,
      );
    }
  }

  async getPaymentsAnalytics(shopId: string, branchId?: string): Promise<any> {
    if (!shopId) {
      throw new BadRequestException(
        'Shop ID is required for payment analytics',
      );
    }

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const weekAgo = new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000);
    const monthAgo = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000);

    // Build query with shop isolation (multi-tenant)
    const baseQuery: any = {
      shopId: new Types.ObjectId(shopId),
      createdAt: { $gte: monthAgo },
    };

    // Add branch filter if specified (branch-level analytics)
    if (branchId) {
      baseQuery.branchId = new Types.ObjectId(branchId);
    }

    // Get all transactions for the month with shop/branch isolation
    const monthTransactions = await this.paymentTransactionModel
      .find(baseQuery)
      .sort({ createdAt: -1 })
      .exec();

    const todayTransactions = monthTransactions.filter((t) => {
      if (!t.createdAt) return false;
      return new Date(t.createdAt).getTime() >= today.getTime();
    });
    const weekTransactions = monthTransactions.filter((t) => {
      if (!t.createdAt) return false;
      return new Date(t.createdAt).getTime() >= weekAgo.getTime();
    });

    // Calculate totals
    const todayTotal = todayTransactions
      .filter((t) => t.status === 'completed')
      .reduce((sum, t) => sum + (t.amount || 0), 0);
    const weekTotal = weekTransactions
      .filter((t) => t.status === 'completed')
      .reduce((sum, t) => sum + (t.amount || 0), 0);
    const monthTotal = monthTransactions
      .filter((t) => t.status === 'completed')
      .reduce((sum, t) => sum + (t.amount || 0), 0);

    // Success rate
    const completedCount = monthTransactions.filter(
      (t) => t.status === 'completed',
    ).length;
    const failedCount = monthTransactions.filter(
      (t) => t.status === 'failed',
    ).length;
    const successRate =
      monthTransactions.length > 0
        ? Math.round((completedCount / monthTransactions.length) * 1000) / 10
        : 100;

    // Average transaction value
    const averageTransactionValue =
      completedCount > 0 ? Math.round(monthTotal / completedCount) : 0;

    // Method breakdown - use TODAY's transactions for consistency with summary stats
    const methodMap = new Map<string, { count: number; total: number }>();
    todayTransactions
      .filter((t) => t.status === 'completed')
      .forEach((t) => {
        const method = t.paymentMethod || 'cash';
        const existing = methodMap.get(method) || { count: 0, total: 0 };
        existing.count += 1;
        existing.total += t.amount || 0;
        methodMap.set(method, existing);
      });

    const todayCompletedCount = todayTransactions.filter(
      (t) => t.status === 'completed',
    ).length;
    const methodBreakdown = Array.from(methodMap.entries()).map(
      ([method, data]) => ({
        method:
          method === 'mpesa'
            ? 'M-Pesa'
            : method.charAt(0).toUpperCase() + method.slice(1),
        count: data.count,
        total: data.total,
        percentage:
          todayCompletedCount > 0
            ? Math.round((data.count / todayCompletedCount) * 1000) / 10
            : 0,
      }),
    );

    // Daily trend for last 14 days
    const dailyTrend = Array.from({ length: 14 }, (_, i) => {
      const date = new Date(today.getTime() - (13 - i) * 24 * 60 * 60 * 1000);
      const nextDate = new Date(date.getTime() + 24 * 60 * 60 * 1000);
      const dayTransactions = monthTransactions.filter((t) => {
        if (!t.createdAt) return false;
        const txTime = new Date(t.createdAt).getTime();
        return (
          txTime >= date.getTime() &&
          txTime < nextDate.getTime() &&
          t.status === 'completed'
        );
      });
      return {
        date: date.toISOString().split('T')[0],
        total: dayTransactions.reduce((sum, t) => sum + (t.amount || 0), 0),
        count: dayTransactions.length,
      };
    });

    // Get M-Pesa transactions for the month (includes failed/expired)
    const mpesaQuery: any = {
      shopId: new Types.ObjectId(shopId),
      createdAt: { $gte: monthAgo },
    };
    if (branchId) {
      mpesaQuery.branchId = new Types.ObjectId(branchId);
    }

    const mpesaTransactions = await this.mpesaTransactionModel
      .find(mpesaQuery)
      .sort({ createdAt: -1 })
      .limit(50)
      .exec();

    // Map M-Pesa status to display status
    const mapMpesaStatus = (
      status: string,
    ): 'completed' | 'pending' | 'failed' => {
      switch (status) {
        case 'completed':
          return 'completed';
        case 'pending':
        case 'expired':
          return 'pending';
        case 'failed':
        case 'cancelled':
          return 'failed';
        default:
          return 'pending';
      }
    };

    // Combine payment transactions with M-Pesa transactions for recent list
    // This ensures we show failed M-Pesa attempts, not just successful payments
    const mpesaRecentTransactions = mpesaTransactions.slice(0, 10).map((t) => ({
      id: t._id.toString(),
      amount: t.amount || 0,
      method: 'mpesa',
      status: mapMpesaStatus(t.status),
      reference:
        (t.receiptSource === 'provider-query' && t.mpesaReceiptNumber) ||
        `TXN-${t._id.toString().slice(-8).toUpperCase()}`,
      timestamp: t.createdAt,
      orderNumber:
        t.orderNumber || `STK-${t._id.toString().slice(-8).toUpperCase()}`,
      mpesaStatus: t.status, // Include actual M-Pesa status for debugging
      errorCategory: t.errorCategory,
      lastError: t.lastError,
    }));

    // Get non-M-Pesa recent transactions
    const nonMpesaRecentTransactions = monthTransactions
      .filter((t) => t.paymentMethod !== 'mpesa')
      .slice(0, 10)
      .map((t) => ({
        id: t._id.toString(),
        amount: t.amount || 0,
        method: t.paymentMethod || 'cash',
        status: t.status,
        reference:
          t.referenceNumber ||
          `TXN-${t._id.toString().slice(-8).toUpperCase()}`,
        timestamp: t.createdAt,
        orderNumber: t.orderNumber,
      }));

    // Merge and sort by timestamp
    const recentTransactions = [
      ...mpesaRecentTransactions,
      ...nonMpesaRecentTransactions,
    ]
      .sort(
        (a, b) =>
          new Date(b.timestamp!).getTime() - new Date(a.timestamp!).getTime(),
      )
      .slice(0, 10);

    // Failed transactions - include M-Pesa failures
    const mpesaFailedTransactions = mpesaTransactions
      .filter((t) => t.status === 'failed' || t.status === 'expired')
      .slice(0, 5)
      .map((t) => ({
        id: t._id.toString(),
        amount: t.amount || 0,
        method: 'mpesa',
        reason: t.lastError || t.mpesaResultDesc || 'M-Pesa transaction failed',
        timestamp: t.createdAt,
        errorCategory: t.errorCategory,
      }));

    const paymentFailedTransactions = monthTransactions
      .filter((t) => t.status === 'failed')
      .slice(0, 5)
      .map((t) => ({
        id: t._id.toString(),
        amount: t.amount || 0,
        method: t.paymentMethod || 'cash',
        reason: t.notes || 'Transaction failed',
        timestamp: t.createdAt,
      }));

    const failedTransactions = [
      ...mpesaFailedTransactions,
      ...paymentFailedTransactions,
    ]
      .sort(
        (a, b) =>
          new Date(b.timestamp!).getTime() - new Date(a.timestamp!).getTime(),
      )
      .slice(0, 10);

    // Branch breakdown (for shop-level analytics showing per-branch stats) - use TODAY's data
    const branchMap = new Map<
      string,
      { count: number; total: number; branchId: string }
    >();
    todayTransactions
      .filter((t) => t.status === 'completed')
      .forEach((t) => {
        const bId = t.branchId?.toString() || 'main';
        const existing = branchMap.get(bId) || {
          count: 0,
          total: 0,
          branchId: bId,
        };
        existing.count += 1;
        existing.total += t.amount || 0;
        branchMap.set(bId, existing);
      });

    const branchBreakdown = Array.from(branchMap.entries()).map(
      ([bId, data]) => ({
        branchId: bId,
        count: data.count,
        total: data.total,
        percentage:
          todayCompletedCount > 0
            ? Math.round((data.count / todayCompletedCount) * 1000) / 10
            : 0,
      }),
    );

    return {
      // Identifiers for multi-tenant clarity
      shopId,
      branchId: branchId || null,
      // Time-based totals
      todayTotal,
      todayTransactions: todayTransactions.length,
      weekTotal,
      weekTransactions: weekTransactions.length,
      monthTotal,
      monthTransactions: monthTransactions.length,
      // Performance metrics
      successRate,
      averageTransactionValue,
      failedCount,
      // Breakdowns
      methodBreakdown,
      branchBreakdown,
      // Trend data
      dailyTrend,
      // Transaction lists
      recentTransactions,
      failedTransactions,
    };
  }

  /**
   * Get payment analytics for a specific branch
   */
  async getBranchPaymentsAnalytics(
    shopId: string,
    branchId: string,
  ): Promise<any> {
    if (!shopId || !branchId) {
      throw new BadRequestException('Shop ID and Branch ID are required');
    }
    return this.getPaymentsAnalytics(shopId, branchId);
  }

  /**
   * Get aggregated payment stats across all branches for a shop
   */
  async getShopPaymentsSummary(shopId: string): Promise<any> {
    if (!shopId) {
      throw new BadRequestException('Shop ID is required');
    }

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const monthAgo = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000);

    // Aggregation pipeline for efficient multi-branch summary
    const pipeline = [
      {
        $match: {
          shopId: new Types.ObjectId(shopId),
          createdAt: { $gte: monthAgo },
          status: 'completed',
        },
      },
      {
        $group: {
          _id: '$branchId',
          totalAmount: { $sum: '$amount' },
          transactionCount: { $sum: 1 },
          avgTransaction: { $avg: '$amount' },
          methods: {
            $push: '$paymentMethod',
          },
        },
      },
      {
        $project: {
          branchId: '$_id',
          totalAmount: 1,
          transactionCount: 1,
          avgTransaction: { $round: ['$avgTransaction', 0] },
        },
      },
    ];

    const branchStats = await this.paymentTransactionModel
      .aggregate(pipeline)
      .exec();

    // Calculate shop-wide totals
    const shopTotal = branchStats.reduce(
      (sum, b) => sum + (b.totalAmount || 0),
      0,
    );
    const shopTransactions = branchStats.reduce(
      (sum, b) => sum + (b.transactionCount || 0),
      0,
    );

    return {
      shopId,
      shopTotal,
      shopTransactions,
      shopAvgTransaction:
        shopTransactions > 0 ? Math.round(shopTotal / shopTransactions) : 0,
      branchStats: branchStats.map((b) => ({
        branchId: b.branchId?.toString() || 'main',
        totalAmount: b.totalAmount,
        transactionCount: b.transactionCount,
        avgTransaction: b.avgTransaction,
        percentageOfTotal:
          shopTotal > 0
            ? Math.round((b.totalAmount / shopTotal) * 1000) / 10
            : 0,
      })),
    };
  }
}
