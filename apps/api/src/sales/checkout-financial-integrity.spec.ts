import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken, getConnectionToken } from '@nestjs/mongoose';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { SalesService } from './sales.service';
import { Order } from './schemas/order.schema';
import { Shop } from '../shops/schemas/shop.schema';
import { InventoryService } from '../inventory/inventory.service';
import { ActivityService } from '../activity/activity.service';
import { PaymentTransactionService } from '../payments/services/payment-transaction.service';
import { CacheService } from '../common/services/cache.service';
import { ShopSettingsService } from '../shop-settings/shop-settings.service';
import { TransactionService } from '../common/services/transaction.service';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { CustomersService } from '../customers/customers.service';
import { ShiftsService } from '../shifts/shifts.service';

jest.mock('nanoid', () => ({
  nanoid: () => 'JD2PTR',
}));

/**
 * SMARTDUKA QUALITY-CORE1 — P0 FINANCIAL INTEGRITY REGRESSION SHIELD
 *
 * Production incident (23 Oct 2026, orders STK-2026-JD2PTR / STK-2026-ERIQ05):
 *   Orders page total ......... KES 933.80
 *   Payments page recorded .... KES 805.00 (Completed)
 *   Order payment badge ....... Partial
 *   Difference ................ KES 128.80 = exactly 16% of 805.00 (VAT)
 *
 * Root cause proven by these fixtures:
 *   The POS client computed the payable amount from its own (possibly absent)
 *   tax settings and sent it as the payment allocation. The server recomputed
 *   the total independently (shop settings: VAT 16% additive) and persisted the
 *   client amount as the tender without reconciling it against the
 *   server-authoritative total. The customer was charged the pre-tax amount
 *   while the order carried the tax-inclusive total — a silent, permanent
 *   phantom receivable born 'completed'.
 *
 * Contract under test (the fix):
 *   R1  External (mpesa/stripe) allocation amounts are SERVER-DERIVED from the
 *       payable balance; client-sent external amounts are tamper hints only.
 *   R2  A checkout whose confirmed non-external tender does not cover the
 *       payable total and carries no external allocation to cover the
 *       remainder is REJECTED — no silent phantom receivable.
 *   R3  Tax is computed server-side per rate group (exempt products, category
 *       overrides, zero-rated, inclusive pricing) with 2-decimal rounding.
 */
