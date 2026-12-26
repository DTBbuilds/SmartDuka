import { randomBytes } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { TokenService } from '../auth/token.service';
import { MpesaController } from './mpesa.controller';
import { MpesaTransactionManagerService } from './services/mpesa-transaction-manager.service';
import { Test, TestingModule } from '@nestjs/testing';
import {
  MongooseModule,
  getModelToken,
  getConnectionToken,
} from '@nestjs/mongoose';
import { ConfigService } from '@nestjs/config';
import { Connection, Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

import { MpesaService } from './services/mpesa.service';
import { MpesaMultiTenantService } from './services/mpesa-multi-tenant.service';
import { MpesaReconciliationService } from './services/mpesa-reconciliation.service';
import { PaymentTransactionService } from './services/payment-transaction.service';
import { OrderPaymentAuthorityService } from './services/order-payment-authority.service';
import { DarajaService } from './daraja.service';
import { MpesaEncryptionService } from './services/mpesa-encryption.service';
import {
  MpesaTransaction,
  MpesaTransactionSchema,
  MpesaTransactionStatus,
} from './schemas/mpesa-transaction.schema';
import {
  PaymentTransaction,
  PaymentTransactionSchema,
} from './schemas/payment-transaction.schema';
import { Shop, ShopSchema } from '../shops/schemas/shop.schema';
import { Order, OrderSchema } from '../sales/schemas/order.schema';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { CustomersService } from '../customers/customers.service';

/**
 * MPESA-P0 CONVERGENCE1 — DATABASE-BACKED INTEGRATION SUITE
 *
 * Disposable in-memory MongoDB + mocked Daraja HTTP responses (no real
 * provider traffic, no secrets). Exercises the REAL services, schemas and
 * indexes end-to-end:
 *
 *   initiation (MpesaMultiTenantService.initiateSTKPush)
 *     → callback (MpesaService.processCallback, provider-verified)
 *     → scheduled reconciliation (MpesaReconciliationService, shop
 *       credentials, atomic settlement)
 *     → convergence (PaymentTransactionService → canonical Order)
 *
 * Proven for: successful payment, rejected payment, delayed payment,
 * duplicate callback, forged callback, failed provider lookup, missing
 * receipt, reconciliation retry, pending expiry + post-expiry rescue,
 * double-credit prevention and tenant isolation.
 */
describe('MPESA-P0 CONVERGENCE1 integration (disposable MongoDB)', () => {
  jest.setTimeout(300_000);

  const CASHIER_ID = '507f1f77bcf86cd7994390a2';
  const AMOUNT = 1000;

  let mongo: MongoMemoryReplSet;
  let moduleRef: TestingModule;
  let app: INestApplication;
  let connection: Connection;

  // Controllable config store — lets individual tests flip operational
  // switches (e.g. MPESA_PAYMENTS_PAUSED) without rebuilding the module.
  const configValues: Record<string, string> = {
    JWT_SECRET: randomBytes(32).toString('hex'),
    MPESA_ENV: 'sandbox',
    MPESA_ENCRYPTION_KEY: 'c1'.repeat(32),
    MPESA_SHOP_ACTIVE_KEY_ID: 'next',
    MPESA_SHOP_KEYS_JSON: JSON.stringify({ next: 'd2'.repeat(32) }),
    MPESA_PAYMENTS_PAUSED: 'false',
    MPESA_RECONCILIATION_ENABLED: 'true',
  };

  let shopModel: any;
  let orderModel: any;
  let mpesaTxnModel: any;
  let payTxnModel: any;

  let mpesaService: MpesaService;
  let multiTenant: MpesaMultiTenantService;
  let reconciliation: MpesaReconciliationService;

  // ---- mocked Daraja surface ---------------------------------------------
  let fetchMock: jest.SpyInstance;
  let pushCounter = 0;
  const stagedQueries = new Map<
    string,
    {
      resultCode?: unknown;
      checkoutId?: string;
      merchantId?: string;
      metadata?: Array<{ Name: string; Value?: string | number }>;
      reject?: Error;
    }
  >();
  const oauthCredentialsUsed: string[] = [];

  const jsonRes = (data: unknown) =>
    ({
      ok: true,
      status: 200,
      json: async () => data,
    }) as Response;

  const stageQuery = (
    crx: string,
    scenario: {
      resultCode?: unknown;
      checkoutId?: string;
      merchantId?: string;
      metadata?: Array<{ Name: string; Value?: string | number }>;
      reject?: Error;
    },
  ) => stagedQueries.set(crx, scenario);

  const successCallback = (
    crx: string,
    receipt = 'SGR51YAB3C',
    amount = AMOUNT,
  ) => ({
    Body: {
      stkCallback: {
        MerchantRequestID: crx.replace('ws_CO_TEST_', 'MR_TEST_'),
        CheckoutRequestID: crx,
        ResultCode: 0,
        ResultDesc: 'The service request is processed successfully.',
        CallbackMetadata: {
          Item: [
            { Name: 'Amount', Value: amount },
            { Name: 'MpesaReceiptNumber', Value: receipt },
            { Name: 'Balance' }, // real Daraja sends this with no Value
            { Name: 'TransactionDate', Value: 20260101120000 },
            { Name: 'PhoneNumber', Value: 254712345678 },
          ],
        },
      },
    },
  });

  const failureCallback = (crx: string, code = 1032) => ({
    Body: {
      stkCallback: {
        MerchantRequestID: crx.replace('ws_CO_TEST_', 'MR_TEST_'),
        CheckoutRequestID: crx,
        ResultCode: code,
        ResultDesc: 'Request cancelled by user',
      },
    },
  });

  const receiptMetadata = (receipt = 'SGR51YAB3C', amount = AMOUNT) => [
    { Name: 'Amount', Value: amount },
    { Name: 'MpesaReceiptNumber', Value: receipt },
    { Name: 'TransactionDate', Value: 20260101120000 },
    { Name: 'PhoneNumber', Value: 254712345678 },
  ];

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    const uri = mongo.getUri('smartduka-mpesa-convergence');

    moduleRef = await Test.createTestingModule({
      imports: [
        JwtModule.register({ secret: configValues.JWT_SECRET }),
        PassportModule.register({ defaultStrategy: 'jwt' }),
        MongooseModule.forRoot(uri),
        MongooseModule.forFeature([
          {
            name: PaymentTransaction.name,
            schema: PaymentTransactionSchema,
          },
          { name: MpesaTransaction.name, schema: MpesaTransactionSchema },
          { name: Shop.name, schema: ShopSchema },
          { name: Order.name, schema: OrderSchema },
        ]),
      ],
      controllers: [MpesaController],
      providers: [
        JwtStrategy,
        { provide: TokenService, useValue: { isSessionActive: async (id: string) => id === 'test-session' } },
        { provide: MpesaTransactionManagerService, useValue: {} },
        PaymentTransactionService,
        OrderPaymentAuthorityService,
        MpesaMultiTenantService,
        MpesaReconciliationService,
        MpesaService,
        MpesaEncryptionService,
        DarajaService,
        {
          provide: LoyaltyService,
          useValue: {
            earnPoints: jest.fn().mockResolvedValue({}),
            redeemPoints: jest.fn().mockResolvedValue({}),
          },
        },
        {
          provide: CustomersService,
          useValue: { updatePurchaseStats: jest.fn().mockResolvedValue({}) },
        },
        {
          provide: ConfigService,
          useFactory: () => ({
            get: (key: string, def?: unknown) =>
              key in configValues ? configValues[key] : def,
          }),
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({
      whitelist: true, forbidNonWhitelisted: true, transform: true,
    }));
    await app.init();

    connection = moduleRef.get<Connection>(getConnectionToken(), {
      strict: false,
    });
    shopModel = moduleRef.get(getModelToken(Shop.name), { strict: false });
    orderModel = moduleRef.get(getModelToken(Order.name), { strict: false });
    mpesaTxnModel = moduleRef.get(getModelToken(MpesaTransaction.name), {
      strict: false,
    });
    payTxnModel = moduleRef.get(getModelToken(PaymentTransaction.name), {
      strict: false,
    });

    await Promise.all([shopModel.init(), orderModel.init(), mpesaTxnModel.init(), payTxnModel.init()]);
    mpesaService = moduleRef.get(MpesaService, { strict: false });
    multiTenant = moduleRef.get(MpesaMultiTenantService, { strict: false });
    reconciliation = moduleRef.get(MpesaReconciliationService, {
      strict: false,
    });

    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input: any, init?: any) => {
        const url = String(input);
        const body = init?.body ? JSON.parse(init.body) : {};

        if (url.includes('/oauth/v1/generate')) {
          oauthCredentialsUsed.push(
            Buffer.from(
              (init?.headers?.Authorization || '').replace('Basic ', ''),
              'base64',
            ).toString('utf8'),
          );
          return jsonRes({ access_token: 'test-token', expires_in: '3599' });
        }

        if (url.includes('/mpesa/stkpush/v1/processrequest')) {
          const crx = `ws_CO_TEST_${++pushCounter}`;
          return jsonRes({
            MerchantRequestID: `MR_TEST_${pushCounter}`,
            CheckoutRequestID: crx,
            ResponseCode: '0',
            ResponseDescription: 'Success. Request accepted for processing',
            CustomerMessage: 'ok',
          });
        }

        if (url.includes('/mpesa/stkpushquery/v1/query')) {
          const scenario = stagedQueries.get(body.CheckoutRequestID) ?? {};
          if (scenario.reject) throw scenario.reject;
          const code = scenario.resultCode;
          return jsonRes({
            CheckoutRequestID: scenario.checkoutId ?? body.CheckoutRequestID,
            MerchantRequestID: scenario.merchantId ?? body.CheckoutRequestID.replace('ws_CO_TEST_', 'MR_TEST_'),
            ...(code !== undefined ? { ResultCode: code } : {}),
            ResultDesc:
              Number(code) === 0
                ? 'The service request is processed successfully.'
                : 'Request cancelled by user',
            ...(scenario.metadata
              ? { CallbackMetadata: { Item: scenario.metadata } }
              : {}),
          });
        }

        throw new Error(`Unexpected fetch in test: ${url}`);
      });
  });

  afterAll(async () => {
    fetchMock?.mockRestore();
    if (app) await app.close();
    else await moduleRef?.close();
    await mongo?.stop();
  });

  beforeEach(async () => {
    stagedQueries.clear();
    oauthCredentialsUsed.length = 0;
    await Promise.all([
      mpesaTxnModel.deleteMany({}),
      payTxnModel.deleteMany({}),
      orderModel.deleteMany({}),
      shopModel.deleteMany({}),
    ]);
  });

  // ---- fixture helpers ----------------------------------------------------

  async function createShopWithMpesa(suffix: string): Promise<any> {
    return shopModel.create({
      name: `Shop ${suffix}`,
      email: `shop-${suffix}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2)}@test.ke`,
      phone: `+25470000${suffix}`,
      shopId: `SHP-TEST-${suffix}-${Date.now()}`,
      city: 'Nairobi',
      businessType: 'retail',
      mpesaConfig: {
        type: 'paybill',
        shortCode: '174379',
        // Legacy plaintext is allowed only by these sandbox fixtures.
        consumerKey: `key-${suffix}`,
        consumerSecret: `secret-${suffix}`,
        passkey: `passkey-${suffix}`,
        enabled: true,
        verificationStatus: 'verified',
      },
    });
  }

  async function createPendingOrder(shopId: any, suffix: string): Promise<any> {
    return orderModel.create({
      shopId,
      userId: new Types.ObjectId(CASHIER_ID),
      orderNumber: `STK-CONV1-${suffix}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 6)}`,
      items: [],
      subtotal: AMOUNT,
      tax: 0,
      total: AMOUNT,
      status: 'pending',
      paymentStatus: 'unpaid',
      payments: [
        {
          method: 'mpesa',
          amount: AMOUNT,
          status: 'pending',
          initiatedAt: new Date(),
        },
      ],
    });
  }

  async function initiateFor(shop: any, order: any) {
    const result = await multiTenant.initiateSTKPush({
      shopId: shop._id.toString(),
      phoneNumber: '254712345678',
      amount: AMOUNT,
      orderId: order._id.toString(),
      orderNumber: order.orderNumber,
      cashierId: CASHIER_ID,
      cashierName: 'Alice',
    });
    expect(result.success).toBe(true);
    expect(result.checkoutRequestId).toBeTruthy();
    return result;
  }

  async function backdateStkPush(transactionId: any, msAgo = 60_000) {
    await mpesaTxnModel.updateOne(
      { _id: transactionId },
      { $set: { stkPushSentAt: new Date(Date.now() - msAgo) } },
    );
  }

  const reloadTxn = async (id: any) => mpesaTxnModel.findById(id).exec();
  const reloadOrder = async (id: any) => orderModel.findById(id).exec();
  void reloadTxn;
  const paymentRecords = (crx: string) =>
    payTxnModel.find({ mpesaTransactionId: crx }).exec();

  // ---- tests --------------------------------------------------------------

  it('enforces signed sessions, owner-only settings, sandbox pause and shop isolation over HTTP', async () => {
    const shop = await createShopWithMpesa('HTTP');
    const other = await createShopWithMpesa('OTHER');
    const shopId = String(shop._id);
    const api = require('supertest')(app.getHttpServer());
    const jwt = app.get(JwtService);
    const token = (id: string, role = 'cashier', sessionId = 'test-session') =>
      'Bearer ' + jwt.sign({ sub: CASHIER_ID, email: 'test@example.invalid', role, shopId: id, sessionId }, { expiresIn: 120 });
    const cashier = token(shopId);
    const admin = token(shopId, 'admin');
    const config = '/payments/mpesa/config';
    const status = config + '/status';
    await api.get(status).expect(401);
    await api.get(status).set('Authorization', cashier + 'invalid').expect(401);
    const expired = jwt.sign({ sub: CASHIER_ID, shopId, role: 'admin', sessionId: 'test-session' }, { expiresIn: -60 });
    await api.get(status).set('Authorization', 'Bearer ' + expired).expect(401);
    await api.get(status).set('Authorization', token(shopId, 'admin', 'revoked')).expect(401);
    await api.get(config).set('Authorization', cashier).expect(403);
    await api.put(config).set('Authorization', cashier).send({ enabled: true }).expect(403);
    const settings = await api.get(config).set('Authorization', admin).expect(200);
    const publicStatus = await api.get(status).set('Authorization', cashier).expect(200);
    expect(publicStatus.body).toMatchObject({ shopId, canInitiate: false, environment: 'sandbox' });
    for (const response of [settings, publicStatus]) {
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.text).not.toMatch(/consumerKey|consumerSecret|passkey|key-HTTP|secret-HTTP/i);
    }
    const order = await createPendingOrder(shop._id, 'HTTP');
    const before = pushCounter;
    const refused = await api.post('/payments/mpesa/initiate').set('Authorization', cashier)
      .send({ phoneNumber: '254712345678', orderId: String(order._id), amount: AMOUNT }).expect(200);
    expect(refused.body.success).toBe(false);
    expect(pushCounter).toBe(before);
    const payment = await initiateFor(shop, order);
    const path = '/payments/mpesa/status/' + payment.transactionId;
    await api.get(path).set('Authorization', token(String(other._id))).expect(404);
    const own = await api.get(path).set('Authorization', cashier).expect(200);
    expect(own.body).toMatchObject({ orderId: String(order._id), amount: AMOUNT, transactionId: payment.transactionId });
  });

  it('initiation persists a resolvable transaction record (root-cause regression: uppercase PENDING enum save)', async () => {
    const shop = await createShopWithMpesa('A');
    const order = await createPendingOrder(shop._id, 'A');

    const result = await initiateFor(shop, order);

    const txn = await mpesaTxnModel
      .findOne({ checkoutRequestId: result.checkoutRequestId })
      .exec();
    expect(txn).toBeTruthy();
    expect(txn.status).toBe(MpesaTransactionStatus.PENDING);
    expect(txn.shopId.toString()).toBe(shop._id.toString());
    expect(txn.orderId.toString()).toBe(order._id.toString());
    expect(txn.cashierId.toString()).toBe(CASHIER_ID);
    expect(txn.amount).toBe(AMOUNT);
    expect(txn.stkPushSentAt).toBeTruthy();
    expect(txn.expiresAt).toBeTruthy();
  });

  it('callback-driven success converges transaction + payment record + order with correct merchant/cashier attribution', async () => {
    const shop = await createShopWithMpesa('B');
    const order = await createPendingOrder(shop._id, 'B');
    const { checkoutRequestId: crx } = await initiateFor(shop, order);
    stageQuery(crx, { resultCode: 0, metadata: receiptMetadata() });

    const ack = await mpesaService.processCallback(successCallback(crx));
    expect(ack.ResultCode).toBe(0);

    const txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    expect(txn.status).toBe(MpesaTransactionStatus.COMPLETED);
    expect(txn.mpesaReceiptNumber).toBe('SGR51YAB3C');

    const [payment] = await paymentRecords(crx);
    expect(payment).toBeTruthy();
    expect(payment.shopId.toString()).toBe(shop._id.toString());
    expect(payment.orderId.toString()).toBe(order._id.toString());
    expect(payment.cashierId.toString()).toBe(CASHIER_ID);
    expect(payment.cashierName).toBe('Alice');
    expect(payment.paymentMethod).toBe('mpesa');
    expect(payment.amount).toBe(AMOUNT);
    expect(payment.status).toBe('completed');
    expect(payment.mpesaReceiptNumber).toBe('SGR51YAB3C');

    const reloaded = await reloadOrder(order._id);
    expect(reloaded.paymentStatus).toBe('paid');
    expect(reloaded.status).toBe('completed');
    expect(reloaded.payments[0].status).toBe('completed');
    expect(reloaded.payments[0].mpesaReceiptNumber).toBe('SGR51YAB3C');
  });

  it('recovers an interrupted payment projection on repeated confirmed callback', async () => {
    const shop = await createShopWithMpesa('RECOVERY');
    const order = await createPendingOrder(shop._id, 'RECOVERY');
    const { checkoutRequestId: crx } = await initiateFor(shop, order);
    stageQuery(crx, { resultCode: 0, metadata: receiptMetadata() });
    const originalUpdate = orderModel.updateOne.bind(orderModel);
    let interrupted = false;
    const spy = jest.spyOn(orderModel, 'updateOne').mockImplementation((...args: any[]) => {
      if (!interrupted && args[1]?.$set?.paymentStatus === 'paid') {
        interrupted = true;
        return Promise.reject(new Error('simulated projection interruption'));
      }
      return originalUpdate(...args);
    });
    try {
      await mpesaService.processCallback(successCallback(crx));
      expect(interrupted).toBe(true);
      expect((await reloadOrder(order._id)).status).toBe('pending');
      expect(await paymentRecords(crx)).toHaveLength(1);
      await mpesaService.processCallback(successCallback(crx));
      expect((await reloadOrder(order._id)).status).toBe('completed');
      expect(await paymentRecords(crx)).toHaveLength(1);
    } finally { spy.mockRestore(); }
  });

  it('duplicate callback is idempotent — the same financial transaction cannot be credited twice', async () => {
    const shop = await createShopWithMpesa('C');
    const order = await createPendingOrder(shop._id, 'C');
    const { checkoutRequestId: crx } = await initiateFor(shop, order);
    stageQuery(crx, { resultCode: 0, metadata: receiptMetadata() });

    await mpesaService.processCallback(successCallback(crx));
    const secondAck = await mpesaService.processCallback(successCallback(crx));
    expect(secondAck.ResultDesc).toBe('Already processed');

    const records = await paymentRecords(crx);
    expect(records).toHaveLength(1);

    const reloaded = await reloadOrder(order._id);
    expect(reloaded.status).toBe('completed');
    expect(reloaded.payments).toHaveLength(1);
  });

  it('forged success callback is rejected by provider verification — no credit, intent released', async () => {
    const shop = await createShopWithMpesa('D');
    const order = await createPendingOrder(shop._id, 'D');
    const { checkoutRequestId: crx } = await initiateFor(shop, order);
    stageQuery(crx, { resultCode: 1032 });

    const ack = await mpesaService.processCallback(successCallback(crx));
    expect(ack.ResultCode).toBe(0);

    const txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    expect(txn.status).toBe(MpesaTransactionStatus.FAILED);
    expect(txn.errorCategory).toBe('callback_verification_failed');

    expect(await paymentRecords(crx)).toHaveLength(0);

    const reloaded = await reloadOrder(order._id);
    expect(reloaded.status).toBe('pending');
    expect(reloaded.paymentStatus).toBe('unpaid');
    expect(reloaded.payments[0].status).toBe('failed');
  });

  it('callback for an unknown CheckoutRequestID is acknowledged without any state change', async () => {
    const shop = await createShopWithMpesa('E');
    await createPendingOrder(shop._id, 'E');

    const ack = await mpesaService.processCallback(
      successCallback('ws_CO_UNKNOWN'),
    );
    expect(ack.ResultCode).toBe(0);
    expect(await mpesaTxnModel.countDocuments({})).toBe(0);
    expect(await payTxnModel.countDocuments({})).toBe(0);
  });

  it('rejected payment (provider-confirmed failure callback) settles FAILED and releases the order intent', async () => {
    const shop = await createShopWithMpesa('F');
    const order = await createPendingOrder(shop._id, 'F');
    const { checkoutRequestId: crx } = await initiateFor(shop, order);
    stageQuery(crx, { resultCode: 1032 });

    await mpesaService.processCallback(failureCallback(crx, 1032));

    const txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    expect(txn.status).toBe(MpesaTransactionStatus.FAILED);
    expect(txn.mpesaResultCode).toBe(1032);
    expect(await paymentRecords(crx)).toHaveLength(0);

    const reloaded = await reloadOrder(order._id);
    expect(reloaded.payments[0].status).toBe('failed');
    expect(reloaded.status).toBe('pending');
  });

  it('delayed payment: unverified success claim stays pending, scheduled reconciliation settles it later', async () => {
    const shop = await createShopWithMpesa('G');
    const order = await createPendingOrder(shop._id, 'G');
    const { checkoutRequestId: crx } = await initiateFor(shop, order);

    // Provider still deciding when the callback arrives (DS timeout verdict)
    stageQuery(crx, { resultCode: 1037 });
    await mpesaService.processCallback(successCallback(crx));

    let txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    expect(txn.status).toBe(MpesaTransactionStatus.PENDING);
    expect(txn.errorCategory).toBe('callback_unverified');
    expect(await paymentRecords(crx)).toHaveLength(0);

    // Later, the scheduled reconciliation queries the provider: success.
    stageQuery(crx, { resultCode: 0, metadata: receiptMetadata('RECONC01') });
    await backdateStkPush(txn._id);
    await reconciliation.reconcilePendingTransactions();

    txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    expect(txn.status).toBe(MpesaTransactionStatus.COMPLETED);
    expect(txn.mpesaReceiptNumber).toBe('RECONC01');
    expect(txn.recoveredViaQuery).toBe(true);

    const [payment] = await paymentRecords(crx);
    expect(payment.mpesaReceiptNumber).toBe('RECONC01');
    const reloaded = await reloadOrder(order._id);
    expect(reloaded.paymentStatus).toBe('paid');
    expect(reloaded.status).toBe('completed');
  });

  it('failed provider lookup keeps the transaction pending; a later reconciliation retry settles it', async () => {
    const shop = await createShopWithMpesa('H');
    const order = await createPendingOrder(shop._id, 'H');
    const { checkoutRequestId: crx } = await initiateFor(shop, order);

    stageQuery(crx, { reject: new Error('network unreachable') });
    await mpesaService.processCallback(successCallback(crx));

    let txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    expect(txn.status).toBe(MpesaTransactionStatus.PENDING);
    expect(await paymentRecords(crx)).toHaveLength(0);

    await backdateStkPush(txn._id);
    await reconciliation.reconcilePendingTransactions();
    txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    expect(txn.status).toBe(MpesaTransactionStatus.PENDING);
    expect(txn.queryCount).toBe(1);

    // Retry succeeds
    stageQuery(crx, { resultCode: 0, metadata: receiptMetadata('RETRY01') });
    await reconciliation.reconcilePendingTransactions();

    txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    expect(txn.status).toBe(MpesaTransactionStatus.COMPLETED);
    const [payment] = await paymentRecords(crx);
    expect(payment.mpesaReceiptNumber).toBe('RETRY01');
    const reloaded = await reloadOrder(order._id);
    expect(reloaded.paymentStatus).toBe('paid');
  });

  it('only an independently correlated status query can backfill a missing receipt', async () => {
    const shop = await createShopWithMpesa('I');
    const order = await createPendingOrder(shop._id, 'I');
    const { checkoutRequestId: crx } = await initiateFor(shop, order);

    // Provider confirms success but the query response carries NO metadata
    stageQuery(crx, { resultCode: 0 });
    let txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    await backdateStkPush(txn._id);
    await reconciliation.reconcilePendingTransactions();

    txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    expect(txn.status).toBe(MpesaTransactionStatus.COMPLETED);
    expect(txn.mpesaReceiptNumber).toBeFalsy();

    // Convergence happened WITHOUT the receipt — money→order binding intact
    const [payment] = await paymentRecords(crx);
    expect(payment).toBeTruthy();
    expect(payment.mpesaReceiptNumber).toBeFalsy();
    let reloaded = await reloadOrder(order._id);
    expect(reloaded.paymentStatus).toBe('paid');
    expect(reloaded.status).toBe('completed');

    expect(reloaded.payments[0].mpesaCheckoutRequestId).toBe(crx);
    // A historical allocation on the same sale must never inherit the receipt.
    await orderModel.updateOne({ _id: order._id }, {
      $push: { payments: { method: 'mpesa', amount: AMOUNT, status: 'failed', mpesaCheckoutRequestId: 'other' } },
    });

    // Unsigned callbacks cannot add a reference, even to an existing success.
    await mpesaService.processCallback(successCallback(crx, 'UNTRUSTED'));
    expect((await reloadTxn(txn._id)).mpesaReceiptNumber).toBeFalsy();
    expect((await paymentRecords(crx))[0].mpesaReceiptNumber).toBeFalsy();
    expect((await reloadOrder(order._id)).payments[0].mpesaReceiptNumber).toBeFalsy();

    stageQuery(crx, { resultCode: 0, metadata: receiptMetadata('SGR51YAB3C') });
    const ack = await mpesaService.processCallback(successCallback(crx, 'UNTRUSTED'));
    expect(ack.ResultDesc).toBe('Already processed');

    txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    expect(txn.mpesaReceiptNumber).toBe('SGR51YAB3C');
    const records = await paymentRecords(crx);
    expect(records).toHaveLength(1);
    expect(records[0].mpesaReceiptNumber).toBe('SGR51YAB3C');
    reloaded = await reloadOrder(order._id);
    expect(reloaded.payments[0].mpesaReceiptNumber).toBe('SGR51YAB3C');
    expect(reloaded.payments[1].mpesaReceiptNumber).toBeUndefined();
  });

  it('requires fresh provider evidence before creating a payment from an unverified legacy completion', async () => {
    const shop = await createShopWithMpesa('OLD');
    const order = await createPendingOrder(shop._id, 'OLD');
    const { checkoutRequestId: crx } = await initiateFor(shop, order);
    await mpesaTxnModel.updateOne({ checkoutRequestId: crx }, {
      $set: { status: 'completed', mpesaReceiptNumber: 'UNPROVEN' },
    });
    stageQuery(crx, { reject: new Error('provider unavailable') });
    await mpesaService.processCallback(successCallback(crx, 'UNPROVEN'));
    expect(await paymentRecords(crx)).toHaveLength(0);
    expect((await reloadOrder(order._id)).paymentStatus).toBe('unpaid');
    stageQuery(crx, { resultCode: 0 });
    await mpesaService.processCallback(successCallback(crx, 'UNPROVEN'));
    expect(await paymentRecords(crx)).toHaveLength(1);
    const repaired = await reloadOrder(order._id);
    expect(repaired.paymentStatus).toBe('paid');
    expect(repaired.payments[0].mpesaReceiptNumber).toBeUndefined();
  });

  it('repairs a verified receiptless order during an outage without copying an unproven ledger receipt', async () => {
    const shop = await createShopWithMpesa('LEDGER');
    const order = await createPendingOrder(shop._id, 'LEDGER');
    const { checkoutRequestId: crx } = await initiateFor(shop, order);
    stageQuery(crx, { resultCode: 0 });
    await mpesaService.processCallback(successCallback(crx));
    await payTxnModel.updateOne({ mpesaTransactionId: crx }, { $set: { mpesaReceiptNumber: 'UNPROVEN' } });
    await orderModel.updateOne({ _id: order._id }, {
      $set: { status: 'pending', paymentStatus: 'unpaid', 'payments.0.status': 'pending' },
    });
    stageQuery(crx, { reject: new Error('provider unavailable') });
    await mpesaService.processCallback(successCallback(crx));
    const repaired = await reloadOrder(order._id);
    expect(repaired.paymentStatus).toBe('paid');
    expect(repaired.payments[0].mpesaReceiptNumber).toBeUndefined();
    const records = await paymentRecords(crx);
    expect(records).toHaveLength(1);
    expect(records[0].mpesaReceiptNumber).toBe('UNPROVEN');
  });

  it('credits only provider evidence across success, failure and replay claims', async () => {
    const shop = await createShopWithMpesa('PRV');
    const order = await createPendingOrder(shop._id, 'PRV');
    const { checkoutRequestId: crx } = await initiateFor(shop, order);
    const callback = successCallback(crx, 'UNTRUSTED');
    callback.Body.stkCallback.ResultDesc = 'Unverified description';
    stageQuery(crx, { resultCode: '0', metadata: receiptMetadata('AUTHENTIC') });
    await mpesaService.processCallback(callback);
    await mpesaService.processCallback(failureCallback(crx));
    await mpesaService.processCallback(successCallback(crx, 'UNTRUSTED2'));
    const row = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).select('+callbackPayload');
    expect(row).toMatchObject({ status: 'completed', mpesaReceiptNumber: 'AUTHENTIC', receiptSource: 'provider-query' });
    expect(row.callbackPayload).toBeUndefined();
    expect(row.mpesaResultDesc).not.toBe('Unverified description');
    const records = await paymentRecords(crx);
    expect(records).toHaveLength(1);
    expect(records[0].mpesaReceiptNumber).toBe('AUTHENTIC');
    expect((await reloadOrder(order._id)).payments[0].mpesaReceiptNumber).toBe('AUTHENTIC');
  });

  it('retains an unresolved order on inconsistent IDs, amounts or malformed provider results', async () => {
    const shop = await createShopWithMpesa('BAD');
    const order = await createPendingOrder(shop._id, 'BAD');
    const { checkoutRequestId: crx } = await initiateFor(shop, order);
    const wrong = successCallback(crx);
    wrong.Body.stkCallback.MerchantRequestID = 'unrelated';
    stageQuery(crx, { resultCode: 0 });
    const calls = fetchMock.mock.calls.length;
    await mpesaService.processCallback(wrong);
    expect(fetchMock.mock.calls.length).toBe(calls);
    for (const scenario of [
      { resultCode: 0, checkoutId: 'other' },
      { resultCode: 1032, merchantId: 'other' },
      { resultCode: 0, metadata: receiptMetadata('BADCREDIT', AMOUNT - 1) },
      ...[false, true, [], {}, ' ', '0x0', '0.0', null, '1032x'].map(resultCode => ({ resultCode })),
    ]) {
      stageQuery(crx, scenario);
      await mpesaService.processCallback(successCallback(crx));
      const row = await mpesaTxnModel.findOne({ checkoutRequestId: crx });
      expect(row.status).toBe('pending');
      expect(row.mpesaReceiptNumber).toBeUndefined();
      expect(row.mpesaResultCode).toBeUndefined();
      expect(await paymentRecords(crx)).toHaveLength(0);
      expect((await reloadOrder(order._id)).payments[0].status).toBe('pending');
    }
  });

  it('isolates transaction controls and order history between shops', async () => {
    const shop = await createShopWithMpesa('OWN');
    const other = await createShopWithMpesa('FOREIGN');
    const order = await createPendingOrder(shop._id, 'OWN');
    const { transactionId, checkoutRequestId: crx } = await initiateFor(shop, order);
    const reserved = await mpesaTxnModel.findOne({ checkoutRequestId: crx });
    expect(transactionId).toEqual(String(reserved._id));
    expect(String(reserved.shopId)).toEqual(String(shop._id));
    await expect(mpesaService.assertOwnedTransaction(String(other._id), transactionId!)).rejects.toThrow('Transaction not found');
    await expect(mpesaService.assertOwnedTransaction(String(shop._id), transactionId!)).resolves.toBeUndefined();
    stageQuery(crx, { resultCode: 0 });
    await mpesaService.processCallback(failureCallback(crx));
    const history = moduleRef.get(PaymentTransactionService);
    expect(await history.getTransactionsByOrderId(String(other._id), String(order._id))).toHaveLength(0);
    expect(await history.getTransactionsByOrderId(String(shop._id), String(order._id))).toHaveLength(1);
  });

  it('ambiguous provider outcome (missing ResultCode) is never treated as success or failure', async () => {
    const shop = await createShopWithMpesa('J');
    const order = await createPendingOrder(shop._id, 'J');
    const { checkoutRequestId: crx } = await initiateFor(shop, order);

    stageQuery(crx, {}); // no ResultCode at all
    let txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    await backdateStkPush(txn._id);
    await reconciliation.reconcilePendingTransactions();

    txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    expect(txn.status).toBe(MpesaTransactionStatus.PENDING);
    expect(await paymentRecords(crx)).toHaveLength(0);
    const reloaded = await reloadOrder(order._id);
    expect(reloaded.paymentStatus).toBe('unpaid');
    expect(reloaded.payments[0].status).toBe('pending');
  });

  it('expired transaction is rescued by post-expiry reconciliation when the provider confirms success', async () => {
    const shop = await createShopWithMpesa('K');
    const order = await createPendingOrder(shop._id, 'K');
    const { checkoutRequestId: crx } = await initiateFor(shop, order);

    // Expire without any callback
    await mpesaTxnModel.updateOne(
      { checkoutRequestId: crx },
      { $set: { expiresAt: new Date(Date.now() - 60_000) } },
    );
    await reconciliation.expireOldTransactions();
    let txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    expect(txn.status).toBe(MpesaTransactionStatus.EXPIRED);

    // The customer actually paid just before expiry — provider confirms.
    stageQuery(crx, { resultCode: 0, metadata: receiptMetadata('LATE001') });
    await reconciliation.reconcileRecentlyExpiredTransactions();

    txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    expect(txn.status).toBe(MpesaTransactionStatus.COMPLETED);
    expect(txn.mpesaReceiptNumber).toBe('LATE001');

    const [payment] = await paymentRecords(crx);
    expect(payment.mpesaReceiptNumber).toBe('LATE001');
    const reloaded = await reloadOrder(order._id);
    expect(reloaded.paymentStatus).toBe('paid');
    expect(reloaded.status).toBe('completed');
  });

  it('post-expiry reconciliation marks a definitive provider failure as FAILED and releases the intent', async () => {
    const shop = await createShopWithMpesa('L');
    const order = await createPendingOrder(shop._id, 'L');
    const { checkoutRequestId: crx } = await initiateFor(shop, order);

    await mpesaTxnModel.updateOne(
      { checkoutRequestId: crx },
      { $set: { expiresAt: new Date(Date.now() - 60_000) } },
    );
    await reconciliation.expireOldTransactions();

    stageQuery(crx, { resultCode: 1032 });
    await reconciliation.reconcileRecentlyExpiredTransactions();

    const txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    expect(txn.status).toBe(MpesaTransactionStatus.FAILED);
    expect(await paymentRecords(crx)).toHaveLength(0);
    const reloaded = await reloadOrder(order._id);
    expect(reloaded.payments[0].status).toBe('failed');
  });

  it('concurrent callback + reconciliation settlement cannot double-credit (unique provider index)', async () => {
    const shop = await createShopWithMpesa('M');
    const order = await createPendingOrder(shop._id, 'M');
    const { checkoutRequestId: crx } = await initiateFor(shop, order);
    stageQuery(crx, { resultCode: 0, metadata: receiptMetadata('RACE001') });

    let txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    await backdateStkPush(txn._id);

    await Promise.all([
      mpesaService.processCallback(successCallback(crx, 'RACE001')),
      reconciliation.reconcilePendingTransactions(),
    ]);

    const records = await paymentRecords(crx);
    expect(records).toHaveLength(1);
    expect(records[0].mpesaReceiptNumber).toBe('RACE001');

    txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    expect(txn.status).toBe(MpesaTransactionStatus.COMPLETED);
    const reloaded = await reloadOrder(order._id);
    expect(reloaded.paymentStatus).toBe('paid');
    expect(reloaded.status).toBe('completed');
  });

  it("settlement queries the provider with the SHOP's own Daraja credentials (merchant-specific)", async () => {
    const shop = await createShopWithMpesa('N');
    const order = await createPendingOrder(shop._id, 'N');
    const { checkoutRequestId: crx } = await initiateFor(shop, order);
    stageQuery(crx, { resultCode: 0, metadata: receiptMetadata() });

    let txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    await backdateStkPush(txn._id);
    await reconciliation.reconcilePendingTransactions();

    // OAuth Basic credentials used by the STK query must be the shop's own
    expect(oauthCredentialsUsed).toContain('key-N:secret-N');
    txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    expect(txn.status).toBe(MpesaTransactionStatus.COMPLETED);
  });

  it("tenant isolation: another shop's query can never settle a foreign transaction", async () => {
    const shopA = await createShopWithMpesa('P');
    const shopB = await createShopWithMpesa('Q');
    const orderA = await createPendingOrder(shopA._id, 'P');
    const { checkoutRequestId: crx } = await initiateFor(shopA, orderA);
    stageQuery(crx, { resultCode: 0, metadata: receiptMetadata() });

    const verdict = await multiTenant.querySTKStatus(
      shopB._id.toString(),
      crx,
      { converge: true },
    );

    expect(verdict.success).toBe(false);
    const txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    expect(txn.status).toBe(MpesaTransactionStatus.PENDING);
    expect(await paymentRecords(crx)).toHaveLength(0);
    const reloaded = await reloadOrder(orderA._id);
    expect(reloaded.paymentStatus).toBe('unpaid');
  });

  it('concurrent reservations for one order dispatch at most one mocked provider request', async () => {
    const shop = await createShopWithMpesa('R0');
    const order = await createPendingOrder(shop._id, 'R0');
    const params = { shopId: String(shop._id), orderId: String(order._id), orderNumber: order.orderNumber, amount: AMOUNT, phoneNumber: '254712345678', cashierId: CASHIER_ID };
    const before = pushCounter;
    const results = await Promise.all([multiTenant.initiateSTKPush(params), multiTenant.initiateSTKPush(params)]);
    expect(results.filter(r => r.success)).toHaveLength(1);
    expect(results.filter(r => r.unresolved)).toHaveLength(1);
    expect(results[0].transactionId).toBeTruthy();
    expect(results[0].transactionId).toBe(results[1].transactionId);
    expect(pushCounter - before).toBe(1);
    expect(await mpesaTxnModel.countDocuments({ shopId: shop._id, orderId: order._id })).toBe(1);
  });

  it('never dispatches after loss of a commit acknowledgement, even on replay', async () => {
    const shop = await createShopWithMpesa('ACK');
    const order = await createPendingOrder(shop._id, 'ACK');
    const before = pushCounter;
    const commit = connection.transaction.bind(connection);
    const fault = jest.spyOn(connection, 'transaction').mockImplementationOnce(async (fn, options) => {
      await commit(fn, options);
      throw new Error('fixture: acknowledgement lost after commit');
    });
    try {
      const params = { shopId: String(shop._id), orderId: String(order._id), orderNumber: order.orderNumber, amount: AMOUNT, phoneNumber: '254712345678', cashierId: CASHIER_ID };
      const result = await multiTenant.initiateSTKPush(params);
      expect(result).toMatchObject({ success: false, unresolved: true });
      const saved = await mpesaTxnModel.findOne({ shopId: shop._id, orderId: order._id });
      expect(saved.status).toBe(MpesaTransactionStatus.CREATED);
      expect(String(saved.cashierId)).toBe(CASHIER_ID);
      expect(saved.cashierName).toBe('Cashier');
      expect(result.transactionId).toBe(String(saved._id));
      await expect(multiTenant.initiateSTKPush(params)).resolves.toMatchObject({
        success: false, unresolved: true, transactionId: result.transactionId,
      });
      expect(pushCounter).toBe(before);
    } finally {
      fault.mockRestore();
    }
  });

  it('rewraps only authenticated, disabled and drained records with fresh verification required', async () => {
    const shop = await createShopWithMpesa('ROTATE');
    const shopId = String(shop._id);
    const enc = moduleRef.get(MpesaEncryptionService);
    const secrets = { consumerKey: 'sample-key', consumerSecret: 'sample-secret', passkey: 'sample-pass' };
    const bound: Record<string, unknown> = {
      shortCode: '174379', enabled: false, routingRevision: 'v1', credentialBindingVersion: 1,
      verificationStatus: 'verified', verifiedEnvironment: 'sandbox',
    };
    for (const [field, value] of Object.entries(secrets)) {
      const encrypted = enc.encrypt(value, JSON.stringify(['smartduka', 'mpesa', 'shop-credential-v1', shopId, field]));
      bound[field] = encrypted.encrypted;
      bound[field + 'Iv'] = encrypted.iv;
      bound[field + 'Tag'] = encrypted.tag;
    }
    await shopModel.updateOne({ _id: shop._id }, { $set: { mpesaConfig: bound } });
    const before = fetchMock.mock.calls.length;
    await multiTenant.rewrapShopCredentials(shopId);
    expect(fetchMock.mock.calls.length).toBe(before);
    const saved = (await shopModel.findById(shop._id).select('+mpesaConfig').lean()).mpesaConfig;
    expect(saved).toMatchObject({ credentialBindingVersion: 2, credentialKeyId: 'next', enabled: false, verificationStatus: 'pending' });
    expect(saved.routingRevision).not.toBe('v1');
    expect(saved.verifiedEnvironment).toBeUndefined();
    expect(enc.decryptShopCredentials(shopId, saved)).toEqual(secrets);
    expect(await shopModel.findById(shop._id).lean()).not.toHaveProperty('mpesaConfig');
    expect(JSON.stringify(await multiTenant.getMpesaConfigStatus(shopId))).not.toContain(secrets.consumerKey);
    await expect(multiTenant.verifyShopMpesaCredentials(shopId)).resolves.toMatchObject({ success: true });
    await multiTenant.updateShopMpesaConfig(shopId, { enabled: true });
    await expect(multiTenant.rewrapShopCredentials(shopId)).rejects.toThrow('Disable merchant checkout');
    const order = await createPendingOrder(shop._id, 'ROTATE');
    const { transactionId } = await initiateFor(shop, order);
    await multiTenant.updateShopMpesaConfig(shopId, { enabled: false });
    for (const status of ['pending', 'expired', 'created']) {
      await mpesaTxnModel.updateOne({ _id: transactionId }, { $set: { status } });
      await expect(multiTenant.rewrapShopCredentials(shopId)).rejects.toThrow('Resolve outstanding');
    }
    const preserved = (await shopModel.findById(shop._id).select('+mpesaConfig').lean()).mpesaConfig;
    expect(preserved.credentialSetId).toBe(saved.credentialSetId);
  });

  it('does not promote unbound credentials and supports controlled full replacement', async () => {
    const shop = await createShopWithMpesa('OLD');
    const shopId = String(shop._id);
    await multiTenant.updateShopMpesaConfig(shopId, { enabled: false });
    await expect(multiTenant.rewrapShopCredentials(shopId)).rejects.toThrow('secure replacement');
    await expect(multiTenant.updateShopMpesaConfig(shopId, { consumerKey: 'partial' })).rejects.toThrow('all three');
    const updated = await multiTenant.updateShopMpesaConfig(shopId, {
      consumerKey: 'fixture-new-key', consumerSecret: 'fixture-new-secret', passkey: 'fixture-new-pass',
    });
    expect(updated?.mpesaConfig).toMatchObject({ credentialBindingVersion: 2, credentialKeyId: 'next', verificationStatus: 'pending' });
    expect(updated?.mpesaConfig?.consumerKey).not.toBe('fixture-new-key');
  });

  it('rolls back the shared fence if the transaction attempt cannot be persisted', async () => {
    const shop = await createShopWithMpesa('R4');
    const order = await createPendingOrder(shop._id, 'R4');
    const before = pushCounter;
    const baseline = await shopModel.findById(shop._id).exec();
    const save = jest.spyOn(mpesaTxnModel.prototype, 'save').mockRejectedValueOnce(new Error('fixture write failure'));
    try {
      await expect(multiTenant.initiateSTKPush({ shopId: String(shop._id), orderId: String(order._id), orderNumber: order.orderNumber, amount: AMOUNT, phoneNumber: '254712345678', cashierId: CASHIER_ID })).rejects.toThrow('No payment was sent');
      const after = await shopModel.findById(shop._id).exec();
      expect(after.mpesaAuthorityRevision).toBe(baseline.mpesaAuthorityRevision);
      expect(await mpesaTxnModel.countDocuments({ shopId: shop._id, orderId: order._id })).toBe(0);
      expect(pushCounter).toBe(before);
    } finally { save.mockRestore(); }
  });

  it('stale pre-reservation configuration is rejected after a concurrent disable', async () => {
    const shop = await createShopWithMpesa('R3');
    const order = await createPendingOrder(shop._id, 'R3');
    const before = pushCounter;
    const original = multiTenant.getAccessToken.bind(multiTenant);
    const spy = jest.spyOn(multiTenant, 'getAccessToken').mockImplementationOnce(async (...args) => {
      await multiTenant.updateShopMpesaConfig(String(shop._id), { enabled: false });
      return original(...args);
    });
    try {
      await expect(multiTenant.initiateSTKPush({ shopId: String(shop._id), orderId: String(order._id), orderNumber: order.orderNumber, amount: AMOUNT, phoneNumber: '254712345678', cashierId: CASHIER_ID })).rejects.toThrow('No payment was sent');
      expect(pushCounter).toBe(before);
      expect(await mpesaTxnModel.countDocuments({ shopId: shop._id, orderId: order._id })).toBe(0);
    } finally { spy.mockRestore(); }
  });

  it('refuses routing changes while a merchant has a pending provider attempt', async () => {
    const shop = await createShopWithMpesa('R1');
    const order = await createPendingOrder(shop._id, 'R1');
    await initiateFor(shop, order);
    await expect(multiTenant.updateShopMpesaConfig(String(shop._id), { shortCode: '999999' })).rejects.toThrow('Resolve outstanding M-Pesa payments');
    const saved = await shopModel.findById(shop._id).select('+mpesaConfig').exec();
    expect(saved?.mpesaConfig?.shortCode).toBe('174379');
  });

  it('does not query or settle when the recorded routing revision disagrees with the current shop', async () => {
    const shop = await createShopWithMpesa('R2');
    await shopModel.updateOne({ _id: shop._id }, { $set: { 'mpesaConfig.routingRevision': 'fixture-old' } });
    const order = await createPendingOrder(shop._id, 'R2');
    const { checkoutRequestId: crx } = await initiateFor(shop, order);
    await shopModel.updateOne({ _id: shop._id }, { $set: { 'mpesaConfig.routingRevision': 'fixture-new' } });
    stageQuery(crx, { resultCode: 0, metadata: receiptMetadata() });
    const result = await multiTenant.querySTKStatus(String(shop._id), crx!, { converge: true });
    expect(result).toMatchObject({ success: false, status: 'PENDING' });
    expect((await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec())?.status).toBe(MpesaTransactionStatus.PENDING);
    expect(await paymentRecords(crx)).toHaveLength(0);
    expect((await reloadOrder(order._id)).paymentStatus).toBe('unpaid');
  });

  it('manual reconciliation (reconcileTransaction) settles a pending transaction with full convergence', async () => {
    const shop = await createShopWithMpesa('R');
    const order = await createPendingOrder(shop._id, 'R');
    const { checkoutRequestId: crx } = await initiateFor(shop, order);
    stageQuery(crx, { resultCode: 0, metadata: receiptMetadata('MANUAL01') });

    const txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    const result = await reconciliation.reconcileTransaction(
      txn._id.toString(),
    );
    expect(result.success).toBe(true);
    expect(result.status).toBe(MpesaTransactionStatus.COMPLETED);

    const [payment] = await paymentRecords(crx);
    expect(payment.mpesaReceiptNumber).toBe('MANUAL01');
    const reloaded = await reloadOrder(order._id);
    expect(reloaded.paymentStatus).toBe('paid');
  });

  it('MPESA_PAYMENTS_PAUSED=true blocks NEW initiation; existing pending payments still settle', async () => {
    const shop = await createShopWithMpesa('S');
    const order = await createPendingOrder(shop._id, 'S');
    const { checkoutRequestId: crx } = await initiateFor(shop, order);
    await backdateStkPush(
      (await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec())._id,
    );

    configValues.MPESA_PAYMENTS_PAUSED = 'true';
    try {
      const pausedOrder = await createPendingOrder(shop._id, 'S2');
      await expect(
        multiTenant.initiateSTKPush({
          shopId: shop._id.toString(),
          phoneNumber: '254712345678',
          amount: AMOUNT,
          orderId: pausedOrder._id.toString(),
          orderNumber: pausedOrder.orderNumber,
          cashierId: CASHIER_ID,
          cashierName: 'Alice',
        }),
      ).rejects.toThrow(/paused/i);
      expect(await mpesaTxnModel.countDocuments({})).toBe(1); // no new record
    } finally {
      configValues.MPESA_PAYMENTS_PAUSED = 'false';
    }

    // The already-pending payment still settles while initiation is paused.
    stageQuery(crx, { resultCode: 0, metadata: receiptMetadata('PAUSED01') });
    await reconciliation.reconcilePendingTransactions();

    const txn = await mpesaTxnModel.findOne({ checkoutRequestId: crx }).exec();
    expect(txn.status).toBe(MpesaTransactionStatus.COMPLETED);
    const reloaded = await reloadOrder(order._id);
    expect(reloaded.paymentStatus).toBe('paid');
  });

  it('MPESA-CANARY-GATE1: unset pause + canary allowlist → canary shop initiates, every other shop blocked', async () => {
    const canaryShop = await createShopWithMpesa('C1');
    const otherShop = await createShopWithMpesa('O1');
    const canaryOrder = await createPendingOrder(canaryShop._id, 'C1');
    const otherOrder = await createPendingOrder(otherShop._id, 'O1');

    // Simulate the DEPLOYED fail-closed default: the pause variable is
    // UNSET, and only the allowlisted canary shop is permitted.
    delete configValues.MPESA_PAYMENTS_PAUSED;
    configValues.MPESA_CANARY_SHOP_IDS = canaryShop._id.toString();
    try {
      const { checkoutRequestId } = await initiateFor(canaryShop, canaryOrder);
      expect(checkoutRequestId).toBeTruthy();

      await expect(
        multiTenant.initiateSTKPush({
          shopId: otherShop._id.toString(),
          phoneNumber: '254712345678',
          amount: AMOUNT,
          orderId: otherOrder._id.toString(),
          orderNumber: otherOrder.orderNumber,
          cashierId: CASHIER_ID,
          cashierName: 'Alice',
        }),
      ).rejects.toThrow(/paused/i);
    } finally {
      delete configValues.MPESA_CANARY_SHOP_IDS;
      configValues.MPESA_PAYMENTS_PAUSED = 'false';
    }
  });

  it('MPESA-CANARY-GATE1: EMERGENCY hard pause (true) overrides the canary allowlist', async () => {
    const canaryShop = await createShopWithMpesa('C2');
    const canaryOrder = await createPendingOrder(canaryShop._id, 'C2');

    configValues.MPESA_PAYMENTS_PAUSED = 'true';
    configValues.MPESA_CANARY_SHOP_IDS = canaryShop._id.toString();
    try {
      await expect(
        multiTenant.initiateSTKPush({
          shopId: canaryShop._id.toString(),
          phoneNumber: '254712345678',
          amount: AMOUNT,
          orderId: canaryOrder._id.toString(),
          orderNumber: canaryOrder.orderNumber,
          cashierId: CASHIER_ID,
          cashierName: 'Alice',
        }),
      ).rejects.toThrow(/paused/i);
      expect(await mpesaTxnModel.countDocuments({})).toBe(0); // no new record
    } finally {
      delete configValues.MPESA_CANARY_SHOP_IDS;
      configValues.MPESA_PAYMENTS_PAUSED = 'false';
    }
  });
});
