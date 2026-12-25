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
  isTerminalMpesaResultCode,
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
  parseCallbackMetadata,
  getMpesaErrorMessage,
  isRetryableError,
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
    if (!/^[a-f0-9]{24}$/i.test(shopId) || !/^[a-f0-9]{24}$/i.test(transactionId) ||
        !(await this.mpesaTransactionModel.exists({ _id: transactionId, shopId }))) {
      throw new NotFoundException('Transaction not found');
    }
  }

  /**
   * PROCESS M-PESA CALLBACK
   *
   * Handles the callback from M-Pesa after user action:
   * 1. Find transaction by checkoutRequestId
   * 2. Validate callback (signature verification)
   * 3. Update transaction status based on result
   * 4. Create payment transaction record if successful
   * 5. Calculate timing metrics for analytics
   *
   * @param payload - Callback payload from M-Pesa
   * @returns Acknowledgment response
   */
  async processCallback(
    payload: MpesaCallbackDto,
  ): Promise<{ ResultCode: number; ResultDesc: string }> {
    const { stkCallback } = payload.Body;
    const {
      CheckoutRequestID,
      MerchantRequestID,
      ResultCode,
      ResultDesc,
      CallbackMetadata,
    } = stkCallback;

    const callbackReceivedAt = new Date();

    this.logger.log(
      `Processing M-Pesa callback for checkoutRequestId: ${CheckoutRequestID}, resultCode: ${ResultCode}`,
    );

    // STEP 1: Find transaction by checkoutRequestId
    const transaction = await this.mpesaTransactionModel.findOne({
      checkoutRequestId: CheckoutRequestID,
    });

    if (!transaction) {
      this.logger.warn(
        `Transaction not found for checkoutRequestId: ${CheckoutRequestID}`,
      );
      // Still return success to M-Pesa to prevent retries
      return { ResultCode: 0, ResultDesc: 'Callback received' };
    }

    // STEP 2: Check if already processed (idempotent callback handling)
    if (
      transaction.status === MpesaTransactionStatus.COMPLETED ||
      transaction.status === MpesaTransactionStatus.FAILED ||
      transaction.status === MpesaTransactionStatus.REVERSED
    ) {
      this.logger.log(
        `Transaction ${transaction._id} already processed with status: ${transaction.status}`,
      );

      // MPESA-P0 CONVERGENCE1: a query-settled payment may be COMPLETED
      // without a receipt (the STK query response carried none). When the
      // late callback finally delivers the receipt, backfill it — pure
      // bookkeeping on an already-terminal transaction, no financial state
      // change. createTransaction dedups on the CheckoutRequestID, so this
      // never produces a second payment record.
      if (
        transaction.status === MpesaTransactionStatus.COMPLETED &&
        ResultCode === 0
      ) {
        const lateMetadata = parseCallbackMetadata(CallbackMetadata?.Item);
        try {
          // The persisted terminal provider record is the authority. A repeated
          // delivery may repair a missing projection without charging again.
          if (!transaction.mpesaReceiptNumber && lateMetadata.mpesaReceiptNumber) {
            transaction.mpesaReceiptNumber = lateMetadata.mpesaReceiptNumber;
            await transaction.save();
          }
          await this.paymentTransactionService.createTransaction({
            shopId: transaction.shopId.toString(),
            orderId: transaction.orderId.toString(),
            orderNumber: transaction.orderNumber,
            cashierId: transaction.cashierId.toString(),
            cashierName: transaction.cashierName,
            branchId: transaction.branchId?.toString(),
            paymentMethod: 'mpesa',
            amount: transaction.amount,
            status: 'completed',
            customerName: transaction.customerName,
            customerPhone: transaction.phoneNumber,
            mpesaReceiptNumber: transaction.mpesaReceiptNumber,
            mpesaTransactionId: CheckoutRequestID,
            referenceNumber: transaction.mpesaReceiptNumber,
          });
        } catch (error: any) {
          this.logger.error(`Confirmed payment projection retry failed: ${error?.message}`);
        }
      }

      return { ResultCode: 0, ResultDesc: 'Already processed' };
    }

    // STEP 3: Store callback payload and calculate timing metrics
    transaction.callbackPayload = payload;
    transaction.callbackReceivedAt = callbackReceivedAt;
    transaction.callbackReceived = true;
    transaction.mpesaResultCode = ResultCode;
    transaction.mpesaResultDesc = ResultDesc;

    // Calculate timing metrics
    if (transaction.stkPushSentAt) {
      transaction.responseTimeMs =
        callbackReceivedAt.getTime() - transaction.stkPushSentAt.getTime();

      // Estimate user input time (response time minus ~5s for M-Pesa processing)
      const estimatedProcessingTime = 5000; // 5 seconds for M-Pesa internal processing
      transaction.userInputTimeMs = Math.max(
        0,
        transaction.responseTimeMs - estimatedProcessingTime,
      );
    }

    if (transaction.createdAt) {
      transaction.totalTimeMs =
        callbackReceivedAt.getTime() - transaction.createdAt.getTime();
    }

    // STEP 4: Process based on result code
    if (ResultCode === 0) {
      // SUCCESS CLAIM from the callback payload.
      //
      // CASHIER-P0 F-08: the M-Pesa STK callback endpoint is public and the
      // Daraja STK callback carries NO cryptographic signature — the
      // controller comment claiming "signature validation in the service"
      // was never implemented. An untrusted callback must therefore never,
      // by itself, mark money as received. Before any local state is
      // mutated we:
      //   1. correlate the claimed amount with the initiated transaction,
      //   2. verify the outcome with the provider (STK status query using
      //      the SHOP's own credentials — server-to-server, trusted).
      // Only a provider-confirmed success completes the transaction. If the
      // provider cannot be reached or is still deciding, the transaction
      // stays unresolved and the existing reconciliation loop
      // (mpesa-reconciliation.service, every 5 min) settles it later.
      const metadata = parseCallbackMetadata(CallbackMetadata?.Item);

      const claimedAmount = metadata.amount;
      if (
        typeof claimedAmount === 'number' &&
        Math.abs(claimedAmount - transaction.amount) > 1
      ) {
        this.logger.error(
          `M-Pesa callback amount mismatch for transaction ${transaction._id}: claimed ${claimedAmount}, initiated ${transaction.amount} — NOT completing; manual reconciliation required`,
        );
        transaction.previousStatus = transaction.status;
        transaction.errorCategory = 'amount_mismatch';
        transaction.callbackPayload = payload;
        transaction.callbackReceivedAt = callbackReceivedAt;
        transaction.callbackReceived = true;
        await transaction.save();
        return { ResultCode: 0, ResultDesc: 'Callback received' };
      }

      let providerVerified = false;
      let providerFailed = false;
      try {
        const verification = await this.mpesaMultiTenantService.querySTKStatus(
          transaction.shopId.toString(),
          CheckoutRequestID,
          { converge: false },
        );
        if (verification.status === 'COMPLETED' && verification.success) {
          providerVerified = true;
        } else if (verification.status === 'FAILED') {
          providerFailed = true;
        }
      } catch (verificationError: any) {
        this.logger.error(
          `M-Pesa callback verification query failed for ${transaction._id}: ${verificationError?.message} — transaction left unresolved for reconciliation`,
        );
      }

      if (providerFailed) {
        // Provider says the payment did NOT happen — the callback claim is
        // false (forged or stale). Mark failed and release the order intent.
        transaction.previousStatus = transaction.status;
        transaction.status = MpesaTransactionStatus.FAILED;
        transaction.lastError =
          'Callback claimed success but provider query reported failure';
        transaction.errorCategory = 'callback_verification_failed';
        transaction.callbackPayload = payload;
        transaction.callbackReceivedAt = callbackReceivedAt;
        transaction.callbackReceived = true;
        await transaction.save();

        if (transaction.orderId) {
          try {
            await this.orderPaymentAuthority.markIntentFailed(
              transaction.shopId.toString(),
              transaction.orderId.toString(),
              'mpesa',
            );
          } catch (error: any) {
            this.logger.error(
              `Failed to release order intent for ${transaction.orderId}: ${error?.message}`,
            );
          }
        }
        this.logger.warn(
          `M-Pesa callback for ${transaction._id} REJECTED by provider verification — marked failed`,
        );
        return { ResultCode: 0, ResultDesc: 'Callback received' };
      }

      if (!providerVerified) {
        // Unverified success claim (provider unreachable / still pending).
        // Keep the transaction unresolved: no completion, no convergence,
        // no receipt. The reconciliation loop or a later callback settles it.
        transaction.previousStatus = transaction.status;
        transaction.errorCategory = 'callback_unverified';
        transaction.callbackPayload = payload;
        transaction.callbackReceivedAt = callbackReceivedAt;
        transaction.callbackReceived = true;
        await transaction.save();

        this.logger.warn(
          `M-Pesa callback for transaction ${transaction._id} claimed success but provider verification did not confirm — transaction left PENDING for reconciliation`,
        );
        return { ResultCode: 0, ResultDesc: 'Callback received' };
      }

      // Provider-confirmed success — the original completion flow.
      transaction.previousStatus = transaction.status;
      transaction.status = MpesaTransactionStatus.COMPLETED;
      transaction.mpesaReceiptNumber = metadata.mpesaReceiptNumber;
      transaction.completedAt = callbackReceivedAt;

      await transaction.save();

      this.logger.log(
        `M-Pesa payment successful (provider-verified) for transaction ${transaction._id}, receipt: ${metadata.mpesaReceiptNumber}, responseTime: ${transaction.responseTimeMs}ms`,
      );

      // STEP 5: Create payment transaction record
      try {
        await this.paymentTransactionService.createTransaction({
          shopId: transaction.shopId.toString(),
          orderId: transaction.orderId.toString(),
          orderNumber: transaction.orderNumber,
          cashierId: transaction.cashierId.toString(),
          cashierName: transaction.cashierName,
          branchId: transaction.branchId?.toString(),
          paymentMethod: 'mpesa',
          amount: transaction.amount,
          status: 'completed',
          customerName: transaction.customerName,
          customerPhone: transaction.phoneNumber,
          mpesaReceiptNumber: metadata.mpesaReceiptNumber,
          mpesaTransactionId: CheckoutRequestID,
          referenceNumber: metadata.mpesaReceiptNumber,
        });

        this.logger.log(
          `Payment transaction created for M-Pesa transaction ${transaction._id}`,
        );
      } catch (error: any) {
        this.logger.error(
          `Failed to create payment transaction for ${transaction._id}: ${error.message}`,
        );
        // Don't fail the callback - transaction is already marked complete
      }

      // TODO: Update order payment status
      // TODO: Emit WebSocket event for real-time UI update
    } else if (!isTerminalMpesaResultCode(ResultCode)) {
      // AMBIGUOUS OUTCOME (P0-10D): DS_TIMEOUT (1037), system busy, and
      // unknown codes mean the STK request may still settle — the
      // transaction stays unresolved so the order's pending external intent
      // keeps blocking void and blocks a second STK push. Reconciliation /
      // status query resolves it to a terminal state later.
      transaction.previousStatus = transaction.status;
      transaction.errorCategory = this.categorizeError(ResultCode);
      await transaction.save();

      this.logger.warn(
        `M-Pesa callback for transaction ${transaction._id} reported ambiguous resultCode ${ResultCode} (${ResultDesc}) — transaction kept unresolved`,
      );
    } else {
      // TERMINAL FAILURE CLAIM.
      //
      // CASHIER-P0 GATE1: a failure claim is as untrusted as a success
      // claim — a forged "cancelled" callback must not prematurely fail a
      // legitimate payment (the customer may still be completing it; the
      // real success callback would then hit the already-terminal guard and
      // the money→order binding would be lost). Verify with the provider:
      //   - provider confirms failure  → FAILED + release intent;
      //   - provider says COMPLETED    → provider truth wins, complete;
      //   - provider unreachable/pending → stay PENDING for reconciliation.
      let providerOutcome: 'FAILED' | 'COMPLETED' | 'UNRESOLVED' = 'UNRESOLVED';
      try {
        const verification = await this.mpesaMultiTenantService.querySTKStatus(
          transaction.shopId.toString(),
          CheckoutRequestID,
          { converge: false },
        );
        if (verification.status === 'FAILED') providerOutcome = 'FAILED';
        else if (verification.status === 'COMPLETED' && verification.success)
          providerOutcome = 'COMPLETED';
      } catch (verificationError: any) {
        this.logger.error(
          `M-Pesa failure-claim verification query failed for ${transaction._id}: ${verificationError?.message} — transaction left unresolved for reconciliation`,
        );
      }

      if (providerOutcome === 'UNRESOLVED') {
        transaction.previousStatus = transaction.status;
        transaction.errorCategory = 'failure_claim_unverified';
        transaction.callbackPayload = payload;
        transaction.callbackReceivedAt = callbackReceivedAt;
        transaction.callbackReceived = true;
        await transaction.save();

        this.logger.warn(
          `M-Pesa callback for transaction ${transaction._id} claimed failure (${ResultCode}) but provider verification did not confirm — transaction left PENDING for reconciliation`,
        );
        return { ResultCode: 0, ResultDesc: 'Callback received' };
      }

      if (providerOutcome === 'COMPLETED') {
        // The provider says money moved — the failure claim was forged or
        // stale. Complete exactly like a verified success (the provider
        // query path may have already converged — createTransaction dedups
        // on the CRX id).
        const metadata = parseCallbackMetadata(CallbackMetadata?.Item);
        transaction.previousStatus = transaction.status;
        transaction.status = MpesaTransactionStatus.COMPLETED;
        transaction.mpesaReceiptNumber = metadata.mpesaReceiptNumber;
        transaction.completedAt = callbackReceivedAt;
        transaction.callbackPayload = payload;
        transaction.callbackReceivedAt = callbackReceivedAt;
        transaction.callbackReceived = true;
        await transaction.save();

        this.logger.warn(
          `M-Pesa failure claim for ${transaction._id} OVERRULED by provider verification — payment completed`,
        );

        try {
          await this.paymentTransactionService.createTransaction({
            shopId: transaction.shopId.toString(),
            orderId: transaction.orderId.toString(),
            orderNumber: transaction.orderNumber,
            cashierId: transaction.cashierId.toString(),
            cashierName: transaction.cashierName,
            branchId: transaction.branchId?.toString(),
            paymentMethod: 'mpesa',
            amount: transaction.amount,
            status: 'completed',
            customerName: transaction.customerName,
            customerPhone: transaction.phoneNumber,
            mpesaReceiptNumber: metadata.mpesaReceiptNumber,
            mpesaTransactionId: CheckoutRequestID,
            referenceNumber: metadata.mpesaReceiptNumber,
          });
        } catch (error: any) {
          this.logger.error(
            `Failed to create payment transaction for ${transaction._id}: ${error.message}`,
          );
        }
        return { ResultCode: 0, ResultDesc: 'Callback received' };
      }

      // Provider-confirmed terminal failure — the original failure flow.
      transaction.previousStatus = transaction.status;
      transaction.status = MpesaTransactionStatus.FAILED;
      transaction.lastError = getMpesaErrorMessage(ResultCode);

      // Categorize error for analytics
      const errorCategory = this.categorizeError(ResultCode);
      transaction.errorCategory = errorCategory;

      await transaction.save();

      // Release the order's unresolved intent to terminal failure — the order
      // becomes voidable and a genuinely new initiation may retry.
      if (transaction.orderId) {
        try {
          await this.orderPaymentAuthority.markIntentFailed(
            transaction.shopId.toString(),
            transaction.orderId.toString(),
            'mpesa',
          );
        } catch (error: any) {
          this.logger.error(
            `Failed to release order intent for ${transaction.orderId}: ${error?.message}`,
          );
        }
      }

      this.logger.warn(
        `M-Pesa payment failed for transaction ${transaction._id}: ${ResultDesc} (category: ${errorCategory})`,
      );
    }

    return { ResultCode: 0, ResultDesc: 'Callback processed successfully' };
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

    // Check if expired
    if (
      transaction.status === MpesaTransactionStatus.PENDING &&
      new Date() > transaction.expiresAt
    ) {
      transaction.previousStatus = transaction.status;
      transaction.status = MpesaTransactionStatus.EXPIRED;
      await transaction.save();
    }

    const timeRemaining = Math.max(
      0,
      Math.floor((transaction.expiresAt.getTime() - Date.now()) / 1000),
    );

    return {
      transactionId: transaction._id.toString(),
      orderId: transaction.orderId.toString(),
      orderNumber: transaction.orderNumber,
      status: transaction.status,
      amount: transaction.amount,
      phoneNumber: maskPhoneNumber(transaction.phoneNumber),
      mpesaReceiptNumber: transaction.mpesaReceiptNumber,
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

    transaction.previousStatus = transaction.status;
    transaction.status = MpesaTransactionStatus.EXPIRED;
    transaction.lastError = 'Cancelled by user';
    await transaction.save();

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
