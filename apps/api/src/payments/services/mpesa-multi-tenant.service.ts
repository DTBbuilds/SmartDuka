import { verifiedUpdatePipelineOptions } from '../../common/database/update-pipeline-options';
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
    const shop = await this.shopModel.findById(shopId).select('+mpesaConfig').exec();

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
      if (!this.encryptionService.isShopEncryptionEnabled() || !(await this.supportsTransactions())) {
        throw new BadRequestException('Payment storage unavailable. No payment was sent.');
      }
      if (shop.currency !== 'KES') throw new BadRequestException('M-Pesa checkout requires a KES shop.');
      const stored = shop.mpesaConfig!;
      if (![1, 2].includes(stored.credentialBindingVersion ?? 0) || !stored.routingRevision) throw new BadRequestException('Merchant credentials require secure replacement.');
      if (stored.verifiedEnvironment !== 'production') throw new BadRequestException('Re-verify merchant API credentials in the production environment.');
      if (!stored.consumerKeyIv || !stored.consumerKeyTag ||
          !stored.consumerSecretIv || !stored.consumerSecretTag ||
          !stored.passkeyIv || !stored.passkeyTag) {
        throw new BadRequestException('Re-save all M-Pesa credentials securely before accepting live payments.');
      }
    }

    // Decrypt credentials
    const decryptedConfig = this.encryptionService.decryptShopCredentials(shopId, shop.mpesaConfig!, this.configService.get('MPESA_ENV') !== 'production');

    this.logger.log(`Using shop-specific M-Pesa config for shop ${shopId}`);

    return {
      shortCode: shop.mpesaConfig!.shortCode!,
      type: shop.mpesaConfig!.type || 'paybill',
      consumerKey: decryptedConfig.consumerKey || '',
      consumerSecret: decryptedConfig.consumerSecret || '',
      passkey: decryptedConfig.passkey || '',
      callbackUrl: this.getDefaultCallbackUrl(),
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

    const shop = await this.shopModel.findById(shopId).select('+mpesaConfig').exec();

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
    const credentialStorageReady = this.encryptionService.isShopEncryptionEnabled();
    const encryptedCredentials = !!(mpesaConfig?.consumerKeyIv && mpesaConfig.consumerKeyTag && mpesaConfig.consumerSecretIv && mpesaConfig.consumerSecretTag && mpesaConfig.passkeyIv && mpesaConfig.passkeyTag);
    const verifiedForEnvironment = isVerified && mpesaConfig?.verifiedEnvironment === environment;
    const boundCredentials = [1, 2].includes(mpesaConfig?.credentialBindingVersion ?? 0) && !!mpesaConfig?.routingRevision;
    let credentialsUsable = false;
    if (hasCredentials && boundCredentials && credentialStorageReady && encryptedCredentials && mpesaConfig) {
      try { this.encryptionService.decryptShopCredentials(shopId, mpesaConfig); credentialsUsable = true; } catch { /* invalid storage or binding; fail closed */ }
    }
    const databaseReady = environment === 'production' && isEnabled && credentialsUsable && !platformPaused
      ? await this.supportsTransactions() : false;
    const callbackReady = this.getDefaultCallbackUrl().startsWith('https://');
    const canInitiate = callbackReady && databaseReady && hasCredentials && credentialsUsable && boundCredentials && isEnabled && verifiedForEnvironment && !platformPaused && credentialStorageReady && encryptedCredentials && environment === 'production' && shop.currency === 'KES';
    if (shop.currency !== 'KES') message = 'M-Pesa checkout is available for KES shops only.';
    else if (platformPaused) message = MPESA_PAUSE_MESSAGE;
    else if (environment !== 'production') message = 'M-Pesa is in sandbox mode. Real customer payments are unavailable.';
    else if (!credentialStorageReady) message = 'Secure credential storage is unavailable. Contact SmartDuka support.';
    else if (hasCredentials && (!encryptedCredentials || !boundCredentials || !credentialsUsable)) message = 'Saved credentials require secure replacement by the shop owner.';
    else if (isVerified && !verifiedForEnvironment) message = 'Merchant API verification is required for the current provider environment.';
    else if (isEnabled && credentialsUsable && verifiedForEnvironment && !callbackReady) {
      message = 'Secure payment callbacks are unavailable. Contact support.';
    } else if (isEnabled && credentialsUsable && verifiedForEnvironment && !databaseReady) {
      message = 'Payment reservation storage is unavailable. Contact support.';
    }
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

  // A topology probe is only a prerequisite. The majority transaction
  // itself remains mandatory, even if the topology changes after this read.
  private async supportsTransactions(): Promise<boolean> {
    try {
      const hello = await this.shopModel.db.db?.admin().command({ hello: 1 }, { readPreference: 'primary' });
      return !!hello && hello.isWritablePrimary === true && hello.logicalSessionTimeoutMinutes != null &&
        ((!!hello.setName && hello.maxWireVersion >= 7) ||
          (hello.msg === 'isdbgrid' && hello.maxWireVersion >= 8));
    } catch {
      return false;
    }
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

    if (!params.cashierId || !Types.ObjectId.isValid(params.cashierId)) {
      throw new BadRequestException('Authenticated cashier required. No payment was sent.');
    }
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
    if (this.configService.get('MPESA_ENV') === 'production' && !config.callbackUrl.startsWith('https://')) {
      throw new BadRequestException('Secure payment callback unavailable. No payment was sent.');
    }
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
      cashierId: new Types.ObjectId(params.cashierId),
      cashierName: params.cashierName?.trim() || 'Cashier',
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
    const reservation = {
      shopId: transaction.shopId,
      orderId: transaction.orderId,
      status: {
        $in: [
          MpesaTransactionStatus.CREATED,
          MpesaTransactionStatus.PENDING,
          MpesaTransactionStatus.EXPIRED,
          MpesaTransactionStatus.COMPLETED,
          MpesaTransactionStatus.REVERSED,
        ],
      },
    };
    const held = (id: Types.ObjectId) => ({
      success: false,
      unresolved: true,
      transactionId: String(id),
      error: 'An existing payment attempt requires review. No additional payment was sent.',
    });
    try {
      const existing = await this.shopModel.db.transaction(async session => {
        const fence = await this.shopModel.updateOne({
          _id: shopId,
          ...(this.configService.get('MPESA_ENV') === 'production'
            ? { currency: 'KES', 'mpesaConfig.verifiedEnvironment': 'production', 'mpesaConfig.credentialBindingVersion': { $in: [1, 2] } }
            : {}),
          'mpesaConfig.enabled': true,
          'mpesaConfig.verificationStatus': 'verified',
          'mpesaConfig.shortCode': config.shortCode,
          'mpesaConfig.routingRevision': config.routingRevision ?? { $exists: false },
        }, { $inc: { mpesaAuthorityRevision: 1 } }, { session });
        if (fence.matchedCount !== 1) throw new ConflictException('Merchant configuration changed. No payment was sent.');
        const prior = await this.transactionModel.findOne(reservation).session(session).exec();
        if (prior) return prior;
        await transaction.save({ session });
        return null;
      }, { readPreference: 'primary', writeConcern: { w: 'majority' } });
      if (existing) return held(existing._id);
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      // A competing transaction may have committed while this writer was
      // aborted. Recover only a durable reference, never authority to send.
      // A lost acknowledgement of our own commit is unresolved as well.
      try {
        const winner = await this.transactionModel.findOne(reservation)
          .read('primary').readConcern('majority').select('_id').maxTimeMS(1000).exec();
        if (winner) return held(winner._id);
      } catch {
        // No safe observation available. Preserve the pending order below.
      }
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
      const fresh = await this.shopModel.findById(shopId).select('+mpesaConfig').exec();
      if (!fresh || fresh.mpesaConfig?.routingRevision !== config.routingRevision ||
          fresh.mpesaConfig.enabled !== true || fresh.mpesaConfig.verificationStatus !== 'verified' ||
          fresh.mpesaConfig.shortCode !== config.shortCode ||
          (this.configService.get('MPESA_ENV') === 'production' &&
            (fresh.currency !== 'KES' || fresh.mpesaConfig.verifiedEnvironment !== 'production')) ||
          mpesaInitiationBlockedForShop(this.configService, shopId)) {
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
        response.ok && (data?.ResponseCode === '0' || data?.ResponseCode === 0) &&
        data?.errorCode == null &&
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
      // Only a recognised request-validation rejection can release the
      // order here. Unfamiliar numeric codes and contradictory IDs are not proof.
      const code = data?.errorCode;
      if (
        response.status === 400 && code === '400.002.02' &&
        data?.ResponseCode == null && data?.CheckoutRequestID == null &&
        data?.MerchantRequestID == null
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
   * no intent release. Callbacks request convergence using query evidence only.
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
    if (environment === 'production' && (!owned.providerEnvironment || !owned.routingRevision ||
        !owned.shortCode || !owned.merchantRequestId || owned.isShopSpecific !== true)) return unknown;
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

      // The query is the only source for both the outcome and any receipt.
      // Require correlation, even for a reported failure that would permit retry.
      if (!response.ok || data?.CheckoutRequestID !== checkoutRequestId ||
          (data.MerchantRequestID !== undefined && data.MerchantRequestID !== owned.merchantRequestId) ||
          (data.ResponseCode !== undefined && this.normalizeResultCode(data.ResponseCode) !== 0) ||
          data.errorCode !== undefined) return unknown;
      const resultCode = this.normalizeResultCode(data.ResultCode);
      const items: unknown = data.CallbackMetadata?.Item ?? [];
      if (!Array.isArray(items)) return unknown;
      const amounts = items.filter(item => item?.Name === 'Amount').map(item => item.Value);
      if (data.Amount !== undefined) amounts.push(data.Amount);
      for (const value of amounts) {
        if ((typeof value !== 'number' && !(typeof value === 'string' && /^\d+(?:\.0+)?$/.test(value))) ||
            Number(value) !== owned.amount) return unknown;
      }
      const receipts = items.filter(item => item?.Name === 'MpesaReceiptNumber').map(item => item.Value);
      if (data.MpesaReceiptNumber !== undefined) receipts.push(data.MpesaReceiptNumber);
      const receiptNumber: string | undefined =
        receipts.length && receipts.every(r => typeof r === 'string' && /^[A-Z0-9]{5,32}$/.test(r) && r === receipts[0])
          ? receipts[0] : undefined;
      const resultDesc = typeof data.ResultDesc === 'string' ? data.ResultDesc.slice(0, 250) : '';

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

      // Read-only mode reports the provider's
      // verdict without touching local state.
      if (!converge) {
        return {
          success: status === 'COMPLETED',
          resultCode,
          resultDesc,
          status,
          receiptNumber,
        };
      }

      if (status === 'PENDING') {
        return {
          success: false,
          resultCode,
          resultDesc,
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
              _id: owned._id, checkoutRequestId,
              shopId: new Types.ObjectId(shopId),
              status: { $in: resolvableStatuses },
            },
            [
              {
                $set: {
                  previousStatus: '$status',
                  status: MpesaTransactionStatus.COMPLETED,
                  mpesaResultCode: resultCode,
                  mpesaResultDesc: { $literal: resultDesc },
                  ...(receiptNumber
                    ? { mpesaReceiptNumber: receiptNumber, receiptSource: 'provider-query' }
                    : {}),
                  completedAt: new Date(),
                  providerVerifiedAt: new Date(),
                  recoveredViaQuery: true,
                },
              },
            ],
            verifiedUpdatePipelineOptions,
          )
          .exec();

        // A later authenticated query may supply a previously missing
        // receipt. Do not overwrite any prior value or reopen terminal state.
        if (receiptNumber && !owned.mpesaReceiptNumber) {
          await this.transactionModel.updateOne({
            _id: owned._id, shopId: owned.shopId, checkoutRequestId,
            status: MpesaTransactionStatus.COMPLETED,
            mpesaReceiptNumber: { $exists: false },
          }, { $set: { mpesaReceiptNumber: receiptNumber, receiptSource: 'provider-query' } });
        }

        const settled = await this.transactionModel
          .findOne({ _id: owned._id, checkoutRequestId, shopId: new Types.ObjectId(shopId) })
          .exec();

        if (!settled || settled.status !== MpesaTransactionStatus.COMPLETED) {
          this.logger.warn(
            `Provider query confirmed success for ${checkoutRequestId} but the transaction could not be settled atomically (status: ${settled?.status ?? 'not found'}) — manual reconciliation required`,
          );
          return {
            success: false,
            resultCode,
            resultDesc,
            status: 'PENDING',
          };
        }

        // P0-10D: a status query is trusted provider truth — converge the
        // canonical order exactly like the callback path. ALWAYS record the
        // payment (deduped on CheckoutRequestID); a missing receipt must not
        // leave paid money un-converged.
        const verifiedReceipt = settled.receiptSource === 'provider-query' ? settled.mpesaReceiptNumber : undefined;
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
              mpesaReceiptNumber: verifiedReceipt,
              referenceNumber: verifiedReceipt,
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
          resultDesc,
          status: 'COMPLETED',
          receiptNumber: verifiedReceipt,
        };
      }

      // status === 'FAILED' (provider-confirmed terminal failure)
      const failed = await this.transactionModel
        .findOneAndUpdate(
          {
            _id: owned._id, checkoutRequestId,
            shopId: new Types.ObjectId(shopId),
            status: { $in: resolvableStatuses },
          },
          [
            {
              $set: {
                previousStatus: '$status',
                status: MpesaTransactionStatus.FAILED,
                mpesaResultCode: resultCode,
                mpesaResultDesc: { $literal: resultDesc },
                lastError: getMpesaErrorMessage(resultCode ?? -1),
              },
            },
          ],
          verifiedUpdatePipelineOptions,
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
          resultDesc,
          status: 'FAILED',
        };
      }

      // Already terminal locally (a concurrent callback won the race).
      // Report the LOCAL truth — a completed payment is never un-completed by
      // a later query, and a failed one is not re-failed.
      const existing = await this.transactionModel
        .findOne({ _id: owned._id, checkoutRequestId, shopId: new Types.ObjectId(shopId) })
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
        resultDesc,
        status: existingStatus,
      };
    } catch (error: any) {
      this.logger.warn('M-Pesa query could not be confirmed. Payment remains under review.');
      return unknown;
    }
  }

  /**
   * MPESA-P0 CONVERGENCE1: normalize a Daraja result code (number | numeric
   * string) to a number. Missing/unparseable codes return undefined — an
   * UNRESOLVED outcome, never success, never failure.
   */
  private normalizeResultCode(raw: unknown): number | undefined {
    if (typeof raw !== 'number' && !(typeof raw === 'string' && /^(0|[1-9]\d*)$/.test(raw))) return undefined;
    const code = Number(raw);
    return Number.isSafeInteger(code) && code >= 0 ? code : undefined;
  }

  // Retired unverified callback path. All HTTP callbacks are routed through
  // MpesaService.processCallback, which requires provider verification.
  async handleCallback(_callbackData: unknown): Promise<{ success: boolean; shopId?: string }> {
    this.logger.warn('Deprecated M-Pesa callback handler ignored');
    return { success: false };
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
    return this.writeMerchantConfig(shopId, config);
  }

  // Internal maintenance only. Never accept the mode from a request DTO.
  // Bound v1/v2 records can be resealed after checkout is drained. Unbound
  // records require the owner to replace the full set through settings.
  async rewrapShopCredentials(shopId: string): Promise<void> {
    await this.writeMerchantConfig(shopId, {}, true);
  }

  private async writeMerchantConfig(
    shopId: string,
    changes: Parameters<MpesaMultiTenantService['updateShopMpesaConfig']>[1],
    rewrap = false,
  ): Promise<ShopDocument | null> {
    return this.shopModel.db.transaction(async session => {
      const fence = await this.shopModel.updateOne({ _id: shopId }, { $inc: { mpesaAuthorityRevision: 1 } }, { session });
      if (fence.matchedCount !== 1) throw new BadRequestException('Shop not found');
      const current = await this.shopModel.findById(shopId).select('+mpesaConfig').session(session).exec();
      if (!current) throw new BadRequestException('Shop not found');
      const stored = current.mpesaConfig;
      let config = changes;
      if (rewrap) {
        if (!stored || stored.enabled !== false) throw new ConflictException('Disable merchant checkout before rewrapping credentials.');
        const values = this.encryptionService.decryptShopCredentials(shopId, stored);
        config = { consumerKey: values.consumerKey, consumerSecret: values.consumerSecret, passkey: values.passkey };
      }
      const replaceCredentials = ['consumerKey', 'consumerSecret', 'passkey'].some(field => config[field as 'consumerKey' | 'consumerSecret' | 'passkey'] !== undefined);
      const routingChanged = replaceCredentials || (config.type !== undefined && config.type !== stored?.type)
        || (config.shortCode !== undefined && config.shortCode !== stored?.shortCode)
        || (config.accountPrefix !== undefined && config.accountPrefix !== stored?.accountPrefix);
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
      }, {
        $set: updateData,
        ...(routingChanged ? { $unset: {
          'mpesaConfig.verifiedAt': 1, 'mpesaConfig.verifiedEnvironment': 1,
          'mpesaConfig.lastTestedAt': 1, 'mpesaConfig.lastTestResult': 1,
        } } : {}),
      }, { new: true, runValidators: true, session }).select('+mpesaConfig');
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
    const shop = await this.shopModel.findById(shopId).select('+mpesaConfig').exec();
    const config = shop?.mpesaConfig;
    if (!config?.shortCode || !config.passkey || !config.consumerKey || !config.consumerSecret) {
      return { success: false, message: 'Save all required M-Pesa credentials first.' };
    }

    const filter = {
      _id: shopId,
      'mpesaConfig.updatedAt': config.updatedAt ?? { $exists: false },
      'mpesaConfig.routingRevision': config.routingRevision ?? { $exists: false },
      'mpesaConfig.credentialSetId': config.credentialSetId ?? { $exists: false },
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
      this.configService.get<string>('RENDER_EXTERNAL_URL', 'http://localhost:5000'),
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
