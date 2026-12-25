import { createHash, randomUUID } from 'crypto';
import { Injectable, BadRequestException, ConflictException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { ConfigService } from '@nestjs/config';
import { Shop, ShopDocument } from '../../shops/schemas/shop.schema';
import {
  MpesaTransaction,
  MpesaTransactionDocument,
  MpesaTransactionStatus,
  isTerminalMpesaResultCode,
} from '../schemas/mpesa-transaction.schema';
import { MpesaEncryptionService } from './mpesa-encryption.service';
import { PaymentTransactionService } from './payment-transaction.service';
import {
  mpesaInitiationBlockedForShop,
  MPESA_PAUSE_MESSAGE,
} from '../mpesa-pause';
import { OrderPaymentAuthorityService } from './order-payment-authority.service';
import {
  generateIdempotencyKey,
  getMpesaErrorMessage,
  parseCallbackMetadata,
} from '../dto/mpesa.dto';

/**
 * Multi-Tenant M-Pesa Service
 *
 * Handles M-Pesa STK Push for multiple shops, each with their own:
 * - Paybill or Till number
 * - Consumer Key & Secret
 * - Passkey
 *
 * Architecture:
 * 1. Shop-specific credentials: Each shop can configure their own M-Pesa account
 * 2. No platform fallback for shop checkout
 * 3. Account Reference: Contains shopId for transaction routing
 *
 * Security:
 * - All sensitive credentials are encrypted at rest using AES-256-GCM
 * - Credentials are decrypted only when needed for API calls
 * - Each shop's credentials are isolated from other shops
 */
@Injectable()
export class MpesaMultiTenantService {
  private readonly logger = new Logger(MpesaMultiTenantService.name);
  private readonly baseUrl: string;
  private tokenCache = new Map<string, { token: string; expiresAt: number }>();

  constructor(
    @InjectModel(Shop.name) private readonly shopModel: Model<ShopDocument>,
    @InjectModel(MpesaTransaction.name)
    private readonly transactionModel: Model<MpesaTransactionDocument>,
    private readonly configService: ConfigService,
    private readonly encryptionService: MpesaEncryptionService,
    private readonly paymentTransactionService: PaymentTransactionService,
    private readonly orderPaymentAuthority: OrderPaymentAuthorityService,
  ) {
    // Use sandbox for development, production URL for live
    const environment = this.configService.get<string>('MPESA_ENV', 'sandbox');
    this.baseUrl =
      environment === 'production'
        ? 'https://api.safaricom.co.ke'
        : 'https://sandbox.safaricom.co.ke';
  }

  /**
   * Get M-Pesa credentials for a shop
   * NO FALLBACK - Each shop MUST configure their own M-Pesa credentials
   * Decrypts encrypted credentials before returning
   */
  async getShopMpesaConfig(shopId: string, purpose: 'checkout' | 'settlement' = 'checkout'): Promise<{
    shortCode: string;
    type: 'paybill' | 'till';
    consumerKey: string;
    consumerSecret: string;
    passkey: string;
    callbackUrl: string;
    accountPrefix?: string;
    routingRevision?: string;
    isConfigured: boolean;
    isVerified: boolean;
  }> {
    const shop = await this.shopModel.findById(shopId).exec();

    if (!shop) {
      throw new BadRequestException('Shop not found');
    }

    // Check if shop has their own M-Pesa configuration
    const hasConfig = !!(
      (purpose === 'settlement' || shop.mpesaConfig?.enabled) &&
      shop.mpesaConfig?.shortCode &&
      shop.mpesaConfig?.consumerKey &&
      shop.mpesaConfig?.consumerSecret &&
      shop.mpesaConfig?.passkey
    );

    if (!hasConfig) {
      this.logger.warn(`Shop ${shopId} has not configured M-Pesa credentials`);
      return {
        shortCode: '',
        type: 'paybill',
        consumerKey: '',
        consumerSecret: '',
        passkey: '',
        callbackUrl: this.getDefaultCallbackUrl(),
        isConfigured: false,
        isVerified: false,
      };
    }

    if (purpose === 'checkout' && this.configService.get('MPESA_ENV') === 'production') {
      const stored = shop.mpesaConfig!;
      if (stored.credentialBindingVersion !== 1 || !stored.routingRevision) throw new BadRequestException('Merchant credentials require secure replacement.');
      if (stored.verifiedEnvironment !== 'production') throw new BadRequestException('Re-verify merchant API credentials in the production environment.');
      if (!stored.consumerKeyIv || !stored.consumerKeyTag ||
          !stored.consumerSecretIv || !stored.consumerSecretTag ||
          !stored.passkeyIv || !stored.passkeyTag) {
        throw new BadRequestException('Re-save all M-Pesa credentials securely before accepting live payments.');
      }
    }

    // Decrypt credentials
    const decryptedConfig = this.encryptionService.decryptShopCredentials(shopId, shop.mpesaConfig!, purpose === 'settlement' || this.configService.get('MPESA_ENV') !== 'production');

    this.logger.log(`Using shop-specific M-Pesa config for shop ${shopId}`);

    return {
      shortCode: shop.mpesaConfig!.shortCode!,
      type: shop.mpesaConfig!.type || 'paybill',
      consumerKey: decryptedConfig.consumerKey || '',
      consumerSecret: decryptedConfig.consumerSecret || '',
      passkey: decryptedConfig.passkey || '',
      callbackUrl:
        shop.mpesaConfig!.callbackUrl || this.getDefaultCallbackUrl(),
      accountPrefix: shop.mpesaConfig!.accountPrefix,
      routingRevision: shop.mpesaConfig!.routingRevision,
      isConfigured: true,
      isVerified: shop.mpesaConfig!.verificationStatus === 'verified',
    };
  }

  /**
   * Check if a shop has M-Pesa configured and verified
   */
  async getMpesaConfigStatus(shopId: string): Promise<{
    isConfigured: boolean;
    isVerified: boolean;
    isEnabled: boolean;
    shortCode?: string;
    accountPrefix?: string;
    type?: 'paybill' | 'till';
    verificationStatus?: 'pending' | 'verified' | 'failed';
    lastTestedAt?: Date;
    message: string;
    canInitiate?: boolean;
    platformPaused?: boolean;
    environment?: 'sandbox' | 'production';
    credentialStorageReady?: boolean;
    encryptedCredentials?: boolean;
  }> {
    // Handle missing shopId gracefully - return unconfigured status instead of error
    if (!shopId) {
      this.logger.warn('getMpesaConfigStatus called without shopId');
      return {
        isConfigured: false,
        isVerified: false,
        isEnabled: false,
        message: 'No shop context available. Please log in again.',
      };
    }

    // Validate ObjectId format to prevent CastError
    if (!shopId.match(/^[0-9a-fA-F]{24}$/)) {
      this.logger.warn(
        `getMpesaConfigStatus called with invalid shopId format: ${shopId}`,
      );
      return {
        isConfigured: false,
        isVerified: false,
        isEnabled: false,
        message: 'Invalid shop identifier. Please log in again.',
      };
    }

    const shop = await this.shopModel.findById(shopId).exec();

    if (!shop) {
      // Return unconfigured status instead of throwing error
      this.logger.warn(`Shop not found for getMpesaConfigStatus: ${shopId}`);
      return {
        isConfigured: false,
        isVerified: false,
        isEnabled: false,
        message: 'Shop not found. Please contact support if this persists.',
      };
    }

    const mpesaConfig = shop.mpesaConfig;

    // Check configuration completeness
    const hasCredentials = !!(
      mpesaConfig?.shortCode &&
      mpesaConfig?.consumerKey &&
      mpesaConfig?.consumerSecret &&
      mpesaConfig?.passkey
    );

    const isEnabled = mpesaConfig?.enabled === true;
    const isVerified = mpesaConfig?.verificationStatus === 'verified';

    let message = '';
    if (!hasCredentials) {
      message =
        'M-Pesa not configured. Please add your Paybill/Till credentials to accept mobile payments.';
    } else if (!isEnabled) {
      message =
        'M-Pesa credentials saved but not enabled. Enable M-Pesa in settings to accept payments.';
    } else if (!isVerified) {
      message =
        'M-Pesa credentials pending verification. Please verify your credentials.';
    } else {
      message = 'Shop configuration and API credentials are present. Live settlement is not verified by this check.';
    }

    const environment = this.configService.get('MPESA_ENV') === 'production' ? 'production' : 'sandbox';
    const platformPaused = mpesaInitiationBlockedForShop(this.configService, shopId);
    const credentialStorageReady = this.encryptionService.isEncryptionEnabled();
    const encryptedCredentials = !!(mpesaConfig?.consumerKeyIv && mpesaConfig.consumerKeyTag && mpesaConfig.consumerSecretIv && mpesaConfig.consumerSecretTag && mpesaConfig.passkeyIv && mpesaConfig.passkeyTag);
    const verifiedForEnvironment = isVerified && mpesaConfig?.verifiedEnvironment === environment;
    const boundCredentials = mpesaConfig?.credentialBindingVersion === 1 && !!mpesaConfig.routingRevision;
    let credentialsUsable = false;
    if (hasCredentials && boundCredentials && credentialStorageReady && encryptedCredentials && mpesaConfig) {
      try { this.encryptionService.decryptShopCredentials(shopId, mpesaConfig); credentialsUsable = true; } catch { /* invalid storage or binding; fail closed */ }
    }
    const canInitiate = hasCredentials && credentialsUsable && boundCredentials && isEnabled && verifiedForEnvironment && !platformPaused && credentialStorageReady && encryptedCredentials && environment === 'production' && shop.currency === 'KES';
    if (shop.currency !== 'KES') message = 'M-Pesa checkout is available for KES shops only.';
    else if (platformPaused) message = MPESA_PAUSE_MESSAGE;
    else if (environment !== 'production') message = 'M-Pesa is in sandbox mode. Real customer payments are unavailable.';
    else if (!credentialStorageReady) message = 'Secure credential storage is unavailable. Contact SmartDuka support.';
    else if (hasCredentials && (!encryptedCredentials || !boundCredentials || !credentialsUsable)) message = 'Saved credentials require secure replacement by the shop owner.';
    else if (isVerified && !verifiedForEnvironment) message = 'Merchant API verification is required for the current provider environment.';
    return {
      canInitiate, platformPaused, environment, credentialStorageReady, encryptedCredentials,
      isConfigured: hasCredentials,
      isVerified,
      isEnabled,
      shortCode: mpesaConfig?.shortCode,
      accountPrefix: mpesaConfig?.accountPrefix,
      type: mpesaConfig?.type,
      verificationStatus: mpesaConfig?.verificationStatus,
      lastTestedAt: mpesaConfig?.lastTestedAt,
      message,
    };
  }

  /**
   * Get all shops that don't have M-Pesa configured (for admin reminders)
   */
  async getShopsWithoutMpesaConfig(): Promise<
    { shopId: string; shopName: string; email: string; createdAt: Date }[]
  > {
    const shops = await this.shopModel
      .find({
        status: 'active',
        $or: [
          { 'mpesaConfig.enabled': { $ne: true } },
          { 'mpesaConfig.shortCode': { $exists: false } },
          { 'mpesaConfig.consumerKey': { $exists: false } },
          { 'mpesaConfig.verificationStatus': { $ne: 'verified' } },
        ],
      })
      .select('_id name email createdAt')
      .lean()
      .exec();

    return shops.map((shop) => ({
      shopId: shop._id.toString(),
      shopName: shop.name,
      email: shop.email,
      createdAt: (shop as any).createdAt,
    }));
  }

  /**
   * Get OAuth token for M-Pesa API
   * Caches tokens per credential set to avoid unnecessary API calls
   */
  async getAccessToken(
    consumerKey: string,
    consumerSecret: string,
    useCache = true,
  ): Promise<string> {
    const cacheKey = createHash('sha256').update(JSON.stringify([consumerKey, consumerSecret])).digest('hex');
    for (const [key, entry] of this.tokenCache) if (entry.expiresAt <= Date.now()) this.tokenCache.delete(key);
    if (this.tokenCache.size >= 1000 && !this.tokenCache.has(cacheKey)) this.tokenCache.clear();
    const cached = this.tokenCache.get(cacheKey);

    // Return cached token if still valid (with 60s buffer)
    if (useCache && cached && cached.expiresAt > Date.now() + 60000) {
      return cached.token;
    }

    try {
      const auth = Buffer.from(`${consumerKey}:${consumerSecret}`).toString(
        'base64',
      );
      const response = await fetch(
        `${this.baseUrl}/oauth/v1/generate?grant_type=client_credentials`,
        {
          method: 'GET',
          signal: AbortSignal.timeout(10000),
          headers: {
            Authorization: `Basic ${auth}`,
          },
        },
      );

      if (!response.ok) {
        throw new Error(`OAuth failed: ${response.status}`);
      }

      const data = await response.json();
      const token = data.access_token;
      if (typeof token !== 'string' || !token.trim()) {
        throw new Error('Missing OAuth access token');
      }
      const expiresIn = parseInt(data.expires_in || '3599', 10);

      // Cache the token
      this.tokenCache.set(cacheKey, {
        token,
        expiresAt: Date.now() + expiresIn * 1000,
      });

      return token;
    } catch {
      this.logger.warn('M-Pesa API authentication failed');
      throw new BadRequestException('Failed to authenticate with M-Pesa');
    }
  }

  /**
   * Initiate STK Push for a shop
   * REQUIRES shop-specific credentials - no fallback to platform credentials
   */
  async initiateSTKPush(params: {
    shopId: string;
    phoneNumber: string;
    amount: number;
    orderId: string;
    orderNumber: string;
    description?: string;
    cashierId?: string;
    cashierName?: string;
    retryCount?: number;
    maxRetries?: number;
  }): Promise<{
    success: boolean;
    checkoutRequestId?: string;
    merchantRequestId?: string;
    expiresAt?: Date;
    unresolved?: boolean;
    responseCode?: string;
    responseDescription?: string;
    transactionId?: string;
    error?: string;
  }> {
    const { shopId, phoneNumber, amount, orderId, orderNumber, description } =
      params;

    // MPESA-P0 CONVERGENCE1: platform-level kill switch. When set, no new STK
    // push is sent (existing pending payments keep settling via callback and
    // reconciliation — they are never cancelled silently). Used to pause
    // initiation while payment convergence is being repaired/verified.
    // MPESA-CANARY-GATE1: merchant-isolated pause — the platform-wide
    // fail-closed pause holds for every shop except explicitly allowlisted
    // canary shops; an EMERGENCY hard pause ('true') takes precedence over
    // the allowlist. Merchant identity = server-side shopId only.
    if (mpesaInitiationBlockedForShop(this.configService, params.shopId)) {
      throw new BadRequestException(MPESA_PAUSE_MESSAGE);
    }

    // Get shop's M-Pesa configuration
    const config = await this.getShopMpesaConfig(shopId);

    // Strict check - shop MUST have their own M-Pesa configured
    if (!config.isConfigured) {
      throw new BadRequestException(
        'M-Pesa is not configured for this shop. Please configure your Paybill/Till number in Settings → M-Pesa to accept mobile payments.',
      );
    }

    if (!config.isVerified) {
      throw new BadRequestException(
        'M-Pesa credentials are not verified. Please verify your credentials in Settings → M-Pesa before accepting payments.',
      );
    }

    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 150_000) {
      throw new BadRequestException('M-Pesa checkout requires a whole KES amount from 1 to 150,000. No payment was sent.');
    }

    // Format phone number (ensure it starts with 254)
    const formattedPhone = this.formatPhoneNumber(phoneNumber);
    if (!/^254[17]\d{8}$/.test(formattedPhone)) {
      throw new BadRequestException('Use a valid Kenyan mobile number. No payment was sent.');
    }

    // Generate timestamp
    const timestamp = this.generateTimestamp();

    // Generate password (Base64 of ShortCode + Passkey + Timestamp)
    const password = Buffer.from(
      `${config.shortCode}${config.passkey}${timestamp}`,
    ).toString('base64');

    // Build account reference using shop's prefix or order number
    const accountReference =
      `${config.accountPrefix || ''}${orderNumber}`.slice(0, 12);

    // OAuth runs before dispatch. Failure here cannot create a charge.
    const accessToken = await this.getAccessToken(
      config.consumerKey,
      config.consumerSecret,
    );
    // Persist the owned attempt before dispatch. A lost response is still
    // visible to operators even if Daraja did not return a checkout reference.
    const transaction = new this.transactionModel({
      shopId: new Types.ObjectId(shopId),
      orderId: new Types.ObjectId(orderId),
      orderNumber,
      idempotencyKey: generateIdempotencyKey(shopId, orderId),
      cashierId: params.cashierId
        ? new Types.ObjectId(params.cashierId)
        : undefined,
      cashierName: params.cashierName,
      retryCount: params.retryCount,
      maxRetries: params.maxRetries,
      amount,
      phoneNumber: formattedPhone,
      accountReference,
      status: MpesaTransactionStatus.CREATED,
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
      shortCode: config.shortCode,
      routingRevision: config.routingRevision,
      providerEnvironment: this.configService.get('MPESA_ENV') === 'production' ? 'production' : 'sandbox',
      isShopSpecific: true, // All configs are now shop-specific
    });

    // The shared shop write and attempt insert must commit together. Both
    // routing edits and reservations write the same fence, so MongoDB retries
    // a conflicting transaction with a fresh snapshot. Never call the provider
    // from inside a transaction callback (it may execute more than once).
    try {
      const existing = await this.shopModel.db.transaction(async session => {
        const fence = await this.shopModel.updateOne({
          _id: shopId,
          'mpesaConfig.enabled': true,
          'mpesaConfig.verificationStatus': 'verified',
          'mpesaConfig.shortCode': config.shortCode,
          'mpesaConfig.routingRevision': config.routingRevision ?? { $exists: false },
        }, { $inc: { mpesaAuthorityRevision: 1 } }, { session });
        if (fence.matchedCount !== 1) throw new ConflictException('Merchant configuration changed. No payment was sent.');
        const prior = await this.transactionModel.findOne({
          shopId: new Types.ObjectId(shopId), orderId: new Types.ObjectId(orderId),
          status: { $in: [MpesaTransactionStatus.CREATED, MpesaTransactionStatus.PENDING, MpesaTransactionStatus.EXPIRED, MpesaTransactionStatus.COMPLETED, MpesaTransactionStatus.REVERSED] },
        }).session(session).exec();
        if (prior) return prior;
        await transaction.save({ session });
        return null;
      }, { readPreference: 'primary', writeConcern: { w: 'majority' } });
      if (existing) return { success: false, unresolved: true, transactionId: String(existing._id), error: 'An existing payment attempt requires review. No additional payment was sent.' };
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      this.logger.warn('Atomic M-Pesa attempt reservation could not be confirmed');
      // If commit acknowledgement is lost, retain the order intent for review.
      // Do not dispatch, silently retry or fall back to standalone writes.
      throw new ServiceUnavailableException('Attempt reservation unavailable. No payment was sent; check the order before retrying.');
    }
    // Subsequent provider outcome writes must not reuse the ended session.
    transaction.$session(null);
    // Re-read the merchant after the durable attempt exists. Never dispatch
    // against a configuration that changed while OAuth or persistence ran.
    if (config.routingRevision) {
      const fresh = await this.shopModel.findById(shopId).exec();
      if (!fresh || fresh.mpesaConfig?.routingRevision !== config.routingRevision || fresh.mpesaConfig?.enabled !== true || mpesaInitiationBlockedForShop(this.configService, shopId)) {
        transaction.status = MpesaTransactionStatus.FAILED;
        await transaction.save();
        return { success: false, error: 'Merchant payment configuration changed. No payment was sent.' };
      }
    }
    const unresolved = () => ({
      success: false,
      unresolved: true,
      transactionId: transaction._id.toString(),
      error: 'M-Pesa could not confirm whether a payment prompt was sent. Check the payment before trying again.',
    });

    try {
      // Prepare STK Push request
      const stkRequest = {
        BusinessShortCode: config.shortCode,
        Password: password,
        Timestamp: timestamp,
        TransactionType:
          config.type === 'till'
            ? 'CustomerBuyGoodsOnline'
            : 'CustomerPayBillOnline',
        Amount: amount,
        PartyA: formattedPhone,
        PartyB: config.shortCode,
        PhoneNumber: formattedPhone,
        CallBackURL: config.callbackUrl,
        AccountReference: accountReference,
        TransactionDesc: description || `Payment for ${orderNumber}`,
      };

      this.logger.log(
        `Initiating STK Push for shop ${shopId}, order ${orderNumber}, amount ${amount}`,
      );

      const response = await fetch(
        `${this.baseUrl}/mpesa/stkpush/v1/processrequest`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(stkRequest),
          signal: AbortSignal.timeout(15000),
        },
      );

      const data = await response.json();

      if (
        response.ok && String(data?.ResponseCode) === '0' &&
        typeof data.CheckoutRequestID === 'string' && data.CheckoutRequestID.trim() &&
        typeof data.MerchantRequestID === 'string' && data.MerchantRequestID.trim()
      ) {
        transaction.checkoutRequestId = data.CheckoutRequestID;
        transaction.merchantRequestId = data.MerchantRequestID;
        transaction.status = MpesaTransactionStatus.PENDING;
        transaction.stkPushSentAt = new Date();
        await transaction.save();

        return {
          success: true,
          checkoutRequestId: data.CheckoutRequestID,
          merchantRequestId: data.MerchantRequestID,
          responseCode: data.ResponseCode,
          responseDescription: data.ResponseDescription,
          transactionId: transaction._id.toString(),
          expiresAt: transaction.expiresAt,
        };
      }
      // An explicit rejection on the provider response is not the same as
      // a timeout, gateway failure, or missing acceptance identifiers.
      const code = data?.ResponseCode ?? data?.errorCode;
      if (
        (response.ok || [400, 401, 403, 404, 422].includes(response.status)) &&
        (typeof code === 'string' || typeof code === 'number') &&
        /^\d+(?:\.\d+)*$/.test(String(code)) && !/^0+$/.test(String(code)) &&
        ![17, 1037].includes(Number(code)) &&
        !data?.CheckoutRequestID && !data?.MerchantRequestID
      ) {
        transaction.status = MpesaTransactionStatus.FAILED;
        await transaction.save();
        return { success: false, responseCode: String(code), error: 'M-Pesa rejected the request.' };
      }
      return unresolved();
    } catch {
      // The request may have reached Daraja, including when only the local
      // save failed. Do not release the existing order claim or resend.
      this.logger.warn('M-Pesa initiation outcome is unknown after dispatch');
      return unresolved();
    }
  }

  /**
   * Query STK Push status
   *
   * CASHIER-P0 F-08: `options.converge === false` turns this into a PURE
   * provider verification read — no transaction update, no order convergence,
   * no intent release. Used by the callback path to confirm an untrusted
   * callback against Daraja before any local state is mutated.
   *
   * MPESA-P0 CONVERGENCE1 (converge mode — used by the reconciliation loop,
   * manual reconciliation and the transaction manager): the provider's
   * verdict settles the transaction ATOMICALLY (status precondition blocks
   * overwriting a terminal state a concurrent callback may just have written)
   * and a confirmed success ALWAYS converges the canonical order via a
   * deduped PaymentTransaction — with or without a receipt number. A missing
   * receipt delays the receipt bookkeeping, never the money→order binding.
   *
   * Result-code normalization: Daraja reports ResultCode as a number or a
   * numeric string depending on surface; a MISSING ResultCode is an
   * UNRESOLVED outcome and is never treated as success (the old
   * `ResultCode || 0` default-to-success is gone).
   */
  async querySTKStatus(
    shopId: string,
    checkoutRequestId: string,
    options?: { converge?: boolean },
  ): Promise<{
    success: boolean;
    resultCode?: number;
    resultDesc?: string;
    status?: 'COMPLETED' | 'FAILED' | 'PENDING';
    receiptNumber?: string;
  }> {
    const converge = options?.converge !== false;
    const unknown = { success: false, status: 'PENDING' as const, resultDesc: 'Payment routing could not be confirmed. Manual review required.' };
    const owned = await this.transactionModel.findOne({ shopId: new Types.ObjectId(shopId), checkoutRequestId }).exec();
    if (!owned) return unknown;
    const environment = this.configService.get('MPESA_ENV') === 'production' ? 'production' : 'sandbox';
    if (owned.providerEnvironment && owned.providerEnvironment !== environment) return unknown;
    let config: Awaited<ReturnType<MpesaMultiTenantService['getShopMpesaConfig']>>;
    try {
      config = await this.getShopMpesaConfig(shopId, 'settlement');
    } catch { return unknown; }
    if (!config.isConfigured || (owned.shortCode && owned.shortCode !== config.shortCode)
      || (owned.routingRevision && owned.routingRevision !== config.routingRevision)) return unknown;
    const timestamp = this.generateTimestamp();
    const password = Buffer.from(
      `${config.shortCode}${config.passkey}${timestamp}`,
    ).toString('base64');

    try {
      const accessToken = await this.getAccessToken(
        config.consumerKey,
        config.consumerSecret,
      );

      const response = await fetch(
        `${this.baseUrl}/mpesa/stkpushquery/v1/query`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(15000),
          body: JSON.stringify({
            BusinessShortCode: config.shortCode,
            Password: password,
            Timestamp: timestamp,
            CheckoutRequestID: checkoutRequestId,
          }),
        },
      );

      const data = await response.json();

      if (!response.ok) return unknown;
      const resultCode = this.normalizeResultCode(data?.ResultCode);
      const queryMetadata = parseCallbackMetadata(data?.CallbackMetadata?.Item);
      const receiptNumber = queryMetadata.mpesaReceiptNumber;

      // P0-10D: only a DEFINITIVE terminal code marks FAILED — ambiguous
      // codes (1037 DS timeout, system busy, unknown) and a MISSING code keep
      // the transaction unresolved so no second STK push can double-charge
      // and void stays blocked until a later query/callback settles it.
      const status: 'COMPLETED' | 'FAILED' | 'PENDING' =
        resultCode === undefined
          ? 'PENDING'
          : resultCode === 0
            ? 'COMPLETED'
            : isTerminalMpesaResultCode(resultCode)
              ? 'FAILED'
              : 'PENDING';

      // CASHIER-P0 F-08: pure verification mode — report the provider's
      // verdict without touching local state.
      if (!converge) {
        return {
          success: status === 'COMPLETED',
          resultCode,
          resultDesc: data?.ResultDesc,
          status,
          receiptNumber,
        };
      }

      if (status === 'PENDING') {
        return {
          success: false,
          resultCode,
          resultDesc: data?.ResultDesc,
          status,
        };
      }

      // ATOMIC SETTLEMENT: only a transaction still in a resolvable state
      // (created/pending/expired) may transition. A concurrent callback that
      // just wrote a terminal state wins; we re-read and report its truth.
      // Pipeline update captures previousStatus in the same atomic write.
      const resolvableStatuses = [
        MpesaTransactionStatus.CREATED,
        MpesaTransactionStatus.PENDING,
        MpesaTransactionStatus.EXPIRED,
      ];

      if (status === 'COMPLETED') {
        await this.transactionModel
          .findOneAndUpdate(
            {
              checkoutRequestId,
              shopId: new Types.ObjectId(shopId),
              status: { $in: resolvableStatuses },
            },
            [
              {
                $set: {
                  previousStatus: '$status',
                  status: MpesaTransactionStatus.COMPLETED,
                  mpesaResultCode: resultCode,
                  mpesaResultDesc: data?.ResultDesc,
                  ...(receiptNumber
                    ? { mpesaReceiptNumber: receiptNumber }
                    : {}),
                  completedAt: new Date(),
                  recoveredViaQuery: true,
                },
              },
            ],
          )
          .exec();

        const settled = await this.transactionModel
          .findOne({ checkoutRequestId, shopId: new Types.ObjectId(shopId) })
          .exec();

        if (!settled || settled.status !== MpesaTransactionStatus.COMPLETED) {
          this.logger.warn(
            `Provider query confirmed success for ${checkoutRequestId} but the transaction could not be settled atomically (status: ${settled?.status ?? 'not found'}) — manual reconciliation required`,
          );
          return {
            success: false,
            resultCode,
            resultDesc: data?.ResultDesc,
            status: 'PENDING',
          };
        }

        // P0-10D: a status query is trusted provider truth — converge the
        // canonical order exactly like the callback path. ALWAYS record the
        // payment (deduped on CheckoutRequestID); a missing receipt must not
        // leave paid money un-converged.
        if (settled.cashierId) {
          try {
            await this.paymentTransactionService.createTransaction({
              shopId: settled.shopId.toString(),
              orderId: settled.orderId.toString(),
              orderNumber: settled.orderNumber,
              cashierId: settled.cashierId.toString(),
              cashierName: settled.cashierName ?? 'Unknown',
              branchId: settled.branchId?.toString(),
              paymentMethod: 'mpesa',
              amount: settled.amount,
              status: 'completed',
              customerName: settled.customerName,
              customerPhone: settled.phoneNumber,
              mpesaReceiptNumber: settled.mpesaReceiptNumber,
              mpesaTransactionId: checkoutRequestId,
            });
          } catch (e: any) {
            this.logger.error(
              `Failed to record payment/convergence for query-settled ${checkoutRequestId}: ${e?.message}`,
            );
          }
        } else {
          this.logger.warn(
            `Confirmed payment for ${checkoutRequestId} lacks cashier attribution - payment recorded on transaction only, order convergence requires manual reconciliation`,
          );
        }

        return {
          success: true,
          resultCode,
          resultDesc: data?.ResultDesc,
          status: 'COMPLETED',
          receiptNumber: settled.mpesaReceiptNumber,
        };
      }

      // status === 'FAILED' (provider-confirmed terminal failure)
      const failed = await this.transactionModel
        .findOneAndUpdate(
          {
            checkoutRequestId,
            shopId: new Types.ObjectId(shopId),
            status: { $in: resolvableStatuses },
          },
          [
            {
              $set: {
                previousStatus: '$status',
                status: MpesaTransactionStatus.FAILED,
                mpesaResultCode: resultCode,
                mpesaResultDesc: data?.ResultDesc,
                lastError: getMpesaErrorMessage(resultCode ?? -1),
              },
            },
          ],
        )
        .exec();

      if (failed) {
        // Release the order's unresolved intent to terminal failure — the
        // order becomes voidable and a genuinely new initiation may retry.
        await this.orderPaymentAuthority
          .markIntentFailed(
            failed.shopId.toString(),
            failed.orderId.toString(),
            'mpesa',
          )
          .catch((e) =>
            this.logger.error(
              `Failed to release order intent for ${failed.orderId}: ${e?.message}`,
            ),
          );
        return {
          success: false,
          resultCode,
          resultDesc: data?.ResultDesc,
          status: 'FAILED',
        };
      }

      // Already terminal locally (a concurrent callback won the race).
      // Report the LOCAL truth — a completed payment is never un-completed by
      // a later query, and a failed one is not re-failed.
      const existing = await this.transactionModel
        .findOne({ checkoutRequestId, shopId: new Types.ObjectId(shopId) })
        .exec();
      const existingStatus =
        existing?.status === MpesaTransactionStatus.COMPLETED
          ? 'COMPLETED'
          : existing?.status === MpesaTransactionStatus.FAILED
            ? 'FAILED'
            : 'PENDING';
      return {
        success: existingStatus === 'COMPLETED',
        resultCode,
        resultDesc: data?.ResultDesc,
        status: existingStatus,
      };
    } catch (error: any) {
      this.logger.error(`STK Query error: ${error.message}`);
      return {
        success: false,
        resultDesc: error.message,
      };
    }
  }

  /**
   * MPESA-P0 CONVERGENCE1: normalize a Daraja result code (number | numeric
   * string) to a number. Missing/unparseable codes return undefined — an
   * UNRESOLVED outcome, never success, never failure.
   */
  private normalizeResultCode(raw: unknown): number | undefined {
    if (raw === undefined || raw === null || raw === '') return undefined;
    const code = typeof raw === 'number' ? raw : Number(raw);
    return Number.isFinite(code) ? code : undefined;
  }

  /**
   * Handle M-Pesa callback
   * Routes callback to correct shop based on AccountReference or transaction lookup
   */
  async handleCallback(
    callbackData: any,
  ): Promise<{ success: boolean; shopId?: string }> {
    try {
      const stkCallback = callbackData.Body?.stkCallback;
      if (!stkCallback) {
        this.logger.error('Invalid callback format');
        return { success: false };
      }

      const checkoutRequestId = stkCallback.CheckoutRequestID;
      const resultCode = stkCallback.ResultCode;
      const resultDesc = stkCallback.ResultDesc;

      // Find the transaction
      const transaction = await this.transactionModel
        .findOne({ checkoutRequestId })
        .exec();

      if (!transaction) {
        this.logger.error(
          `Transaction not found for CheckoutRequestID: ${checkoutRequestId}`,
        );
        return { success: false };
      }

      // Extract callback metadata
      let mpesaReceiptNumber: string | undefined;
      let transactionDate: string | undefined;
      let phoneNumber: string | undefined;

      if (resultCode === 0 && stkCallback.CallbackMetadata?.Item) {
        for (const item of stkCallback.CallbackMetadata.Item) {
          switch (item.Name) {
            case 'MpesaReceiptNumber':
              mpesaReceiptNumber = item.Value;
              break;
            case 'TransactionDate':
              transactionDate = item.Value?.toString();
              break;
            case 'PhoneNumber':
              phoneNumber = item.Value?.toString();
              break;
          }
        }
      }

      // Update transaction. P0-10D: ambiguous provider outcomes (1037 DS
      // timeout, system busy, unknown codes) are NOT terminal — the request
      // may still settle. Keep the transaction unresolved so the order's
      // pending external intent continues to block void AND blocks a second
      // STK push. Only definitive terminal failure codes release the intent.
      //
      // MPESA-P0 CONVERGENCE1: this method previously wrote UPPERCASE status
      // strings ('COMPLETED') and non-schema fields (resultCode/resultDesc)
      // through an unguarded findByIdAndUpdate — enum-invalid values stored
      // raw (update ops skip validators) and a concurrent callback could be
      // overwritten. Now: schema enum values, schema field names, atomic
      // status-preconditioned transition.
      // DEPRECATED: the callback-v2 route now runs the hardened, provider-
      // verified pipeline (MpesaService.processCallback); this method remains
      // only as an internal fallback and must not gain new callers.
      const terminal = isTerminalMpesaResultCode(resultCode);
      const nextStatus =
        resultCode === 0
          ? MpesaTransactionStatus.COMPLETED
          : terminal
            ? MpesaTransactionStatus.FAILED
            : MpesaTransactionStatus.PENDING;
      await this.transactionModel.findOneAndUpdate(
        {
          _id: transaction._id,
          status: {
            $in: [
              MpesaTransactionStatus.CREATED,
              MpesaTransactionStatus.PENDING,
              MpesaTransactionStatus.EXPIRED,
            ],
          },
        },
        [
          {
            $set: {
              previousStatus: '$status',
              status: nextStatus,
              mpesaResultCode: resultCode,
              mpesaResultDesc: resultDesc,
              ...(resultCode === 0 && mpesaReceiptNumber
                ? { mpesaReceiptNumber }
                : {}),
              ...(resultCode === 0 ? { completedAt: new Date() } : {}),
            },
          },
        ],
      );

      if (terminal && resultCode !== 0) {
        // Release the order's unresolved intent to terminal failure — the
        // order becomes voidable and a genuinely new initiation may retry.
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

      this.logger.log(`Callback processed for ${checkoutRequestId}: ${status}`);

      // CONVERGENCE: a provider-confirmed payment must record a
      // PaymentTransaction (idempotent on CheckoutRequestID) which in turn
      // converges the canonical order's payment/lifecycle state. Failures
      // here must not fail the callback — Daraja retries on non-zero acks.
      if (resultCode === 0) {
        if (!transaction.cashierId) {
          this.logger.warn(
            `Confirmed payment for ${checkoutRequestId} lacks cashier attribution - payment recorded on transaction only, order convergence requires manual reconciliation`,
          );
        } else {
          try {
            await this.paymentTransactionService.createTransaction({
              shopId: transaction.shopId.toString(),
              orderId: transaction.orderId.toString(),
              orderNumber: transaction.orderNumber,
              cashierId: transaction.cashierId.toString(),
              cashierName: transaction.cashierName ?? 'Unknown',
              branchId: transaction.branchId?.toString(),
              paymentMethod: 'mpesa',
              amount: transaction.amount,
              status: 'completed',
              customerName: transaction.customerName,
              customerPhone: transaction.phoneNumber,
              mpesaReceiptNumber,
              mpesaTransactionId: checkoutRequestId,
            });
          } catch (error: any) {
            this.logger.error(
              `Failed to record payment/convergence for ${checkoutRequestId}: ${error?.message}`,
            );
          }
        }
      }

      return {
        success: true,
        shopId: transaction.shopId.toString(),
      };
    } catch (error: any) {
      this.logger.error(`Callback processing error: ${error.message}`);
      return { success: false };
    }
  }

  /**
   * Update shop's M-Pesa configuration
   * Encrypts sensitive credentials before storing
   */
  async updateShopMpesaConfig(
    shopId: string,
    config: {
      type?: 'paybill' | 'till';
      shortCode?: string;
      consumerKey?: string;
      consumerSecret?: string;
      passkey?: string;
      accountPrefix?: string;
      enabled?: boolean;
    },
  ): Promise<ShopDocument | null> {
    return this.shopModel.db.transaction(async session => {
      const fence = await this.shopModel.updateOne({ _id: shopId }, { $inc: { mpesaAuthorityRevision: 1 } }, { session });
      if (fence.matchedCount !== 1) throw new BadRequestException('Shop not found');
      const current = await this.shopModel.findById(shopId).session(session).exec();
      if (!current) throw new BadRequestException('Shop not found');
      const stored = current.mpesaConfig;
      const replaceCredentials = ['consumerKey', 'consumerSecret', 'passkey'].some(field => config[field as 'consumerKey' | 'consumerSecret' | 'passkey'] !== undefined);
      const routingChanged = replaceCredentials || (config.type !== undefined && config.type !== stored?.type)
        || (config.shortCode !== undefined && config.shortCode !== stored?.shortCode);
      if (routingChanged) {
        const unresolved = await this.transactionModel.exists({
          shopId: new Types.ObjectId(shopId),
          status: { $in: [MpesaTransactionStatus.CREATED, MpesaTransactionStatus.PENDING, MpesaTransactionStatus.EXPIRED] },
        }).session(session);
        if (unresolved) throw new ConflictException('Resolve outstanding M-Pesa payments before replacing merchant routing or credentials.');
        if (stored?.enabled && stored.consumerKey && stored.consumerSecret && stored.passkey) {
          throw new ConflictException('Disable merchant checkout before changing payment routing or credentials.');
        }
      }
      const updateData: Record<string, unknown> = { 'mpesaConfig.updatedAt': new Date() };
      for (const field of ['type', 'shortCode', 'accountPrefix', 'enabled'] as const) {
        if (config[field] !== undefined) updateData[`mpesaConfig.${field}`] = config[field];
      }
      if (routingChanged) {
        updateData['mpesaConfig.verificationStatus'] = 'pending';
        updateData['mpesaConfig.routingRevision'] = randomUUID();
      }
      if (replaceCredentials) {
        if (!config.consumerKey?.trim() || !config.consumerSecret?.trim() || !config.passkey?.trim()) {
          throw new BadRequestException('Replace all three merchant credentials together.');
        }
        const encrypted = this.encryptionService.encryptShopCredentials(shopId, {
          consumerKey: config.consumerKey, consumerSecret: config.consumerSecret, passkey: config.passkey,
        });
        for (const [field, value] of Object.entries(encrypted)) updateData[`mpesaConfig.${field}`] = value;
      }
      const updated = await this.shopModel.findOneAndUpdate({
        _id: shopId, 'mpesaConfig.updatedAt': stored?.updatedAt ?? { $exists: false },
      }, { $set: updateData }, { new: true, runValidators: true, session });
      if (!updated) throw new ConflictException('Merchant configuration changed. Reload settings.');
      return updated;
    }, { readPreference: 'primary', writeConcern: { w: 'majority' } });
  }

  /**
   * Verify shop's M-Pesa credentials by attempting to get an access token
   * Decrypts credentials before verification
   */
  async verifyShopMpesaCredentials(shopId: string): Promise<{
    success: boolean;
    message: string;
  }> {
    const shop = await this.shopModel.findById(shopId).exec();
    const config = shop?.mpesaConfig;
    if (!config?.shortCode || !config.passkey || !config.consumerKey || !config.consumerSecret) {
      return { success: false, message: 'Save all required M-Pesa credentials first.' };
    }

    const filter = {
      _id: shopId,
      'mpesaConfig.updatedAt': config.updatedAt ?? { $exists: false },
    };
    let verified = false;
    try {
      const decrypted = this.encryptionService.decryptShopCredentials(shopId, config, false);
      await this.getAccessToken(decrypted.consumerKey!, decrypted.consumerSecret!, false);
      verified = true;
    } catch {
      this.logger.warn('M-Pesa API credentials could not be verified');
    }

    const now = new Date();
    const updated = await this.shopModel.updateOne(filter, {
      $set: {
        'mpesaConfig.verificationStatus': verified ? 'verified' : 'failed',
        'mpesaConfig.verifiedEnvironment': this.configService.get('MPESA_ENV') === 'production' ? 'production' : 'sandbox',
        'mpesaConfig.lastTestedAt': now,
        'mpesaConfig.lastTestResult': verified ? 'success' : 'failed',
        ...(verified ? { 'mpesaConfig.verifiedAt': now } : {}),
      },
      ...(verified ? {} : { $unset: { 'mpesaConfig.verifiedAt': 1 } }),
    });
    if (!updated.matchedCount) {
      return { success: false, message: 'M-Pesa configuration changed. Verify the saved credentials again.' };
    }

    return {
      success: verified,
      message: verified
        ? 'Safaricom accepted the API credentials. This does not confirm settlement to the Till or Paybill.'
        : 'API credentials could not be verified. Check the credentials and try again.',
    };
  }

  // Helper methods
  private formatPhoneNumber(phone: string): string {
    // Remove any non-digit characters
    let cleaned = phone.replace(/\D/g, '');

    // Handle different formats
    if (cleaned.startsWith('0')) {
      cleaned = '254' + cleaned.slice(1);
    } else if (cleaned.startsWith('+254')) {
      cleaned = cleaned.slice(1);
    } else if (!cleaned.startsWith('254')) {
      cleaned = '254' + cleaned;
    }

    return cleaned;
  }

  private generateTimestamp(): string {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const seconds = String(now.getSeconds()).padStart(2, '0');
    return `${year}${month}${day}${hours}${minutes}${seconds}`;
  }

  private getDefaultCallbackUrl(): string {
    const baseUrl = this.configService.get<string>(
      'API_BASE_URL',
      'http://localhost:5000',
    );
    return `${baseUrl.replace(/\/+$/, '').replace(/\/api\/v1$/, '')}/payments/mpesa/callback`;
  }

  /**
   * P0-10D: return the order's live (unresolved) M-Pesa transaction so a
   * duplicate initiation attempt can report the existing STK request instead
   * of sending a second push.
   */
  async getUnresolvedOrderTransaction(
    shopId: string,
    orderId: string,
  ): Promise<MpesaTransactionDocument | null> {
    return this.transactionModel
      .findOne({
        shopId: new Types.ObjectId(shopId),
        orderId: new Types.ObjectId(orderId),
        status: {
          $in: [MpesaTransactionStatus.PENDING, MpesaTransactionStatus.CREATED],
        },
      })
      .sort({ createdAt: -1 })
      .exec();
  }
}