describe('QUALITY-CORE1 checkout financial integrity', () => {
  let service: SalesService;
  let orderCtorArgs: any[];
  let paymentTxnArgs: any[];
  let inventoryService: any;
  let shopSettingsService: any;
  let loyaltyService: any;

  const SHOP = '507f1f77bcf86cd799439011';
  const USER_A = '507f1f77bcf86cd799439012';
  const PRODUCT = '507f1f77bcf86cd799439031';
  const PRODUCT_B = '507f1f77bcf86cd799439032';
  const CATEGORY = '507f1f77bcf86cd799439081';

  // The exact incident numbers.
  const INCIDENT_SUBTOTAL = 805; // KES 805.00 shelf subtotal
  const INCIDENT_TAX = 128.8; // 16% VAT
  const INCIDENT_TOTAL = 933.8; // KES 933.80

  async function boot(
    overrides: {
      products?: Record<string, any>;
      settings?: any;
      loyaltyRedeem?: jest.Mock;
      findOneResult?: any;
      airtelIndexReady?: boolean;
      duplicateAirtelReceipt?: boolean;
      duplicatePochiReceipt?:boolean;
      projectionFailure?:boolean;
    } = {},
  ) {
    orderCtorArgs = [];
    paymentTxnArgs = [];

    const products = overrides.products ?? {
      [PRODUCT]: {
        _id: PRODUCT,
        shopId: SHOP,
        name: 'Incident Basket Item',
        price: INCIDENT_SUBTOTAL,
        cost: 500,
        stock: 10,
      },
    };

    const mockOrderModel: any = jest.fn().mockImplementation((arg: any) => {
      orderCtorArgs.push(arg);
      const doc = {
        _id: '507f1f77bcf86cd799439060',
        ...arg,
        save: jest.fn().mockImplementation(async () => {
          if(overrides.duplicatePochiReceipt)throw Object.assign(new Error('duplicate receipt'),{code:11000,keyPattern:{pochiReceiptKey:1}});
          if (overrides.duplicateAirtelReceipt) {
            throw Object.assign(new Error('duplicate receipt'), { code: 11000, keyPattern: { airtelReceiptKey: 1 } });
          }
          Object.assign(doc, arg);
          return doc;
        }),
      };
      return doc;
    });
    mockOrderModel.collection = { listIndexes: () => ({ toArray: async () => overrides.airtelIndexReady ? [{
      name: 'shop_airtel_receipt_unique', key: { shopId: 1, airtelReceiptKey: 1 }, unique: true,
      partialFilterExpression: { airtelReceiptKey: { $type: 'string' } },
    }] : [] }) };
    mockOrderModel.updateOne=jest.fn().mockResolvedValue({modifiedCount:1});
    mockOrderModel.find = jest.fn().mockReturnThis();
    mockOrderModel.findOne = jest
      .fn()
      .mockImplementation(async (query: any) =>
        query?.idempotencyKey ? (overrides.findOneResult ?? null) : null,
      );
    mockOrderModel.countDocuments = jest.fn().mockResolvedValue(0);
    mockOrderModel.sort = jest.fn().mockReturnThis();
    mockOrderModel.skip = jest.fn().mockReturnThis();
    mockOrderModel.limit = jest.fn().mockReturnThis();
    mockOrderModel.exec = jest
      .fn()
      .mockResolvedValue(overrides.findOneResult ?? []);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SalesService,
        { provide: getModelToken(Order.name), useValue: mockOrderModel },
        { provide: getModelToken(Shop.name), useValue: { findById: jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue({ currency: 'KES' }) } },
        {
          provide: getConnectionToken(),
          useValue: { startSession: jest.fn() },
        },
        {
          provide: InventoryService,
          useValue: {
            getProductById: jest
              .fn()
              .mockImplementation(async (_shopId: string, pid: string) =>
                products[pid] ? { ...products[pid] } : null,
              ),
            updateStock: jest.fn().mockResolvedValue({ stock: 9 }),
            createStockAdjustment: jest.fn().mockResolvedValue({}),
          },
        },
        {
          provide: ActivityService,
          useValue: { logActivity: jest.fn().mockResolvedValue({}) },
        },
        {
          provide: PaymentTransactionService,
          useValue: {
            createTransaction: jest.fn().mockImplementation(async (dto: any) => {
              if(overrides.projectionFailure)throw new Error('projection unavailable');
              paymentTxnArgs.push(dto);
              return {};
            }),
          },
        },
        {
          provide: CacheService,
          useValue: { deletePattern: jest.fn(), getOrSet: jest.fn() },
        },
        {
          provide: ShopSettingsService,
          useValue: {
            getByShopId: jest
              .fn()
              .mockResolvedValue(
                overrides.settings ?? { tax: { enabled: true, rate: 0.16 } },
              ),
          },
        },
        {
          provide: TransactionService,
          useValue: {
            withTransaction: jest
              .fn()
              .mockImplementation((fn: any) => fn(null)),
            checkTransactionSupport: jest.fn().mockResolvedValue(false),
          },
        },
        {
          provide: LoyaltyService,
          useValue: {
            redeemPoints:
              overrides.loyaltyRedeem ?? jest.fn().mockResolvedValue({}),
            earnPoints: jest.fn().mockResolvedValue(null),
          },
        },
        {
          provide: CustomersService,
          useValue: {
            findByIdForShop: jest
              .fn()
              .mockImplementation(async (_shopId: string, id: string) =>
                id === '507f1f77bcf86cd799439071' ? { _id: id, shopId: SHOP } : null,
              ),
            updatePurchaseStats: jest.fn().mockResolvedValue({}),
          },
        },
        {
          provide: ShiftsService,
          useValue: { getShiftById: jest.fn().mockResolvedValue(null) },
        },
      ],
    }).compile();

    service = module.get<SalesService>(SalesService);
    inventoryService = module.get(InventoryService);
    shopSettingsService = module.get(ShopSettingsService);
    loyaltyService = module.get(LoyaltyService);
    return service;
  }

  const incidentItems = (unitPrice = INCIDENT_SUBTOTAL) => [
    {
      productId: PRODUCT,
      name: 'Incident Basket Item',
      quantity: 1,
      unitPrice,
    },
  ];

  it('rejects Pochi before any checkout mutation during configuration-only rollout', async()=>{
    await boot();
    await expect(service.checkout(SHOP,USER_A,undefined as any,{items:incidentItems(),idempotencyKey:'pochi-not-ready',payments:[{method:'pochi_la_biashara',amount:INCIDENT_TOTAL,reference:'TEST12345'}]})).rejects.toThrow(BadRequestException);
    expect(inventoryService.getProductById).not.toHaveBeenCalled();
    expect(orderCtorArgs).toHaveLength(0);
    expect(paymentTxnArgs).toHaveLength(0);
  });

  describe('durable cash outbox through canonical checkout',()=>{
    const dto=()=>({items:incidentItems(),cashOutbox:true,cashOutboxBranchId:'',cashierId:USER_A,idempotencyKey:'cash-outbox-acceptance-001',expectedTotal:INCIDENT_TOTAL,status:'completed' as const,isOffline:true,payments:[{method:'cash',amount:INCIDENT_TOTAL,amountTendered:INCIDENT_TOTAL+100,change:100}]});
    it('does not record sales outside the named rollout',async()=>{
      await boot();jest.spyOn(service,'cashOutboxAvailable').mockResolvedValue(false);
      await expect(service.checkout(SHOP,USER_A,undefined as any,dto())).rejects.toThrow(ConflictException);
      expect(orderCtorArgs).toHaveLength(0);expect(inventoryService.updateStock).not.toHaveBeenCalled();
    });
    it('requires inventory and payment projection before completion',async()=>{
      await boot();jest.spyOn(service,'cashOutboxAvailable').mockResolvedValue(true);
      const result=await service.checkout(SHOP,USER_A,undefined as any,dto());
      expect(result).toMatchObject({status:'completed',cashOutboxCompletion:'complete',paymentStatus:'paid'});
      expect(orderCtorArgs[0]).toMatchObject({status:'pending',cashOutboxCompletion:'recording'});
      expect(inventoryService.updateStock).toHaveBeenCalledTimes(1);
      expect(paymentTxnArgs).toHaveLength(1);expect(paymentTxnArgs[0]).toMatchObject({paymentMethod:'cash',amount:INCIDENT_TOTAL,amountTendered:INCIDENT_TOTAL+100,change:100});
    });
    it('holds stock failure without writing a payment projection',async()=>{
      await boot();jest.spyOn(service,'cashOutboxAvailable').mockResolvedValue(true);
      inventoryService.updateStock.mockResolvedValue(null);
      await expect(service.checkout(SHOP,USER_A,undefined as any,dto())).rejects.toThrow(ConflictException);
      expect(orderCtorArgs[0]).toMatchObject({status:'pending',cashOutboxCompletion:'recording'});
      expect(paymentTxnArgs).toHaveLength(0);
    });
    it('holds payment projection failures without returning completed sales',async()=>{
      await boot({projectionFailure:true});jest.spyOn(service,'cashOutboxAvailable').mockResolvedValue(true);
      await expect(service.checkout(SHOP,USER_A,undefined as any,dto())).rejects.toThrow(ConflictException);
      expect(orderCtorArgs[0].status).toBe('pending');
      expect(inventoryService.updateStock).toHaveBeenCalledTimes(1);
    });
    it.each(['complete','recording','review'])('replays %s only when canonical evidence is complete',async(stage)=>{
      const request=dto();
      const existing={...request,userId:USER_A,orderNumber:'STK-CASH-FIXTURE',currency:'KES',total:INCIDENT_TOTAL,status:stage==='complete'?'completed':'pending',paymentStatus:'paid',cashOutboxCompletion:stage,payments:[{...request.payments[0],status:'completed'}]};
      await boot({findOneResult:existing});
      if(stage==='complete')expect(await service.checkout(SHOP,USER_A,undefined as any,request)).toBe(existing);
      else await expect(service.checkout(SHOP,USER_A,undefined as any,request)).rejects.toThrow(ConflictException);
      expect(inventoryService.updateStock).not.toHaveBeenCalled();expect(paymentTxnArgs).toHaveLength(0);
    });
  });

  describe('manual Pochi checkout',()=>{
    const settings={tax:{enabled:true,rate:0.16},pochiBusinessPhone:'+254700000001'};
    const dto=()=>({items:incidentItems(),idempotencyKey:'pochi-checkout-test',expectedTotal:INCIDENT_TOTAL,payments:[{method:'pochi_la_biashara',amount:INCIDENT_TOTAL,reference:' test12345 ',manualPochiDestination:'+254700000001',cashierConfirmedReceipt:true}]});
    it('records separate merchant-confirmed evidence',async()=>{
      await boot({settings});jest.spyOn(service,'manualPochiAvailable').mockResolvedValue(true);
      const saved=await service.checkout(SHOP,USER_A,undefined as any,dto());
      expect(saved.status).toBe('completed');expect(saved.pochiCompletion).toBe('complete');
      expect(orderCtorArgs[0]).toMatchObject({pochiReceiptKey:'TEST12345',pochiCompletion:'recording',status:'pending',paymentStatus:'paid',payments:[{method:'pochi_la_biashara',reference:'TEST12345',manualPochiDestination:'+254700000001',pochiVerification:'merchant_confirmed'}]});
      expect(paymentTxnArgs[0]).toMatchObject({paymentMethod:'pochi_la_biashara',referenceNumber:'TEST12345',status:'completed'});
    });
    it('rejects duplicate receipts without repeating stock or payment projection',async()=>{
      await boot({settings,duplicatePochiReceipt:true});jest.spyOn(service,'manualPochiAvailable').mockResolvedValue(true);
      await expect(service.checkout(SHOP,USER_A,undefined as any,dto())).rejects.toThrow('already recorded');
      expect(inventoryService.updateStock).not.toHaveBeenCalled();expect(paymentTxnArgs).toHaveLength(0);
    });
    it('withholds completion on stock failure',async()=>{
      await boot({settings});jest.spyOn(service,'manualPochiAvailable').mockResolvedValue(true);
      inventoryService.updateStock.mockResolvedValue(null);
      await expect(service.checkout(SHOP,USER_A,undefined as any,dto())).rejects.toThrow(ConflictException);
      expect(orderCtorArgs[0].status).toBe('pending');expect(paymentTxnArgs).toHaveLength(0);
    });
    it('withholds completion on payment projection failure',async()=>{
      await boot({settings,projectionFailure:true});jest.spyOn(service,'manualPochiAvailable').mockResolvedValue(true);
      await expect(service.checkout(SHOP,USER_A,undefined as any,dto())).rejects.toThrow(ConflictException);
      expect(orderCtorArgs[0].status).toBe('pending');
    });
    it('returns the exact completed canonical receipt without repeating stock or payment writes',async()=>{
      const request=dto();
      const existing={...request,orderNumber:'STK-FIXTURE',currency:'KES',total:INCIDENT_TOTAL,status:'completed',paymentStatus:'paid',pochiCompletion:'complete',pochiReceiptKey:'TEST12345',payments:[{...request.payments[0],reference:'TEST12345',status:'completed',pochiVerification:'merchant_confirmed'}]};
      await boot({settings,findOneResult:existing});
      const saved=await service.checkout(SHOP,USER_A,undefined as any,request);
      expect(saved).toBe(existing);expect(inventoryService.updateStock).not.toHaveBeenCalled();expect(paymentTxnArgs).toHaveLength(0);
    });
    it.each(['recording','review'])('requires reconciliation on replay of %s receipt',async(stage)=>{
      const request=dto();
      const existing={...request,orderNumber:'STK-FIXTURE',currency:'KES',total:INCIDENT_TOTAL,status:'pending',paymentStatus:'paid',pochiCompletion:stage,pochiReceiptKey:'TEST12345',payments:[{...request.payments[0],reference:'TEST12345',status:'completed',pochiVerification:'merchant_confirmed'}]};
      await boot({settings,findOneResult:existing});
      await expect(service.checkout(SHOP,USER_A,undefined as any,request)).rejects.toThrow(ConflictException);
      expect(inventoryService.updateStock).not.toHaveBeenCalled();expect(paymentTxnArgs).toHaveLength(0);
    });
    it('fails closed when unavailable or destination changed',async()=>{
      await boot({settings});jest.spyOn(service,'manualPochiAvailable').mockResolvedValue(false);
      await expect(service.checkout(SHOP,USER_A,undefined as any,dto())).rejects.toThrow(ConflictException);
      jest.spyOn(service,'manualPochiAvailable').mockResolvedValue(true);
      const d=dto();d.payments[0].manualPochiDestination='+254700000002';
      await expect(service.checkout(SHOP,USER_A,undefined as any,d)).rejects.toThrow(ConflictException);
      expect(orderCtorArgs).toHaveLength(0);
    });
  });

  describe('manual Airtel Till via canonical checkout', () => {
    const settings = { tax: { enabled: true, rate: 0.16 }, airtelMoneyTill: '123456' };
    const dto = () => ({
      items: incidentItems(),
      idempotencyKey: 'airtel-checkout-test',
      expectedTotal: INCIDENT_TOTAL,
      payments: [{ method: 'airtel_money', amount: INCIDENT_TOTAL, reference: 'test123',
        manualAirtelTill: '123456', cashierConfirmedReceipt: true }],
    });

    it('records cashier-confirmed receipt evidence as a separate tender', async () => {
      await boot({ settings, airtelIndexReady: true });
      const order = await service.checkout(SHOP, USER_A, undefined, dto(), 'Test cashier');
      expect(order.paymentStatus).toBe('paid');
      expect(order.cashierId?.toString()).toBe(USER_A);
      expect(orderCtorArgs[0].airtelReceiptKey).toBe('TEST123');
      expect(orderCtorArgs[0].payments).toMatchObject([{ method: 'airtel_money', reference: 'TEST123', manualAirtelTill: '123456' }]);
      expect(paymentTxnArgs[0]).toMatchObject({ paymentMethod: 'airtel_money', referenceNumber: 'TEST123', status: 'completed' });
    });

    it('fails closed until the database receipt index is ready', async () => {
      await boot({ settings });
      await expect(service.checkout(SHOP, USER_A, undefined, dto())).rejects.toThrow('temporarily unavailable');
      expect(orderCtorArgs).toHaveLength(0);
    });

    it('rejects a duplicate receipt before stock or payment side effects', async () => {
      await boot({ settings, airtelIndexReady: true, duplicateAirtelReceipt: true });
      await expect(service.checkout(SHOP, USER_A, undefined, dto())).rejects.toThrow('already attached');
      expect(inventoryService.updateStock).not.toHaveBeenCalled();
      expect(paymentTxnArgs).toHaveLength(0);
    });
  });

  describe('R2 — no silent phantom receivable (incident reproduction)', () => {
    it('STK-2026-JD2PTR fixture: send_money 805.00 tender against a 933.80 taxable basket is rejected, not born completed+partial', async () => {
      await boot();
      // The client computed 805.00 because its tax settings had not loaded
      // (tax=0 client-side). The server applies VAT 16% → 933.80.
      await expect(
        service.checkout(SHOP, USER_A, undefined, {
          items: incidentItems(),
          payments: [{ method: 'send_money', amount: 805 }],
        }),
      ).rejects.toThrow(BadRequestException);
      // No order was persisted — no phantom receivable, no stock leakage.
      expect(orderCtorArgs.length).toBe(0);
      expect(inventoryService.updateStock).not.toHaveBeenCalled();
    });

    it('cash under-tender is rejected with the outstanding amount named', async () => {
      await boot();
      await expect(
        service.checkout(SHOP, USER_A, undefined, {
          items: incidentItems(),
          payments: [{ method: 'cash', amount: 500 }],
        }),
      ).rejects.toThrow(/805\.00|933\.80|outstanding|shortfall|balance/i);
    });

    it('over-tender without change mechanics is rejected', async () => {
      await boot();
      await expect(
        service.checkout(SHOP, USER_A, undefined, {
          items: incidentItems(),
          payments: [{ method: 'cash', amount: 1000 }],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('exact tender completes paid (the healthy path)', async () => {
      await boot();
      const order = await service.checkout(SHOP, USER_A, undefined, {
        items: incidentItems(),
        payments: [{ method: 'send_money', amount: INCIDENT_TOTAL }],
      });
      expect(order.total).toBe(INCIDENT_TOTAL);
      expect(order.tax).toBe(INCIDENT_TAX);
      expect(order.paymentStatus).toBe('paid');
      expect(order.status).toBe('completed');
    });
  });

  describe('R1 — external allocation amounts are server-derived', () => {
    it('STK push charges the server total (933.80) even when the client hints 805', async () => {
      await boot();
      const order = await service.checkout(SHOP, USER_A, undefined, {
        items: incidentItems(),
        payments: [{ method: 'mpesa', amount: 805, status: 'pending' }],
      });
      const mpesa = order.payments.find((p: any) => p.method === 'mpesa');
      expect(order.total).toBe(INCIDENT_TOTAL);
      expect(mpesa.amount).toBe(INCIDENT_TOTAL); // server-derived, NOT 805
      expect(order.status).toBe('pending');
      expect(order.paymentStatus).toBe('unpaid');
    });

    it('split cash + mpesa: mpesa allocation becomes the remaining balance', async () => {
      await boot();
      const order = await service.checkout(SHOP, USER_A, undefined, {
        items: incidentItems(),
        payments: [
          { method: 'cash', amount: 500 },
          { method: 'mpesa', amount: 100, status: 'pending' },
        ],
      });
      const mpesa = order.payments.find((p: any) => p.method === 'mpesa');
      expect(mpesa.amount).toBe(433.8); // 933.80 - 500.00
      expect(order.paymentStatus).toBe('partial');
      expect(order.status).toBe('pending');
    });

    it('loyalty redemption failure: client-subtracted discount is ignored, external charge covers the full total', async () => {
      await boot({
        loyaltyRedeem: jest.fn().mockRejectedValue(new Error('insufficient points')),
      });
      const order = await service.checkout(SHOP, USER_A, undefined, {
        items: incidentItems(),
        customerId: '507f1f77bcf86cd799439071',
        loyaltyPointsToRedeem: 128.8,
        payments: [{ method: 'mpesa', amount: 805, status: 'pending' }],
      });
      const mpesa = order.payments.find((p: any) => p.method === 'mpesa');
      expect(order.loyaltyDiscount).toBe(0);
      expect(order.total).toBe(INCIDENT_TOTAL);
      expect(mpesa.amount).toBe(INCIDENT_TOTAL);
    });

    it('loyalty redemption success: external charge covers the discounted total', async () => {
      await boot({
        loyaltyRedeem: jest.fn().mockResolvedValue({ pointsRedeemed: 128.8 }),
      });
      const order = await service.checkout(SHOP, USER_A, undefined, {
        items: incidentItems(),
        customerId: '507f1f77bcf86cd799439071',
        loyaltyPointsToRedeem: 128.8,
        payments: [{ method: 'mpesa', amount: 805, status: 'pending' }],
      });
      const mpesa = order.payments.find((p: any) => p.method === 'mpesa');
      expect(order.loyaltyDiscount).toBe(128.8);
      expect(order.total).toBe(805);
      expect(mpesa.amount).toBe(805);
    });

    it('multiple external allocations must sum to the remaining balance', async () => {
      await boot();
      await expect(
        service.checkout(SHOP, USER_A, undefined, {
          items: incidentItems(),
          payments: [
            { method: 'mpesa', amount: 400, status: 'pending' },
            { method: 'stripe', amount: 400, status: 'pending' },
          ],
        }),
      ).rejects.toThrow(BadRequestException);

      const order = await service.checkout(SHOP, USER_A, undefined, {
        items: incidentItems(),
        payments: [
          { method: 'mpesa', amount: 400, status: 'pending' },
          { method: 'stripe', amount: 533.8, status: 'pending' },
        ],
      });
      expect(order.total).toBe(INCIDENT_TOTAL);
    });

    it('external allocation covering an already-fully-tendered order is dropped', async () => {
      await boot();
      const order = await service.checkout(SHOP, USER_A, undefined, {
        items: incidentItems(),
        payments: [
          { method: 'cash', amount: INCIDENT_TOTAL },
          { method: 'mpesa', amount: 50, status: 'pending' },
        ],
      });
      expect(order.payments.find((p: any) => p.method === 'mpesa')).toBeUndefined();
      expect(order.paymentStatus).toBe('paid');
      expect(order.status).toBe('completed');
    });
  });

  describe('R3 — tax computation authority', () => {
    it('rounds tax to 2 decimals (128.80, not Math.round 129)', async () => {
      await boot();
      const order = await service.checkout(SHOP, USER_A, undefined, {
        items: incidentItems(),
        payments: [{ method: 'cash', amount: INCIDENT_TOTAL }],
      });
      expect(order.tax).toBe(128.8);
      expect(order.total).toBe(933.8);
    });

    it('tax-exempt products are not taxed; mixed basket taxes only taxable lines', async () => {
      await boot({
        products: {
          [PRODUCT]: {
            _id: PRODUCT,
            shopId: SHOP,
            name: 'Exempt Medicine',
            price: 500,
            cost: 300,
            stock: 10,
          },
          [PRODUCT_B]: {
            _id: PRODUCT_B,
            shopId: SHOP,
            name: 'Taxable Soda',
            price: 305,
            cost: 200,
            stock: 10,
          },
        },
        settings: {
          tax: { enabled: true, rate: 0.16, appliedByDefault: true },
          taxExemptProducts: [PRODUCT],
          categoryTaxRates: {},
        },
      });
      const order = await service.checkout(SHOP, USER_A, undefined, {
        items: [
          { productId: PRODUCT, name: 'Exempt Medicine', quantity: 1, unitPrice: 500 },
          { productId: PRODUCT_B, name: 'Taxable Soda', quantity: 1, unitPrice: 305 },
        ],
        payments: [{ method: 'cash', amount: 853.8 }],
      });
      // Only the 305.00 line is taxed: 305 * 0.16 = 48.80
      expect(order.subtotal).toBe(805);
      expect(order.tax).toBe(48.8);
      expect(order.total).toBe(853.8);
    });

    it('category tax-rate override applies to that category only', async () => {
      await boot({
        products: {
          [PRODUCT]: {
            _id: PRODUCT,
            shopId: SHOP,
            name: 'Zero-Rated Category Item',
            price: 805,
            cost: 500,
            stock: 10,
            categoryId: CATEGORY,
          },
        },
        settings: {
          tax: { enabled: true, rate: 0.16 },
          taxExemptProducts: [],
          categoryTaxRates: { [CATEGORY]: { rate: 0, exempt: true } },
        },
      });
      const order = await service.checkout(SHOP, USER_A, undefined, {
        items: incidentItems(),
        payments: [{ method: 'cash', amount: 805 }],
      });
      expect(order.tax).toBe(0);
      expect(order.total).toBe(805);
    });

    it('zero-rated shop (enabled, rate 0) charges no tax', async () => {
      await boot({
        settings: { tax: { enabled: true, rate: 0 } },
      });
      const order = await service.checkout(SHOP, USER_A, undefined, {
        items: incidentItems(),
        payments: [{ method: 'cash', amount: 805 }],
      });
      expect(order.tax).toBe(0);
      expect(order.total).toBe(805);
    });

    it('tax-inclusive pricing: shelf prices already contain VAT — nothing is added, VAT is extracted', async () => {
      await boot({
        products: {
          [PRODUCT]: {
            _id: PRODUCT,
            shopId: SHOP,
            name: 'VAT-Inclusive Shelf Item',
            price: 933.8, // shelf price, VAT included
            cost: 500,
            stock: 10,
          },
        },
        settings: {
          tax: { enabled: true, rate: 0.16, inclusive: true },
        },
      });
      // Shelf price 933.80 includes VAT: net = 933.80 / 1.16 = 805.00, VAT = 128.80
      const order = await service.checkout(SHOP, USER_A, undefined, {
        items: incidentItems(933.8),
        payments: [{ method: 'cash', amount: 933.8 }],
      });
      expect(order.total).toBe(933.8);
      expect(order.tax).toBe(128.8);
      expect(order.paymentStatus).toBe('paid');
    });

    it('settings lookup failure refuses checkout rather than inventing a tax rate', async () => {
      await boot();
      shopSettingsService.getByShopId.mockRejectedValue(new Error('db down'));
      await expect(service.checkout(SHOP, USER_A, undefined, {
        items: incidentItems(),
        payments: [{ method: 'cash', amount: INCIDENT_TOTAL }],
      })).rejects.toThrow('Shop tax settings unavailable');
    });

    it('tenant tax isolation: two shops with different settings get different totals for the same basket', async () => {
      await boot();
      // SHOP_A: VAT 16% (default boot settings). SHOP_B: VAT disabled.
      shopSettingsService.getByShopId.mockImplementation(
        async (shopId: string) => {
          if (shopId === SHOP) return { tax: { enabled: true, rate: 0.16 } };
          return { tax: { enabled: false, rate: 0.16 } };
        },
      );

      const shopA = await service.checkout(SHOP, USER_A, undefined, {
        items: incidentItems(),
        payments: [{ method: 'cash', amount: INCIDENT_TOTAL }],
      });
      const shopB = await service.checkout(
        '507f1f77bcf86cd799439099',
        USER_A,
        undefined,
        {
          items: incidentItems(),
          payments: [{ method: 'cash', amount: INCIDENT_SUBTOTAL }],
        },
      );

      expect(shopA.total).toBe(933.8);
      expect(shopB.total).toBe(805); // no VAT for shop B
      // Each checkout consulted ITS OWN shop's settings only.
      expect(shopSettingsService.getByShopId).toHaveBeenCalledWith(SHOP);
      expect(shopSettingsService.getByShopId).toHaveBeenCalledWith(
        '507f1f77bcf86cd799439099',
      );
    });
  });

  describe('idempotent retry with server-derived allocations', () => {
    it('retry with a different client external hint resolves to the canonical order (no conflict)', async () => {
      const canonical = {
        _id: '507f1f77bcf86cd799439060',
        orderNumber: 'STK-2026-JD2PTR',
        shopId: SHOP,
        customerId: undefined,
        items: [{ productId: PRODUCT, quantity: 1 }],
        // Persisted allocation carries the SERVER-DERIVED amount (933.80).
        payments: [{ method: 'mpesa', amount: 933.8, status: 'pending' }],
        loyaltyPointsRedeemed: 0,
      };
      await boot({ findOneResult: canonical });

      // The retry sends a different client hint (settings loaded by now).
      // It must resolve to the canonical order, not conflict.
      const order = await service.checkout(SHOP, USER_A, undefined, {
        items: incidentItems(),
        idempotencyKey: 'retry-key-0001',
        payments: [{ method: 'mpesa', amount: 805, status: 'pending' }],
      });
      expect(order).toBe(canonical);
      expect(orderCtorArgs.length).toBe(0); // no duplicate order persisted
    });

    it('retry that changes the non-external tender is a different logical checkout (conflict)', async () => {
      const canonical = {
        _id: '507f1f77bcf86cd799439060',
        orderNumber: 'STK-2026-JD2PTR',
        shopId: SHOP,
        customerId: undefined,
        items: [{ productId: PRODUCT, quantity: 1 }],
        payments: [{ method: 'cash', amount: 500, status: 'completed' }],
        loyaltyPointsRedeemed: 0,
      };
      await boot({ findOneResult: canonical });

      await expect(
        service.checkout(SHOP, USER_A, undefined, {
          items: incidentItems(),
          idempotencyKey: 'retry-key-0002',
          payments: [{ method: 'cash', amount: 933.8 }],
        }),
      ).rejects.toThrow(ConflictException);
    });
  });
});
