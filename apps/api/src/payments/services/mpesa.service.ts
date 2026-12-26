import {
  Injectable,
  Logger,
  BadRequestException,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { ConfigService } from '@nestjs/config';
import {
  MpesaTransaction,
  MpesaTransactionDocument,
  MpesaTransactionStatus,
} from '../schemas/mpesa-transaction.schema';
import { OrderPaymentAuthorityService } from './order-payment-authority.service';
import { MpesaMultiTenantService } from './mpesa-multi-tenant.service';
import { DarajaService } from '../daraja.service';
import {
  mpesaInitiationBlockedForShop,
  MPESA_PAUSE_MESSAGE,
} from '../mpesa-pause';
import { PaymentTransactionService } from './payment-transaction.service';
import {
  MpesaCallbackDto,
  MpesaPaymentResponseDto,
  MpesaStatusResponseDto,
  SmartDukaMpesaErrorCode,
  formatPhoneNumber,
  maskPhoneNumber,
} from '../dto/mpesa.dto';

@Injectable()
export class MpesaService {
  private readonly logger = new Logger(MpesaService.name);

  constructor(
    @InjectModel(MpesaTransaction.name)
    private readonly mpesaTransactionModel: Model<MpesaTransactionDocument>,
    _darajaService: DarajaService,
    private readonly paymentTransactionService: PaymentTransactionService,
    private readonly configService: ConfigService,
    private readonly orderPaymentAuthority: OrderPaymentAuthorityService,
    private readonly mpesaMultiTenantService: MpesaMultiTenantService,
  ) {}

  // This service used to send prompts with platform credentials. The
  // authenticated controllers now claim an order and reserve a shop attempt.
  async assertOwnedTransaction(shopId: string, transactionId: string): Promise<void> {
    if (!Types.ObjectId.isValid(shopId) || !Types.ObjectId.isValid(transactionId)) {
      throw new NotFoundException('Transaction not found');
    }
    const owned = await this.mpesaTransactionModel.exists({
      _id: new Types.ObjectId(transactionId), shopId: new Types.ObjectId(shopId),
    }).exec();
    if (!owned) throw new NotFoundException('Transaction not found');
  }

  /**
   * A public callback is a hint to perform an independent, merchant-scoped
   * query. Never copy a callback receipt, result, phone or description into
   * the transaction, even after a successful query or on a duplicate.
   */
  async processCallback(
    payload: MpesaCallbackDto,
  ): Promise<{ ResultCode: number; ResultDesc: string }> {
    const ack = { ResultCode: 0, ResultDesc: 'Callback received' };
    const { CheckoutRequestID, MerchantRequestID, ResultCode, CallbackMetadata } = payload.Body.stkCallback;
    if (!CheckoutRequestID || !MerchantRequestID) return ack;
    const transaction = await this.mpesaTransactionModel.findOne({ checkoutRequestId: CheckoutRequestID });
    if (!transaction || transaction.merchantRequestId !== MerchantRequestID) return ack;

    const shopId = transaction.shopId.toString();
    const processed = { ResultCode: 0, ResultDesc: 'Already processed' };
    if (transaction.status === MpesaTransactionStatus.FAILED ||
        transaction.status === MpesaTransactionStatus.REVERSED) return processed;

    if (transaction.status === MpesaTransactionStatus.COMPLETED) {
      // A receiptless completion may be enriched only by another provider
      // lookup. Repairing the projection must also work during an outage.
      const receipt = transaction.receiptSource === 'provider-query' ? transaction.mpesaReceiptNumber : undefined;
      try {
        if (!receipt) {
          const refreshed = await this.mpesaMultiTenantService.querySTKStatus(
            shopId, CheckoutRequestID, { converge: true },
          );
          // A legacy terminal label by itself cannot create a new credit.
          // Only a previously verified completion can repair during an outage.
          if (refreshed.success || !transaction.providerVerifiedAt) return processed;
        }
        if (transaction.cashierId) {
          await this.paymentTransactionService.createTransaction({
            shopId, orderId: transaction.orderId.toString(), orderNumber: transaction.orderNumber,
            cashierId: transaction.cashierId.toString(), cashierName: transaction.cashierName ?? 'Unknown',
            branchId: transaction.branchId?.toString(), paymentMethod: 'mpesa', amount: transaction.amount,
            status: 'completed', customerName: transaction.customerName, customerPhone: transaction.phoneNumber,
            mpesaReceiptNumber: receipt, mpesaTransactionId: CheckoutRequestID, referenceNumber: receipt,
          });
        }
      } catch {
        this.logger.warn('Confirmed M-Pesa projection requires reconciliation');
      }
      return processed;
    }

    const received = new Date();
    const timing: Record<string, unknown> = { callbackReceivedAt: received, callbackReceived: true };
    if (transaction.stkPushSentAt) {
      const elapsed = Math.max(0, received.getTime() - transaction.stkPushSentAt.getTime());
      timing.responseTimeMs = elapsed;
      timing.userInputTimeMs = Math.max(0, elapsed - 5000);
    }
    if (transaction.createdAt) timing.totalTimeMs = received.getTime() - transaction.createdAt.getTime();
    const scope = { _id: transaction._id, shopId: transaction.shopId, checkoutRequestId: CheckoutRequestID };
    const open = { $in: [MpesaTransactionStatus.CREATED, MpesaTransactionStatus.PENDING, MpesaTransactionStatus.EXPIRED] };
    const claimed = CallbackMetadata?.Item?.filter(item => item.Name === 'Amount') ?? [];
    if (ResultCode === 0 && (claimed.length > 1 ||
        (claimed.length === 1 && Number(claimed[0].Value) !== transaction.amount))) {
      await this.mpesaTransactionModel.updateOne({ ...scope, status: open }, {
        $set: { ...timing, errorCategory: 'amount_mismatch' },
      });
      return ack;
    }

    // Only querySTKStatus can transition the attempt or release an order
    // claim. Timing updates below cannot change a concurrent terminal result.
    let verdict: Awaited<ReturnType<MpesaMultiTenantService['querySTKStatus']>> | undefined;
    try {
      verdict = await this.mpesaMultiTenantService.querySTKStatus(shopId, CheckoutRequestID, { converge: true });
    } catch {
      this.logger.warn('M-Pesa callback verification unavailable');
    }
    if (verdict?.status === 'FAILED') {
      timing.errorCategory = ResultCode === 0 ? 'callback_verification_failed' : this.categorizeError(verdict.resultCode ?? -1);
      await this.mpesaTransactionModel.updateOne({ ...scope, status: MpesaTransactionStatus.FAILED }, { $set: timing });
    } else if (verdict?.status === 'COMPLETED') {
      await this.mpesaTransactionModel.updateOne({ ...scope, status: MpesaTransactionStatus.COMPLETED }, { $set: timing });
    } else {
      timing.errorCategory = ResultCode === 0 ? 'callback_unverified' : 'failure_claim_unverified';
      await this.mpesaTransactionModel.updateOne({ ...scope, status: open }, { $set: timing });
    }
    return ack;
  }

  /**
   * Categorize M-Pesa error codes for analytics
   */
  private categorizeError(resultCode: number): string {
    const categories: Record<number, string> = {
      1: 'insufficient_funds',
      2: 'invalid_amount',
      3: 'invalid_amount',
      4: 'limit_exceeded',
      5: 'invalid_amount',
      6: 'invalid_account',
      7: 'invalid_phone',
      8: 'invalid_phone',
      9: 'duplicate_request',
      17: 'system_busy',
      1032: 'user_cancelled',
      1037: 'timeout',
      2001: 'wrong_pin',
    };
    return categories[resultCode] || 'unknown';
  }

  /**
   * GET TRANSACTION STATUS
   *
   * Returns the current status of an M-Pesa transaction
   *
   * @param shopId - Shop ID for multi-tenant isolation
   * @param transactionId - Transaction ID
   * @returns Transaction status details
   */
  async getTransactionStatus(
    shopId: string,
    transactionId: string,
  ): Promise<MpesaStatusResponseDto> {
    const transaction = await this.mpesaTransactionModel.findOne({
      _id: new Types.ObjectId(transactionId),
      shopId: new Types.ObjectId(shopId),
    });

    if (!transaction) {
      throw new NotFoundException({
        errorCode: SmartDukaMpesaErrorCode.TRANSACTION_NOT_FOUND,
        message: 'Transaction not found',
      });
    }

    // Reads never overwrite a concurrent provider settlement.
    const elapsed = transaction.status === MpesaTransactionStatus.PENDING && new Date() > transaction.expiresAt;

    const timeRemaining = Math.max(
      0,
      Math.floor((transaction.expiresAt.getTime() - Date.now()) / 1000),
    );

    return {
      transactionId: transaction._id.toString(),
      orderId: transaction.orderId.toString(),
      orderNumber: transaction.orderNumber,
      status: elapsed ? MpesaTransactionStatus.EXPIRED : transaction.status,
      amount: transaction.amount,
      phoneNumber: maskPhoneNumber(transaction.phoneNumber),
      mpesaReceiptNumber: transaction.receiptSource === 'provider-query' ? transaction.mpesaReceiptNumber : undefined,
      mpesaResultCode: transaction.mpesaResultCode,
      mpesaResultDesc: transaction.mpesaResultDesc,
      expiresAt: transaction.expiresAt,
      timeRemaining,
      canRetry:
        transaction.status === MpesaTransactionStatus.FAILED &&
        transaction.retryCount < transaction.maxRetries,
      createdAt: transaction.createdAt!,
      completedAt: transaction.completedAt,
    };
  }

  /**
   * RETRY FAILED PAYMENT
   *
   * Retries a failed M-Pesa payment with optional new phone number
   *
   * @param shopId - Shop ID for multi-tenant isolation
   * @param transactionId - Transaction ID to retry
   * @param newPhoneNumber - Optional new phone number
   * @returns New payment response
   */
  async retryPayment(
    shopId: string,
    userId: string,
    userName: string,
    transactionId: string,
    newPhoneNumber?: string,
  ): Promise<MpesaPaymentResponseDto> {
    // MPESA-P0 CONVERGENCE1: a retry sends a NEW STK prompt — it must honor
    // the platform pause like every other initiation path.
    // MPESA-CANARY-GATE1: merchant-isolated pause — the platform-wide
    // fail-closed pause holds for every shop except explicitly allowlisted
    // canary shops; an EMERGENCY hard pause ('true') takes precedence over
    // the allowlist. Merchant identity = server-side shopId only.
    if (mpesaInitiationBlockedForShop(this.configService, shopId)) {
      throw new BadRequestException(MPESA_PAUSE_MESSAGE);
    }

    const transaction = await this.mpesaTransactionModel.findOne({
      _id: new Types.ObjectId(transactionId),
      shopId: new Types.ObjectId(shopId),
    });

    if (!transaction) {
      throw new NotFoundException({
        errorCode: SmartDukaMpesaErrorCode.TRANSACTION_NOT_FOUND,
        message: 'Transaction not found',
      });
    }

    // Check if retry is allowed
    if (transaction.status !== MpesaTransactionStatus.FAILED) {
      throw new BadRequestException({
        errorCode: SmartDukaMpesaErrorCode.INVALID_STATE_TRANSITION,
        message: `Cannot retry transaction in ${transaction.status} state`,
      });
    }

    if (transaction.retryCount >= transaction.maxRetries) {
      throw new BadRequestException({
        errorCode: SmartDukaMpesaErrorCode.MAX_RETRIES_EXCEEDED,
        message:
          'Maximum retry attempts exceeded. Please create a new payment.',
      });
    }

    // P0-10D: a retry is a NEW provider initiation — it must pass the same
    // order authority + void interlock as /initiate. The atomic claim
    // re-establishes the pending intent BEFORE the provider call, rejects
    // void/voiding/non-payable orders, and refuses a second push while an
    // earlier attempt is still unresolved.
    const retryOrderId = transaction.orderId.toString();
    const claim = await this.orderPaymentAuthority.claimExternalPaymentIntent(
      shopId,
      retryOrderId,
      'mpesa',
      { expectedAmount: transaction.amount, amountUnit: 'major' },
    );

    if (!claim.claimed) {
      const existing = await this.mpesaTransactionModel
        .findOne({
          shopId: new Types.ObjectId(shopId),
          orderId: transaction.orderId,
          status: {
            $in: [
              MpesaTransactionStatus.PENDING,
              MpesaTransactionStatus.CREATED,
            ],
          },
        })
        .sort({ createdAt: -1 })
        .exec();
      return {
        success: !!existing?.checkoutRequestId,
        transactionId: existing?._id?.toString() || '',
        checkoutRequestId: existing?.checkoutRequestId,
        status: MpesaTransactionStatus.PENDING,
        expiresAt: existing?.expiresAt,
        errorCode: existing?.checkoutRequestId ? 'PAYMENT_ALREADY_PENDING' : 'MPESA_OUTCOME_UNKNOWN',
        message:
          'An M-Pesa payment is already awaiting settlement for this order. Check payment status instead of retrying.',
        isIdempotent: true,
      };
    }

    // Update phone number if provided
    const phoneNumber = newPhoneNumber
      ? formatPhoneNumber(newPhoneNumber)
      : transaction.phoneNumber;

    try {
      const result = await this.mpesaMultiTenantService.initiateSTKPush({
        shopId,
        orderId: retryOrderId,
        phoneNumber,
        amount: claim.amount,
        orderNumber: claim.orderNumber,
        description: transaction.transactionDesc,
        cashierId: userId,
        cashierName: userName,
        retryCount: (transaction.retryCount || 0) + 1,
        maxRetries: transaction.maxRetries,
      });
      if (!result.success && !result.unresolved) {
        await this.orderPaymentAuthority.markIntentFailed(shopId, retryOrderId, 'mpesa');
      }
      return {
        success: result.success,
        transactionId: result.transactionId || '',
        checkoutRequestId: result.checkoutRequestId,
        status: (result.success || result.unresolved)
          ? MpesaTransactionStatus.PENDING
          : MpesaTransactionStatus.FAILED,
        expiresAt: result.expiresAt,
        message: result.success ? 'Check your phone for the M-Pesa prompt.' : result.error || 'M-Pesa retry failed.',
        errorCode: result.unresolved ? 'MPESA_OUTCOME_UNKNOWN' : result.responseCode,
      };
    } catch (err) {
      // Definitive local rejection (4xx) → release the claim to terminal
      // 'failed'. Ambiguous throws (500/network after the request may have
      // reached Daraja) keep the intent pending — fail-safe.
      if (
        err instanceof BadRequestException ||
        err instanceof NotFoundException ||
        err instanceof ConflictException
      ) {
        await this.orderPaymentAuthority.markIntentFailed(
          shopId,
          retryOrderId,
          'mpesa',
        );
      }
      throw err;
    }
  }

  /**
   * CANCEL PENDING PAYMENT
   *
   * Cancels a pending M-Pesa payment request
   *
   * @param shopId - Shop ID for multi-tenant isolation
   * @param transactionId - Transaction ID to cancel
   */
  async cancelPayment(shopId: string, transactionId: string): Promise<void> {
    const transaction = await this.mpesaTransactionModel.findOne({
      _id: new Types.ObjectId(transactionId),
      shopId: new Types.ObjectId(shopId),
    });

    if (!transaction) {
      throw new NotFoundException({
        errorCode: SmartDukaMpesaErrorCode.TRANSACTION_NOT_FOUND,
        message: 'Transaction not found',
      });
    }

    if (
      transaction.status !== MpesaTransactionStatus.PENDING &&
      transaction.status !== MpesaTransactionStatus.CREATED
    ) {
      throw new BadRequestException({
        errorCode: SmartDukaMpesaErrorCode.INVALID_STATE_TRANSITION,
        message: `Cannot cancel transaction in ${transaction.status} state`,
      });
    }

    const cancelled = await this.mpesaTransactionModel.updateOne(
      { _id: transaction._id, shopId: transaction.shopId, status: transaction.status },
      { $set: {
        previousStatus: transaction.status, status: MpesaTransactionStatus.EXPIRED,
        lastError: 'Prompt dismissed. Awaiting independent verification.',
      } },
    );
    if (!cancelled.modifiedCount) throw new ConflictException('Payment changed. Check its status.');

    this.logger.log(`M-Pesa transaction ${transactionId} cancelled by user`);
  }

  /**
   * LIST PENDING TRANSACTIONS
   *
   * Returns all pending M-Pesa transactions for a shop
   *
   * @param shopId - Shop ID for multi-tenant isolation
   * @param limit - Maximum number of results
   * @param skip - Number of results to skip
   */
  async listPendingTransactions(
    shopId: string,
    limit = 50,
    skip = 0,
  ): Promise<MpesaTransactionDocument[]> {
    return this.mpesaTransactionModel
      .find({
        shopId: new Types.ObjectId(shopId),
        status: {
          $in: [MpesaTransactionStatus.PENDING, MpesaTransactionStatus.CREATED],
        },
      })
      .sort({ createdAt: -1 })
      .limit(limit)
      .skip(skip)
      .exec();
  }

  /**
   * EXPIRE STALE TRANSACTIONS
   *
   * Background job to expire transactions that have timed out
   */
  async expireStaleTransactions(): Promise<number> {
    const result = await this.mpesaTransactionModel.updateMany(
      {
        status: {
          $in: [MpesaTransactionStatus.PENDING, MpesaTransactionStatus.CREATED],
        },
        expiresAt: { $lt: new Date() },
      },
      {
        $set: {
          status: MpesaTransactionStatus.EXPIRED,
          lastError: 'Transaction expired',
        },
      },
    );

    if (result.modifiedCount > 0) {
      this.logger.log(
        `Expired ${result.modifiedCount} stale M-Pesa transactions`,
      );
    }

    return result.modifiedCount;
  }

  /**
   * QUERY TRANSACTION STATUS FROM M-PESA
   *
   * Queries M-Pesa directly for transaction status (fallback for missed callbacks)
   *
   * MPESA-P0 CONVERGENCE1: settlement is delegated to
   * MpesaMultiTenantService.querySTKStatus (the SHOP's own Daraja
   * credentials — the previous direct DarajaService query used platform
   * credentials and mis-normalized result codes, defaulting a missing
   * ResultCode to SUCCESS). The delegated path performs the atomic,
   * status-preconditioned settlement and the deduped order/payment
   * convergence; this method only locates the transaction.
   *
   * @param transactionId - Transaction ID to query
   */
  async queryMpesaStatus(shopId: string, transactionId: string): Promise<void> {
    const transaction = await this.mpesaTransactionModel.findOne({
      _id: new Types.ObjectId(transactionId),
      shopId: new Types.ObjectId(shopId),
    });

    if (!transaction || !transaction.checkoutRequestId) {
      throw new NotFoundException(
        'Transaction not found or no checkout request ID',
      );
    }

    await this.mpesaMultiTenantService.querySTKStatus(
      shopId,
      transaction.checkoutRequestId,
      { converge: true },
    );
  }

  // ============================================
  // FAILED & EXPIRED TRANSACTIONS
  // ============================================

  /**
   * GET FAILED TRANSACTIONS
   *
   * Returns all failed M-Pesa transactions for a shop
   */
  async getFailedTransactions(
    shopId: string,
    options: {
      limit?: number;
      skip?: number;
      startDate?: Date;
      endDate?: Date;
    } = {},
  ): Promise<MpesaTransactionDocument[]> {
    const { limit = 50, skip = 0, startDate, endDate } = options;

    const query: any = {
      shopId: new Types.ObjectId(shopId),
      status: MpesaTransactionStatus.FAILED,
    };

    if (startDate || endDate) {
      query.createdAt = {};
      if (startDate) query.createdAt.$gte = startDate;
      if (endDate) query.createdAt.$lte = endDate;
    }

    return this.mpesaTransactionModel
      .find(query)
      .sort({ createdAt: -1 })
      .limit(limit)
      .skip(skip)
      .exec();
  }

  /**
   * GET EXPIRED TRANSACTIONS
   *
   * Returns all expired M-Pesa transactions for a shop
   */
  async getExpiredTransactions(
    shopId: string,
    limit = 50,
    skip = 0,
  ): Promise<MpesaTransactionDocument[]> {
    return this.mpesaTransactionModel
      .find({
        shopId: new Types.ObjectId(shopId),
        status: MpesaTransactionStatus.EXPIRED,
      })
      .sort({ createdAt: -1 })
      .limit(limit)
      .skip(skip)
      .exec();
  }

  /**
   * GET TRANSACTION STATISTICS
   *
   * Returns aggregated statistics for M-Pesa transactions
   */
  async getTransactionStats(
    shopId: string,
    startDate?: Date,
    endDate?: Date,
  ): Promise<{
    total: number;
    completed: number;
    failed: number;
    expired: number;
    pending: number;
    totalAmount: number;
    completedAmount: number;
    successRate: number;
    averageAmount: number;
    byStatus: Record<string, { count: number; amount: number }>;
    byDay?: Array<{ date: string; count: number; amount: number }>;
  }> {
    const matchStage: any = {
      shopId: new Types.ObjectId(shopId),
    };

    if (startDate || endDate) {
      matchStage.createdAt = {};
      if (startDate) matchStage.createdAt.$gte = startDate;
      if (endDate) matchStage.createdAt.$lte = endDate;
    }

    // Aggregate by status
    const statusStats = await this.mpesaTransactionModel.aggregate([
      { $match: matchStage },
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
          amount: { $sum: '$amount' },
        },
      },
    ]);

    // Aggregate by day (last 30 days)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const dailyStats = await this.mpesaTransactionModel.aggregate([
      {
        $match: {
          ...matchStage,
          createdAt: { $gte: thirtyDaysAgo },
        },
      },
      {
        $group: {
          _id: {
            $dateToString: { format: '%Y-%m-%d', date: '$createdAt' },
          },
          count: { $sum: 1 },
          amount: { $sum: '$amount' },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    // Calculate totals
    const result = {
      total: 0,
      completed: 0,
      failed: 0,
      expired: 0,
      pending: 0,
      totalAmount: 0,
      completedAmount: 0,
      successRate: 0,
      averageAmount: 0,
      byStatus: {} as Record<string, { count: number; amount: number }>,
      byDay: dailyStats.map((d) => ({
        date: d._id,
        count: d.count,
        amount: d.amount,
      })),
    };

    for (const stat of statusStats) {
      result.total += stat.count;
      result.totalAmount += stat.amount;
      result.byStatus[stat._id] = { count: stat.count, amount: stat.amount };

      switch (stat._id) {
        case MpesaTransactionStatus.COMPLETED:
          result.completed = stat.count;
          result.completedAmount = stat.amount;
          break;
        case MpesaTransactionStatus.FAILED:
          result.failed = stat.count;
          break;
        case MpesaTransactionStatus.EXPIRED:
          result.expired = stat.count;
          break;
        case MpesaTransactionStatus.PENDING:
        case MpesaTransactionStatus.CREATED:
          result.pending += stat.count;
          break;
      }
    }

    // Calculate rates
    const completedOrFailed = result.completed + result.failed;
    if (completedOrFailed > 0) {
      result.successRate = Math.round(
        (result.completed / completedOrFailed) * 100,
      );
    }

    if (result.total > 0) {
      result.averageAmount = Math.round(result.totalAmount / result.total);
    }

    return result;
  }
}
