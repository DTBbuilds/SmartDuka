import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosInstance } from 'axios';
export interface DarajaConfig {
  consumerKey: string;
  consumerSecret: string;
  shortCode: string;
  passKey: string;
  environment: 'sandbox' | 'production';
}

export interface StkPushRequest {
  phoneNumber: string;
  amount: number;
  accountReference: string;
  transactionDesc: string;
  callbackUrl: string;
}

export interface StkPushResponse {
  MerchantRequestID: string;
  CheckoutRequestID: string;
  ResponseCode: string;
  ResponseDescription: string;
  CustomerMessage: string;
}

export interface MpesaTransaction {
  _id?: string;
  merchantRequestId: string;
  checkoutRequestId: string;
  phoneNumber: string;
  amount: number;
  accountReference: string;
  status: 'pending' | 'completed' | 'failed';
  mpesaReceiptNumber?: string;
  resultCode?: number;
  resultDesc?: string;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class DarajaService {
  private readonly logger = new Logger(DarajaService.name);
  private client: AxiosInstance;
  private config: DarajaConfig;
  private accessToken: string = '';
  private tokenExpiry: number = 0;

  constructor(private configService: ConfigService) {
    this.config = {
      consumerKey: this.configService.get('MPESA_CONSUMER_KEY', ''),
      consumerSecret: this.configService.get('MPESA_CONSUMER_SECRET', ''),
      shortCode: this.configService.get('MPESA_SHORTCODE', '174379'),
      passKey: this.configService.get('MPESA_PASSKEY', ''),
      environment: this.configService.get('MPESA_ENV', 'sandbox') as 'sandbox' | 'production',
    };

    this.client = axios.create({
      baseURL: this.getBaseUrl(),
      timeout: 30000,
    });
  }

  private getBaseUrl(): string {
    return this.config.environment === 'production'
      ? 'https://api.safaricom.co.ke'
      : 'https://sandbox.safaricom.co.ke';
  }

  private async getAccessToken(): Promise<string> {
    // Return cached token if still valid
    if (this.accessToken && Date.now() < this.tokenExpiry) {
      return this.accessToken;
    }

    try {
      const auth = Buffer.from(
        `${this.config.consumerKey}:${this.config.consumerSecret}`,
      ).toString('base64');

      const response = await axios.get(
        `${this.getBaseUrl()}/oauth/v1/generate?grant_type=client_credentials`,
        {
          headers: {
            Authorization: `Basic ${auth}`,
          },
        },
      );

      this.accessToken = response.data.access_token;
      // Token expires in 3600 seconds, refresh after 3500 seconds
      this.tokenExpiry = Date.now() + 3500 * 1000;

      return this.accessToken;
    } catch (error: any) {
      this.logger.error('Failed to get access token');
      throw new Error('Failed to authenticate with M-Pesa');
    }
  }

  // Merchant STK initiation and queries are intentionally absent. Only
  // MpesaMultiTenantService may dispatch a reserved merchant payment.
  async reverseTransaction(
    receiptNumber: string,
    amount: number,
    reason: string,
  ): Promise<{ reversalId: string; status: string }> {
    try {
      const accessToken = await this.getAccessToken();

      const payload = {
        Initiator: 'testapi',
        SecurityCredential: 'test', // In production, this should be encrypted
        CommandID: 'TransactionReversal',
        TransactionID: receiptNumber,
        Amount: Math.round(amount),
        ReceiverParty: this.config.shortCode,
        RecieverIdentifierType: '4',
        ResultURL: process.env.MPESA_RESULT_URL || 'https://your-domain.com/payments/reversal-result',
        QueueTimeOutURL: process.env.MPESA_TIMEOUT_URL || 'https://your-domain.com/payments/reversal-timeout',
        Remarks: reason,
      };

      const response = await this.client.post(
        '/mpesa/reversal/v1/submit',
        payload,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        },
      );

      this.logger.log(`Transaction reversal initiated: ${receiptNumber}`);

      return {
        reversalId: response.data.ConversationID || '',
        status: response.data.ResponseCode === '0' ? 'pending' : 'failed',
      };
    } catch (error: any) {
      this.logger.error('Transaction reversal failed', error?.response?.data || error?.message);
      throw new Error(
        error?.response?.data?.errorMessage ||
          error?.message ||
          'Failed to reverse transaction',
      );
    }
  }

}
