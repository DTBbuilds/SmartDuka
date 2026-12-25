import { ConflictException, Injectable, Logger, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InitiateStkDto } from './dto/initiate-stk.dto';
import { DarajaService } from './daraja.service';
import { MpesaMultiTenantService } from './services/mpesa-multi-tenant.service';
import { OrderPaymentAuthorityService } from './services/order-payment-authority.service';
import {
  mpesaInitiationBlockedForShop,
  MPESA_PAUSE_MESSAGE,
} from './mpesa-pause';

export type StkResponse = {
  requestId: string;
  responseCode: string;
  responseDescription: string;
  customerMessage: string;
};

export type CallbackPayload = {
  Body: {
    stkCallback: {
      MerchantRequestID: string;
      CheckoutRequestID: string;
      ResultCode: number;
      ResultDesc: string;
      CallbackMetadata?: {
        Item: Array<{ Name: string; Value: string | number }>;
      };
    };
  };
};

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private darajaService: DarajaService,
    private readonly orderPaymentAuthority: OrderPaymentAuthorityService,
    private readonly configService: ConfigService,
    private readonly merchantMpesa: MpesaMultiTenantService,
  ) {}

  async initiateStkPush(
    shopId: string,
    dto: InitiateStkDto,
    cashierId: string,
    cashierName?: string,
  ): Promise<StkResponse> {
    // MPESA-P0 CONVERGENCE1: platform-level kill switch — the legacy
    // initiation surface honors the same pause as the primary paths.
    // MPESA-CANARY-GATE1: merchant-isolated pause — the platform-wide
    // fail-closed pause holds for every shop except explicitly allowlisted
    // canary shops; an EMERGENCY hard pause ('true') takes precedence over
    // the allowlist. Merchant identity = server-side shopId only.
    if (mpesaInitiationBlockedForShop(this.configService, shopId)) {
      throw new BadRequestException(MPESA_PAUSE_MESSAGE);
    }

    // P0-10C/D: ORDER AUTHORITY — resolve the order by {dto.orderId,
    // authenticated shopId}, reject void/voiding/non-payable orders, and
    // atomically claim the pending M-Pesa allocation BEFORE the provider
    // call (void interlock). Amount and account reference are derived from
    // the order — the client-supplied values are never charged/trusted.
    const claim = await this.orderPaymentAuthority.claimExternalPaymentIntent(
      shopId,
      dto.orderId,
      'mpesa',
      { expectedAmount: dto.amount, amountUnit: 'major' },
    );

    if (!claim.claimed) {
      // An earlier initiation is still unresolved — NEVER send a second STK
      // push. The caller must query the existing attempt's status.
      throw new ConflictException(
        'An M-Pesa payment is already awaiting settlement for this order. Check its status instead of retrying.',
      );
    }

    try {
      const result = await this.merchantMpesa.initiateSTKPush({
        shopId,
        phoneNumber: dto.phoneNumber,
        amount: claim.amount,
        orderId: dto.orderId,
        orderNumber: claim.orderNumber,
        description: dto.transactionDesc,
        cashierId,
        cashierName,
      });

      if (result.unresolved) {
        throw new ConflictException('M-Pesa initiation is unresolved. Check payment before retrying.');
      }

      if (!result.success) {
        await this.orderPaymentAuthority.markIntentFailed(shopId, dto.orderId, 'mpesa');
      }

      return {
        requestId: result.merchantRequestId || '',
        responseCode: result.responseCode || (result.success ? '0' : 'FAILED'),
        responseDescription: result.responseDescription || result.error || '',
        customerMessage: result.success ? 'Check your phone for the M-Pesa prompt.' : result.error || '',
      };
    } catch (error: any) {
      // Ambiguous (network/timeout — request may have reached Daraja):
      // retain the unresolved intent; void stays blocked, no second push.
      if (error instanceof BadRequestException) {
        await this.orderPaymentAuthority.markIntentFailed(shopId, dto.orderId, 'mpesa');
      }
      this.logger.warn('Legacy merchant M-Pesa initiation did not complete');
      throw error;
    }
  }

  async handleCallback(
    payload: CallbackPayload,
  ): Promise<{ ResultCode: number; ResultDesc: string }> {
    try {
      const { stkCallback } = payload.Body;
      const {
        ResultCode,
        CheckoutRequestID,
        MerchantRequestID,
        ResultDesc,
        CallbackMetadata,
      } = stkCallback;

      if (ResultCode === 0) {
        // Payment successful - extract amount and phone from CallbackMetadata
        let amount = 0;
        let mpesaReceiptNumber = '';

        if (CallbackMetadata?.Item) {
          const items = CallbackMetadata.Item;
          const amountItem = items.find((item) => item.Name === 'Amount');
          const receiptItem = items.find(
            (item) => item.Name === 'MpesaReceiptNumber',
          );
          const phoneItem = items.find((item) => item.Name === 'PhoneNumber');

          if (amountItem) amount = Number(amountItem.Value);
          if (receiptItem) mpesaReceiptNumber = String(receiptItem.Value);
        }

        this.logger.log(
          `Payment successful for checkout: ${CheckoutRequestID}, amount: ${amount}, receipt: ${mpesaReceiptNumber}`,
        );

        // TODO: Update Order with payment record
        // await this.ordersService.recordPayment(CheckoutRequestID, {
        //   mpesaReceiptNumber,
        //   amount,
        //   status: 'completed',
        // });

        return { ResultCode: 0, ResultDesc: 'Callback received successfully' };
      } else {
        // Payment failed or cancelled
        this.logger.warn(
          `Payment failed for checkout: ${CheckoutRequestID}, code: ${ResultCode}, desc: ${ResultDesc}`,
        );

        // TODO: Update Order payment status to failed
        // await this.ordersService.recordPayment(CheckoutRequestID, {
        //   status: 'failed',
        //   resultCode: ResultCode,
        //   resultDesc: ResultDesc,
        // });

        return { ResultCode: 0, ResultDesc: 'Callback received successfully' };
      }
    } catch (error: any) {
      this.logger.error('Callback processing failed', error?.message);
      // Always return success to M-Pesa to prevent retries
      return { ResultCode: 0, ResultDesc: 'Callback received' };
    }
  }

  async queryStkStatus(checkoutRequestId: string, merchantRequestId: string) {
    return this.darajaService.queryStkStatus(
      checkoutRequestId,
      merchantRequestId,
    );
  }
}
