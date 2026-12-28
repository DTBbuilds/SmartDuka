import {
  Injectable,
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  Logger,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { InjectModel, InjectConnection } from '@nestjs/mongoose';
import { Model, Types, ClientSession, Connection } from 'mongoose';
import { nanoid } from 'nanoid';
import { Order, OrderDocument } from './schemas/order.schema';
import { Shop } from '../shops/schemas/shop.schema';
import { CheckoutDto } from './dto/checkout.dto';
import { InventoryService } from '../inventory/inventory.service';
import { ActivityService } from '../activity/activity.service';
import { validateManualAirtel } from './manual-airtel';
import { POCHI_PAYMENT_METHOD } from '../shop-settings/pochi-configuration';
import {assertPochiIntent,validateManualPochi} from './manual-pochi';
import {assertCashOutboxIntent,assertCashOutboxReplay,cashOutboxPilotAllowed} from './cash-outbox';
import {pochiPilotAllowed} from './pochi-pilot';
import {completedPochiEvidence,isPochiOrder} from './pochi-report-evidence';
import { PaymentTransactionService } from '../payments/services/payment-transaction.service';
import {
  PaginatedResponse,
  createPaginatedResponse,
} from '../common/dto/pagination.dto';
import { CacheService, CACHE_TTL } from '../common/services/cache.service';
import { ShopSettingsService } from '../shop-settings/shop-settings.service';
import { TransactionService } from '../common/services/transaction.service';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { CustomersService } from '../customers/customers.service';
import { ShiftsService } from '../shifts/shifts.service';
import { readShopTimezone, shopDayForInstant, shopTimezone, localYmd } from '../common/shop-business-day';
import { ownerDailyFacts } from './owner-daily-facts';
import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';

// Default tax rate (Kenya VAT) - used as fallback if shop settings not available

/**
 * QUALITY-CORE1 — tender reconciliation tolerance in major currency units.
 * Absorbs binary floating-point noise only; real tender differences are
 * business events, not rounding.
 */
const TENDER_TOLERANCE = 0.01;

/**
 * QUALITY-CORE1 — external settlement methods. Their allocation amounts are
 * SERVER-DERIVED from the payable balance; client-sent amounts are tamper
 * hints only (see derivePaymentAllocations).
 */
const EXTERNAL_SETTLEMENT_METHODS = new Set(['mpesa', 'stripe']);

// ObjectId strings are case-insensitive in MongoDB. Keep a single movement
// identity per product, even when a cart contains multiple receipt lines.
function canonicalProductId(id: string): string {
  return /^[0-9a-fA-F]{24}$/.test(id) ? id.toLowerCase() : id;
}


@Injectable()
export class SalesService {
  private readonly logger = new Logger(SalesService.name);

  constructor(
    @InjectModel(Order.name) private readonly orderModel: Model<OrderDocument>,
    @InjectModel(Shop.name) private readonly shopModel: Model<any>,
    @InjectConnection() private readonly connection: Connection,
    private readonly inventoryService: InventoryService,
    private readonly activityService: ActivityService,
    private readonly paymentTransactionService: PaymentTransactionService,
    private readonly cacheService: CacheService,
    private readonly shopSettingsService: ShopSettingsService,
    private readonly transactionService: TransactionService,
    @Inject(forwardRef(() => LoyaltyService))
    private readonly loyaltyService: LoyaltyService,
    @Inject(forwardRef(() => CustomersService))
    private readonly customersService: CustomersService,
    private readonly shiftsService: ShiftsService,
  ) {}

  /**
   * ROBUST CHECKOUT WITH INVENTORY SYNC
   *
   * PHASE 3: Branch-aware checkout
   * Multi-tenant safe transaction that:
   * 1. Validates stock availability for all items
   * 2. Creates order atomically with branchId
   * 3. Reduces inventory with audit trail
   * 4. Rolls back on any failure
   *
   * @param shopId - Shop ID for multi-tenant isolation
   * @param userId - User ID performing checkout
   * @param branchId - Branch ID for branch-specific sales
   * @param dto - Checkout data with items and payments
   * @returns Created order with inventory synced
   */
  async checkout(
    shopId: string,
    userId: string,
    branchId: string,
    dto: CheckoutDto,
    actorName?: string,
  ): Promise<OrderDocument> {
    // Validate before loyalty redemption or other side effects.
    const pochiIntent=assertPochiIntent(dto);
    const cashOutbox=assertCashOutboxIntent(dto,userId,branchId);
    // STEP 1: VALIDATE INPUT
    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException('Cart must contain at least one item');
    }

    // STEP 1.5: DUPLICATE-SUBMISSION PROTECTION (tenant-scoped idempotency)
    // The same logical checkout (same shop + same client key) must resolve to
    // one canonical sale regardless of retries, double-clicks, offline replay,
    // or concurrent identical submissions. The canonical order is the record
    // of what the server calculated when the first request committed; retries
    // return it unchanged even if prices or tax have since changed.
    if (dto.idempotencyKey) {
      const existing = await this.findOrderByIdempotencyKey(
        shopId,
        dto.idempotencyKey,
      );
      if (existing) {
        this.assertSameLogicalCheckout(existing, dto);
        this.assertPochiCompleted(existing);
        assertCashOutboxReplay(existing,dto,userId,branchId);
        this.logger.log(
          `Duplicate checkout detected for key ${dto.idempotencyKey} - returning canonical order ${existing.orderNumber}`,
        );
        return existing;
      }
    }

    if(cashOutbox&&!(await this.cashOutboxAvailable(shopId)))throw new ConflictException({code:'POS_CASH_OUTBOX_REVIEW',message:'Cash outbox is not available. Preserve the original record.'});
    if(pochiIntent&&!(await this.manualPochiAvailable(shopId)))throw new ConflictException({code:'POS_POCHI_NOT_READY',message:'Pochi recording is unavailable. Check existing payment evidence.'});
    const stockItems = new Map<string, { productId: string; name: string; quantity: number }>();
    for (const item of dto.items) {
      const productId = canonicalProductId(item.productId);
      if (!Number.isFinite(item.quantity) || item.quantity < 1) {
        throw new BadRequestException('Invalid checkout quantity');
      }
      const previous = stockItems.get(productId);
      const quantity = (previous?.quantity ?? 0) + item.quantity;
      if (!Number.isFinite(quantity) || quantity > Number.MAX_SAFE_INTEGER) {
        throw new BadRequestException('Invalid combined checkout quantity');
      }
      stockItems.set(productId, { productId, name: item.name, quantity });
    }

    // Resolve availability from the same shop-wide stock that sales deduct.
    // The client receives only quantities for its own requested product IDs.
    const productMap = new Map<string, any>();
    const stockIssues: Array<{ productId: string; requested: number; available: number }> = [];
    let hasUnavailableProduct = false;
    for (const item of stockItems.values()) {
      const product = await this.inventoryService.getProductById(shopId, item.productId);
      const sellable = product && product.deletedAt == null && product.status !== 'inactive';
      if (!sellable) hasUnavailableProduct = true;
      const available = sellable && typeof product.stock === "number" && Number.isFinite(product.stock) ? Math.max(0, product.stock) : 0;
      if (available < item.quantity) {
        stockIssues.push({ productId: item.productId, requested: item.quantity, available });
      }
      if (sellable) productMap.set(item.productId, product);
    }
    if (stockIssues.length) {
      throw new BadRequestException({
        code: 'POS_STOCK_CHANGED',
        message: hasUnavailableProduct ? 'Product not found or unavailable' : 'Insufficient stock: review the quantities in the cart.',
        stockIssues,
      });
    }

    // Tax comes only from the tenant's persisted settings. An outage is
    // not evidence of either a taxable or tax-free sale.
    let shopSettings: any;
    try {
      shopSettings = await this.shopSettingsService.getByShopId(shopId);
    } catch {
      throw new ServiceUnavailableException({ code: 'POS_TAX_UNAVAILABLE', message: 'Shop tax settings unavailable. Retry checkout.' });
    }
    const policy = shopSettings?.tax;
    if (typeof policy?.enabled !== 'boolean' || !Number.isFinite(policy.rate) || policy.rate < 0 || policy.rate > 1) {
      throw new ServiceUnavailableException({ code: 'POS_TAX_REVIEW', message: 'Shop tax settings require review before checkout.' });
    }
    const taxEnabled = policy.enabled;
    const baseTaxRate = taxEnabled ? policy.rate : 0;
    // Tax-inclusive pricing: shelf prices already contain the tax; nothing is
    // added at checkout and the tax portion is extracted for reporting.
    const taxInclusive = taxEnabled && shopSettings?.tax?.inclusive === true;

    // STEP 3a: SERVER-CALCULATED LINE ITEMS (authoritative snapshot)
    const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
    const authoritativeItems = dto.items.map((item) => {
      const product = productMap.get(canonicalProductId(item.productId));
      const unitPrice = round2(product.price ?? 0);
      return {
        productId: canonicalProductId(item.productId),
        name: product.name,
        quantity: item.quantity,
        unitPrice,
        lineTotal: round2(unitPrice * item.quantity),
        cost: product.cost || 0,
      };
    });

    const subtotal = round2(
      authoritativeItems.reduce((sum, item) => sum + item.lineTotal, 0),
    );
    if (subtotal <= 0) {
      throw new BadRequestException('Subtotal must be greater than zero');
    }

    // STEP 3b: CUSTOMER TENANT SCOPE — a customerId must belong to the JWT shop.
    if (dto.customerId) {
      const customer = await this.customersService.findByIdForShop(
        shopId,
        dto.customerId,
      );
      if (!customer) {
        throw new BadRequestException('Customer not found in this shop');
      }
    }

    // STEP 3c: LOYALTY REDEMPTION — resolved BEFORE money math so the payable
    // total and the extracted tax always reflect the redemption the customer
    // was shown. A failed redemption proceeds WITHOUT the discount; the
    // server-derived payment allocation (STEP 3e) then charges the true
    // payable, so the customer is never under- or over-charged by a client
    // that assumed the discount succeeded.
    let loyaltyDiscount = 0;
    let loyaltyPointsRedeemed = 0;

    if (
      dto.customerId &&
      dto.loyaltyPointsToRedeem &&
      dto.loyaltyPointsToRedeem > 0
    ) {
      try {
        const redemptionResult = await this.loyaltyService.redeemPoints(
          shopId,
          dto.customerId,
          dto.loyaltyPointsToRedeem,
        );
        if (redemptionResult) {
          // 1 point = 1 KES discount (can be configured)
          loyaltyDiscount = dto.loyaltyPointsToRedeem;
          loyaltyPointsRedeemed = dto.loyaltyPointsToRedeem;
          this.logger.log(
            `Redeemed ${loyaltyPointsRedeemed} loyalty points for customer ${dto.customerId}`,
          );
        }
      } catch (error: any) {
        this.logger.warn(`Failed to redeem loyalty points: ${error?.message}`);
        // Don't fail checkout if loyalty redemption fails
      }
    }

    // STEP 3d: TAX COMPUTATION — grouped per effective rate so product-level
    // exemptions (taxExemptProducts) and category overrides
    // (categoryTaxRates) are honored. Lines sharing a rate are aggregated
    // before rounding, which reproduces the historical flat-rate result
    // exactly when no overrides exist.
    const exemptProductIds = new Set<string>(
      (shopSettings?.taxExemptProducts ?? []).map((id: any) => String(id)),
    );
    const categoryTaxRates: Record<string, any> =
      shopSettings?.categoryTaxRates ?? {};

    const resolveLineRate = (product: any): number => {
      if (!taxEnabled) return 0;
      const productId = product?._id ? String(product._id) : '';
      if (productId && exemptProductIds.has(productId)) return 0;
      const categoryId = product?.categoryId ? String(product.categoryId) : '';
      const categoryOverride = categoryId
        ? categoryTaxRates[categoryId]
        : undefined;
      if (categoryOverride) {
        if (categoryOverride.exempt) return 0;
        if (typeof categoryOverride.rate === 'number') {
          return categoryOverride.rate;
        }
      }
      return baseTaxRate;
    };

    const rateGroups = new Map<number, number>();
    for (const item of authoritativeItems) {
      const product = productMap.get(item.productId);
      const rate = resolveLineRate(product);
      rateGroups.set(rate, (rateGroups.get(rate) ?? 0) + item.lineTotal);
    }

    // STEP 3e: CURRENCY SNAPSHOT (POS-CURRENCY-CHECKOUT-P0) — the order
    // records the shop's base currency AT SALE TIME. Historical orders carry
    // no currency field; new orders become self-describing so reporting can
    // always distinguish the currency a transaction was denominated in from
    // the shop's current configuration.
    let orderCurrency: string | undefined;
    try {
      const shopDoc = (await this.shopModel
        .findById(new Types.ObjectId(shopId))
        .select('currency')
        .lean()
        .exec()) as { currency?: string } | null;
      orderCurrency = shopDoc?.currency;
    } catch (error) {
      this.logger.warn(
        `Failed to read shop currency for ${shopId}: ${error?.message}`,
      );
    }

    // The payable amount after loyalty — the tax base for inclusive pricing
    // and the reconciliation target for tender validation.
    const payableTotal = round2(Math.max(0, subtotal - loyaltyDiscount));

    let tax: number;
    let finalTotal: number;
    if (taxInclusive) {
      // Shelf prices already contain the tax: the payable is the shelf total
      // minus loyalty, and the tax portion is extracted for reporting. Each
      // rate group contributes its share of the payable; tax portion =
      // share − share/(1+rate).
      tax = round2(
        [...rateGroups.entries()].reduce((sum, [rate, base]) => {
          if (rate <= 0 || subtotal <= 0) return sum;
          const share = (base / subtotal) * payableTotal;
          return sum + (share - share / (1 + rate));
        }, 0),
      );
      finalTotal = payableTotal;
    } else {
      tax = round2(
        [...rateGroups.entries()].reduce(
          (sum, [rate, base]) => sum + base * rate,
          0,
        ),
      );
      finalTotal = round2(
        Math.max(0, round2(subtotal + tax) - loyaltyDiscount),
      );
    }

    const pochiReceipt=validateManualPochi(dto,{destination:shopSettings?.pochiBusinessPhone,currency:orderCurrency,payable:finalTotal});
    const airtelReceipt = validateManualAirtel(dto, {
      shopTill: shopSettings?.airtelMoneyTill,
      currency: orderCurrency,
      payable: finalTotal,
    });
    if (airtelReceipt && !(await this.manualAirtelAvailable())) {
      throw new ConflictException('Airtel receipt recording is temporarily unavailable. Do not ask the customer to pay again.');
    }

    // STEP 3f: CHECKOUT QUOTE INTEGRITY (POS-CURRENCY-CHECKOUT-P0).
    // The client confirms a quote on the payment modal; the server validates
    // its OWN authoritative total against that quote before creating anything.
    // A mismatch means the cart changed mid-checkout, pricing/tax settings
    // moved, or a stale session was replayed — fail loud, mutate nothing.
    // (Idempotent retries never reach this: the pre-check returns the
    // canonical order first.)
    if (
      dto.expectedTotal !== undefined &&
      (cashOutbox ? dto.expectedTotal !== finalTotal : Math.abs(round2(dto.expectedTotal) - finalTotal) > TENDER_TOLERANCE)
    ) {
      throw new ConflictException(
        { code: 'POS_QUOTE_CHANGED', message: `Checkout quote mismatch: the confirmed total was ${round2(dto.expectedTotal).toFixed(2)} but the current authoritative total is ${finalTotal.toFixed(2)}. The cart or pricing changed — restart the checkout.` },
      );
    }

    // STEP 3c: SHIFT ATTRIBUTION — an explicitly supplied shift must be the
    // authenticated cashier's own open shift in this shop.
    let shiftObjectId: Types.ObjectId | undefined = undefined;
    if (dto.shiftId) {
      const shift = await this.shiftsService.getShiftById(dto.shiftId, shopId);
      if (!shift) {
        throw new BadRequestException('Shift not found');
      }
      if (shift.cashierId?.toString() !== userId) {
        throw new BadRequestException(
          'Shift does not belong to the authenticated cashier',
        );
      }
      if (shift.status !== 'open') {
        throw new BadRequestException('Shift is not open');
      }
      shiftObjectId = new Types.ObjectId(dto.shiftId);
    }

    // STEP 3d: PAYMENT CLASSIFICATION — intent vs confirmation.
    // External methods (mpesa/stripe) are never confirmed by client-supplied
    // references; settlement evidence comes from the provider callback/query.
    const classifiedPayments = (dto.payments ?? []).map((p) => {
      const isExternal = EXTERNAL_SETTLEMENT_METHODS.has(p.method);
      return {
        method: p.method,
        amount: p.amount,
        reference: p.method === POCHI_PAYMENT_METHOD ? pochiReceipt : p.method === 'airtel_money' ? airtelReceipt : p.reference,
        manualPochiDestination: p.method===POCHI_PAYMENT_METHOD?p.manualPochiDestination:undefined,
        pochiVerification: p.method===POCHI_PAYMENT_METHOD?'merchant_confirmed' as const:undefined,
        manualAirtelTill: p.method === 'airtel_money' ? p.manualAirtelTill : undefined,
        status: isExternal ? 'pending' : 'completed',
        customerPhone: p.customerPhone,
        amountTendered: p.amountTendered,
        change: p.change,
        cardLastFour: p.cardLastFour,
        cardBrand: p.cardBrand,
        notes: p.notes,
        isExternal,
      };
    });

    // STEP 3e: PAYMENT ALLOCATION AUTHORITY (QUALITY-CORE1 R1/R2).
    //
    // R1 — external allocation amounts are SERVER-DERIVED from the payable
    // balance. The client's displayed total can diverge from the server's
    // (settings not yet loaded, failed redemption, rounding); charging the
    // client-sent amount produced the STK-2026-JD2PTR incident: the customer
    // paid the pre-tax 805.00 against a 933.80 order. With a single external
    // allocation the server charges the true remaining balance; with multiple
    // external allocations the split must already equal the balance.
    //
    // R2 — a checkout whose confirmed non-external tender does not cover the
    // payable total, with no external allocation to cover the remainder, is
    // REJECTED. There is no add-payment-to-order flow, so such a sale would be
    // an uncollectable phantom receivable born 'completed' — the exact
    // production defect.
    const nonExternalAllocations = classifiedPayments.filter(
      (p) => !p.isExternal,
    );
    const externalAllocations = classifiedPayments.filter((p) => p.isExternal);
    const confirmedNonExternal = round2(
      nonExternalAllocations.reduce((sum, p) => sum + p.amount, 0),
    );

    if (confirmedNonExternal > round2(finalTotal + TENDER_TOLERANCE)) {
      // Change mechanics (amountTendered ≥ amount) mean the client tendered
      // physical cash above the payable and expects to give change — clamp the
      // recorded allocations to the payable balance so the order never records
      // more than is owed; the physical excess is the change handed back.
      const hasChangeMechanics = nonExternalAllocations.some(
        (p) =>
          typeof p.amountTendered === 'number' &&
          p.amountTendered >= p.amount &&
          p.amountTendered > 0,
      );
      if (!hasChangeMechanics) {
        throw new BadRequestException(
          `Tendered KES ${confirmedNonExternal.toFixed(2)} exceeds the order total KES ${finalTotal.toFixed(2)}`,
        );
      }
      let remaining = finalTotal;
      for (const p of nonExternalAllocations) {
        const applied = round2(Math.min(p.amount, Math.max(0, remaining)));
        if (applied !== p.amount && typeof p.amountTendered === 'number') {
          p.change = round2(Math.max(0, p.amountTendered - applied));
        }
        p.amount = applied;
        remaining = round2(remaining - applied);
      }
    }

    if (externalAllocations.length === 1) {
      const remainder = round2(finalTotal - confirmedNonExternal);
      if (remainder > 0) {
        externalAllocations[0].amount = remainder;
      } else {
        // The tender already covers the order — nothing left to charge
        // externally. Zero the allocation so it is dropped below; keeping a
        // stray provider intent would block void and pollute reconciliation.
        externalAllocations[0].amount = 0;
      }
    } else if (externalAllocations.length > 1) {
      const externalSum = round2(
        externalAllocations.reduce((sum, p) => sum + p.amount, 0),
      );
      const remainder = round2(finalTotal - confirmedNonExternal);
      if (Math.abs(externalSum - remainder) > TENDER_TOLERANCE) {
        throw new BadRequestException(
          `Split external payments (KES ${externalSum.toFixed(2)}) must equal the remaining balance KES ${remainder.toFixed(2)}`,
        );
      }
    }

    if (
      externalAllocations.length === 0 &&
      confirmedNonExternal < round2(finalTotal - TENDER_TOLERANCE)
    ) {
      throw new BadRequestException(
        `Checkout under-tendered: KES ${confirmedNonExternal.toFixed(2)} received of KES ${finalTotal.toFixed(2)}. Collect the outstanding KES ${round2(finalTotal - confirmedNonExternal).toFixed(2)} or add an external payment for the balance.`,
      );
    }

    const finalPayments = [
      ...nonExternalAllocations,
      ...externalAllocations.filter((p) => p.amount > 0),
    ];

    // PAYMENT STATUS AUTHORITY — only server-confirmed payments count.
    const confirmedTotal = round2(
      finalPayments
        .filter((p) => !p.isExternal)
        .reduce((sum, p) => sum + p.amount, 0),
    );
    const paymentStatus =
      confirmedTotal >= finalTotal
        ? 'paid'
        : confirmedTotal > 0
          ? 'partial'
          : 'unpaid';

    if(cashOutbox&&(paymentStatus!=='paid'||finalPayments.length!==1||finalPayments[0].method!=='cash'||finalPayments[0].amount!==finalTotal))throw new ConflictException({code:'POS_CASH_OUTBOX_REVIEW',message:'Cash tender could not be matched exactly to the authoritative sale.'});

    // ORDER STATUS AUTHORITY — server-derived lifecycle state.
    // A sale is born 'pending' only while an external payment awaits provider
    // confirmation; it is never born 'void' and never completed because the
    // client asked.
    const hasUnconfirmedExternal = finalPayments.some((p) => p.isExternal);
    const orderStatus: 'pending' | 'completed' = (hasUnconfirmedExternal||!!pochiReceipt||cashOutbox)
      ? 'pending'
      : 'completed';

    const orderNumber = `STK-${new Date().getFullYear()}-${nanoid(6).toUpperCase()}`;

    const cashierId = userId;
    const cashierName = actorName || 'Unknown Cashier';

    let order: OrderDocument;
    try {
      order = new this.orderModel({
        shopId: new Types.ObjectId(shopId),
        branchId: branchId ? new Types.ObjectId(branchId) : undefined,
        userId: new Types.ObjectId(userId),
        orderNumber,
        idempotencyKey: dto.idempotencyKey,
        airtelReceiptKey: airtelReceipt,
        pochiReceiptKey: pochiReceipt,
        pochiCompletion: pochiReceipt?'recording':undefined,
        cashOutboxCompletion:cashOutbox?'recording':undefined,
        shiftId: shiftObjectId,
        items: authoritativeItems,
        subtotal,
        tax,
        total: finalTotal,
        currency: orderCurrency,
        status: orderStatus,
        paymentStatus,
        payments: finalPayments.map(({ isExternal, ...record }) => record),
        notes: dto.notes,
        customerId: dto.customerId
          ? new Types.ObjectId(dto.customerId)
          : undefined,
        customerName: dto.customerName,
        customerPhone: dto.customerPhone,
        loyaltyPointsRedeemed,
        loyaltyDiscount,
        cashierId,
        cashierName,
        isOffline: dto.isOffline ?? false,
      });

      await order.save();
    } catch (error: any) {
      // Concurrent duplicate: both requests passed the pre-check and raced on
      // the tenant-scoped unique index. Recover the canonical original instead
      // of surfacing an uncontrolled failure. No stock has been mutated by the
      // loser at this point (stock reduction happens after order creation).
      if (error?.code === 11000 && dto.idempotencyKey) {
        const canonical = await this.findOrderByIdempotencyKey(
          shopId,
          dto.idempotencyKey,
        );
        if (canonical) {
          this.assertSameLogicalCheckout(canonical, dto);
          this.assertPochiCompleted(canonical);
          assertCashOutboxReplay(canonical,dto,userId,branchId);
          this.logger.log(
            `Concurrent duplicate checkout resolved for key ${dto.idempotencyKey} - returning canonical order ${canonical.orderNumber}`,
          );
          return canonical;
        }
      }
      if(error?.code===11000&&pochiReceipt&&error?.keyPattern?.pochiReceiptKey)throw new ConflictException('This Pochi receipt is already recorded in this shop. Review Orders.');
      if (error?.code === 11000 && airtelReceipt && error?.keyPattern?.airtelReceiptKey) {
        throw new ConflictException('This Airtel receipt is already attached to a sale in this shop. Check Orders before taking another payment.');
      }
      throw new InternalServerErrorException(
        `Failed to create order: ${error?.message || 'Unknown error'}`,
      );
    }

    // STEP 4b: AWARD LOYALTY POINTS (if customer is linked and payment completed)
    let loyaltyPointsEarned = 0;
    if (dto.customerId && paymentStatus === 'paid' && !pochiReceipt) {
      try {
        const earnResult = await this.loyaltyService.earnPoints(
          shopId,
          dto.customerId,
          finalTotal,
          `Purchase: Order #${orderNumber}`,
          order._id.toString(),
        );
        if (earnResult) {
          const award = earnResult.transactions?.find(t => t.type === 'earn' && t.orderId === order._id.toString());
          loyaltyPointsEarned = award?.amount ?? 0;
          order.loyaltyPointsEarned = loyaltyPointsEarned;
          await order.save();
          this.logger.log(
            `Awarded ${loyaltyPointsEarned} loyalty points to customer ${dto.customerId}`,
          );
        }
      } catch (error: any) {
        this.logger.warn(`Failed to award loyalty points: ${error?.message}`);
        // Don't fail checkout if loyalty awarding fails
      }

      // Update customer purchase stats
      try {
        await this.customersService.updatePurchaseStats(
          shopId,
          dto.customerId,
          finalTotal,
        );
      } catch (error: any) {
        this.logger.warn(
          `Failed to update customer purchase stats: ${error?.message}`,
        );
      }
    }

    // STEP 4.5: LOG CHECKOUT ACTIVITY
    try {
      await this.activityService.logActivity(
        shopId,
        userId,
        cashierName,
        'cashier',
        'checkout',
        {
          orderNumber: order.orderNumber,
          total: order.total,
          itemCount: order.items.length,
          paymentStatus: order.paymentStatus,
          orderItems: order.items.map((item) => ({
            name: item.name,
            quantity: item.quantity,
            price: item.unitPrice,
          })),
        },
        undefined, // ipAddress
        undefined, // userAgent
        branchId, // Include branchId for branch-specific activity tracking
      );
    } catch (error: any) {
      // Log error but don't fail checkout - activity logging should not break the transaction
      console.error(
        `Failed to log checkout activity for order ${order.orderNumber}:`,
        error,
      );
    }

    // STEP 5: REDUCE INVENTORY ONCE PER PRODUCT using the combined quantity.
    // If any item fails, we have the order ID for manual reconciliation
    const stockReductionErrors: string[] = [];

    for (const item of stockItems.values()) {
      try {
        // P0-2: the decrement carries durable mutation evidence keyed to the
        // canonical order; the StockAdjustment audit projection happens inside
        // updateStock (exactly one sale record per logical movement).
        const updatedProduct = await this.inventoryService.updateStock(
          shopId,
          item.productId,
          -item.quantity, // Negative = reduction
          {
            mutationId: `sale:${order._id.toString()}:${item.productId}`,
            reason: 'sale',
            actor: userId,
            referenceType: 'order',
            referenceId: order._id.toString(),
            notes: `Order ${orderNumber} - ${item.name} x${item.quantity}`,
          },
        );

        if (!updatedProduct) {
          stockReductionErrors.push(
            `Product ${item.productId} not found in shop ${shopId}`,
          );
          continue;
        }
      } catch (error: any) {
        stockReductionErrors.push(
          `Failed to reduce stock for ${item.name}: ${error?.message || 'Unknown error'}`,
        );
      }
    }

    // STEP 6: HANDLE PARTIAL FAILURES
    if (stockReductionErrors.length > 0) {
      // Log errors but don't fail - order is created, inventory will be manually reconciled
      console.error(
        `Stock reduction errors for order ${orderNumber}:`,
        stockReductionErrors,
      );

      // Update order with warning
      order.notes =
        (order.notes || '') +
        `\n⚠️ INVENTORY SYNC WARNING: ${stockReductionErrors.join('; ')}`;
      await order.save();
    }

    if(cashOutbox&&stockReductionErrors.length){
      await this.markCashOutboxReview(order,'stock_reconciliation_required');
      throw new ConflictException({code:'POS_CASH_OUTBOX_REVIEW',message:'Cash sale preserved; stock reconciliation required.'});
    }
    if(pochiReceipt&&stockReductionErrors.length){
      await this.markPochiReview(order,'stock_reconciliation_required');
      throw new ConflictException({code:'POS_POCHI_REVIEW',message:'Receipt saved; stock reconciliation required. Review existing order, do not record another sale.'});
    }

    // STEP 7: RECORD PAYMENT TRANSACTIONS FOR ANALYTICS
    // Status is server-derived: external methods (mpesa/stripe) stay pending
    // until provider confirmation; client-supplied receipts/charge IDs are
    // never treated as settlement evidence.
    for (const payment of finalPayments) {
      try {
        await this.paymentTransactionService.createTransaction({
          shopId,
          orderId: order._id.toString(),
          orderNumber: order.orderNumber,
          cashierId: userId,
          cashierName,
          branchId: branchId,
          paymentMethod: payment.method as
            | 'cash'
            | 'card'
            | 'mpesa'
            | 'send_money'
            | 'airtel_money'
            | 'pochi_la_biashara'
            | 'qr'
            | 'stripe'
            | 'bank'
            | 'other',
          amount: payment.amount,
          status: payment.status as 'completed' | 'pending' | 'failed',
          customerName: dto.customerName,
          customerPhone: payment.customerPhone,
          amountTendered: payment.amountTendered,
          change: payment.change,
          referenceNumber: payment.reference,
          pochiVerification: payment.pochiVerification,
          notes: payment.notes,
        });
      } catch (error: any) {
        if(cashOutbox){
          await this.markCashOutboxReview(order,'payment_projection_required');
          throw new ConflictException({code:'POS_CASH_OUTBOX_REVIEW',message:'Cash sale preserved; payment reconciliation required.'});
        }
        if(pochiReceipt){
          await this.markPochiReview(order,'payment_projection_required');
          throw new ConflictException({code:'POS_POCHI_REVIEW',message:'Receipt saved; payment record reconciliation required. Review existing order.'});
        }
        // Log error but don't fail - payment transaction logging should not break checkout
        console.error(
          `Failed to record payment transaction for order ${orderNumber}:`,
          error,
        );
      }
    }

    if(cashOutbox){
      const result=await this.orderModel.updateOne({_id:order._id,shopId:new Types.ObjectId(shopId),cashOutboxCompletion:'recording',status:'pending'},{$set:{cashOutboxCompletion:'complete',status:'completed',cashOutboxCompletedAt:new Date()}});
      if(result.modifiedCount!==1)throw new ConflictException({code:'POS_CASH_OUTBOX_REVIEW',message:'Cash sale completion unconfirmed. Preserve the original record.'});
      order.cashOutboxCompletion='complete';order.status='completed';
    }
    if(pochiReceipt){
      const result=await this.orderModel.updateOne({_id:order._id,shopId:new Types.ObjectId(shopId),pochiReceiptKey:pochiReceipt,pochiCompletion:'recording',status:'pending'},
        {$set:{pochiCompletion:'complete',status:'completed',pochiCompletedAt:new Date()}});
      if(result.modifiedCount!==1)throw new ConflictException({code:'POS_POCHI_REVIEW',message:'Pochi completion unconfirmed. Review existing order.'});
      order.pochiCompletion='complete';order.status='completed';
    }
    // Invalidate orders cache for this shop after creating new order
    this.cacheService.deletePattern(`shop:${shopId}:orders:*`);

    return order;
  }

  /**
   * DUPLICATE-SUBMISSION PROTECTION HELPERS
   */

  async cashOutboxAvailable(shopId:string):Promise<boolean>{
    if(!cashOutboxPilotAllowed(shopId))return false;
    try{
      const shop=await this.shopModel.findById(new Types.ObjectId(shopId)).select('status').lean<{status?:string}|null>().exec();
      if(shop?.status!=='active')return false;
      const indexes=await this.orderModel.collection.listIndexes().toArray();
      return indexes.some(i=>i.unique===true&&Object.keys(i.key??{}).length===2&&i.key?.shopId===1&&i.key?.idempotencyKey===1&&i.partialFilterExpression?.idempotencyKey?.$exists===true&&Object.keys(i.partialFilterExpression??{}).length===1);
    }catch{return false;}
  }
  private async markCashOutboxReview(order:OrderDocument,reason:string){
    await this.orderModel.updateOne({_id:order._id,shopId:order.shopId,cashOutboxCompletion:'recording'},{$set:{cashOutboxCompletion:'review',cashOutboxReviewReason:reason}});
    this.cacheService.deletePattern('shop:'+String(order.shopId)+':orders:*');
  }
  private assertPochiCompleted(order:OrderDocument){
    if(isPochiOrder(order)&&!completedPochiEvidence(order)){
      throw new ConflictException({code:'POS_POCHI_REVIEW',message:'Existing Pochi receipt requires reconciliation. Do not create another sale.'});
    }
  }
  private async markPochiReview(order:OrderDocument,reason:string){
    await this.orderModel.updateOne({_id:order._id,shopId:order.shopId,pochiCompletion:'recording'},{$set:{pochiCompletion:'review',pochiReviewReason:reason}});
    this.cacheService.deletePattern('shop:'+String(order.shopId)+':orders:*');
  }
  async manualPochiAvailable(shopId:string):Promise<boolean>{
    if(!pochiPilotAllowed(shopId,process.env.POCHI_CHECKOUT_ENABLED,process.env.POCHI_PILOT_SHOP_IDS))return false;
    try{
      const shop=await this.shopModel.findById(new Types.ObjectId(shopId)).select('status currency').lean<{status?:string;currency?:string}|null>().exec();
      if(!shop||shop.status!=='active'||shop.currency!=='KES')return false;
      const indexes=await this.orderModel.collection.listIndexes().toArray();
      const receiptReady=indexes.some(i=>i.name==='shop_pochi_receipt_unique'&&i.unique===true&&Object.keys(i.key??{}).length===2&&i.key?.shopId===1&&i.key?.pochiReceiptKey===1&&i.partialFilterExpression?.pochiReceiptKey?.$type==='string'&&Object.keys(i.partialFilterExpression??{}).length===1);
      const replayReady=indexes.some(i=>i.unique===true&&Object.keys(i.key??{}).length===2&&i.key?.shopId===1&&i.key?.idempotencyKey===1&&i.partialFilterExpression?.idempotencyKey?.$exists===true&&Object.keys(i.partialFilterExpression??{}).length===1);
      return receiptReady&&replayReady&&await this.paymentTransactionService.manualPochiProjectionAvailable();
    }catch{return false;}
  }

  async manualAirtelAvailable(): Promise<boolean> {
    try {
      const indexes = await this.orderModel.collection.listIndexes().toArray();
      return indexes.some((i) => i.name === 'shop_airtel_receipt_unique' && i.unique === true &&
        i.key?.shopId === 1 && i.key?.airtelReceiptKey === 1 &&
        i.partialFilterExpression?.airtelReceiptKey?.$type === 'string');
    } catch {
      return false;
    }
  }

  private async findOrderByIdempotencyKey(
    shopId: string,
    idempotencyKey: string,
  ): Promise<OrderDocument | null> {
    return this.orderModel.findOne({
      shopId: new Types.ObjectId(shopId),
      idempotencyKey,
    });
  }

  /**
   * The same key must never be reused for a different logical transaction.
   * The persisted sale is the comparison evidence. Only legitimate client
   * BUSINESS INTENT is compared:
   *   - product IDs + quantities (order-normalized)
   *   - customer
   *   - payment intent: method + tender allocation (order-normalized, so
   *     equivalent split compositions in different array order match)
   *   - loyalty redemption intent
   * Client-asserted business TRUTH is deliberately excluded: unit price,
   * tax rate, cashier identity, order status, provider evidence (M-Pesa
   * receipts, Stripe references) and client-calculated totals. A retry that
   * merely changes those ignored values is still the same logical checkout
   * and must resolve to the canonical original, not conflict. A retry that
   * changes payment method, tender composition, or loyalty redemption is a
   * different logical checkout and must conflict.
   */
  private assertSameLogicalCheckout(
    existing: OrderDocument,
    dto: CheckoutDto,
  ): void {
    const intentFingerprint = (
      items: Array<{ productId: string; quantity: number }>,
    ) =>
      [...(items ?? [])]
        .map((item) => `${canonicalProductId(String(item.productId))}|${item.quantity}`)
        .sort()
        .join(';');

    // Normalized payment intent: method + allocated amount per tender.
    // Provider evidence (receipts, references, client status) is excluded.
    // QUALITY-CORE1 R1: external (mpesa/stripe) allocation amounts are
    // server-derived, so the client-sent amount is a hint — a retry that
    // changes only an external hint amount is the SAME logical checkout and
    // must resolve to the canonical original. Non-external amounts are tender
    // evidence and remain part of the fingerprint.
    const paymentIntentFingerprint = (
      payments: Array<{ method?: string; amount?: number; reference?: string; manualAirtelTill?: string; manualPochiDestination?: string }>,
    ) =>
      [...(payments ?? [])]
        .map((p) =>
          EXTERNAL_SETTLEMENT_METHODS.has(p.method ?? '')
            ? `${p.method ?? ''}|hint`
            : p.method === POCHI_PAYMENT_METHOD
              ? JSON.stringify([p.method,p.amount,p.reference?.trim().toUpperCase(),p.manualPochiDestination])
            : p.method === 'airtel_money'
              ? JSON.stringify([p.method, p.amount, p.reference?.trim().toUpperCase(), p.manualAirtelTill])
              : `${p.method ?? ''}|${p.amount ?? 0}`,
        )
        .sort()
        .join(';');

    const existingCustomerId = existing.customerId
      ? existing.customerId.toString()
      : undefined;
    const sameCustomer =
      (existingCustomerId ?? null) === (dto.customerId ?? null);

    const samePaymentIntent =
      (existing.payments?.length ?? 0) === (dto.payments?.length ?? -1) &&
      paymentIntentFingerprint(existing.payments) ===
        paymentIntentFingerprint(dto.payments ?? []);

    const sameLoyaltyIntent =
      (existing.loyaltyPointsRedeemed ?? 0) ===
      (dto.loyaltyPointsToRedeem ?? 0);

    if (
      (existing.items?.length ?? 0) !== (dto.items?.length ?? -1) ||
      intentFingerprint(existing.items) !== intentFingerprint(dto.items) ||
      !sameCustomer ||
      !samePaymentIntent ||
      !sameLoyaltyIntent
    ) {
      throw new ConflictException(
        'This idempotency key was already used for a different checkout. Use a new key for a new checkout.',
      );
    }
  }

  async listOrders(shopId: string, limit = 50): Promise<OrderDocument[]> {
    return this.orderModel
      .find({ shopId: new Types.ObjectId(shopId) })
      .sort({ createdAt: -1 })
      .limit(Math.min(limit, 200))
      .exec();
  }

  /**
   * List orders with pagination and filters
   * Includes caching for improved performance
   */
  async listOrdersPaginated(
    shopId: string,
    options: {
      page?: number;
      limit?: number;
      status?: string;
      paymentStatus?: string;
      dateFrom?: Date;
      dateTo?: Date;
      branchId?: string;
      search?: string;
    } = {},
  ): Promise<PaginatedResponse<OrderDocument>> {
    const {
      page = 1,
      limit = 20,
      status,
      paymentStatus,
      dateFrom,
      dateTo,
      branchId,
      search,
    } = options;

    // Generate cache key based on all filter parameters
    const cacheKey = CacheService.paginatedKey(shopId, 'orders', page, limit, {
      status,
      paymentStatus,
      dateFrom: dateFrom?.toISOString(),
      dateTo: dateTo?.toISOString(),
      branchId,
      search,
    });

    // Try to get from cache first (30 second TTL for orders)
    return this.cacheService.getOrSet(
      cacheKey,
      async () => {
        const query: any = { shopId: new Types.ObjectId(shopId) };

        if (status) query.status = status;
        if (paymentStatus) query.paymentStatus = paymentStatus;
        if (branchId) query.branchId = new Types.ObjectId(branchId);

        if (dateFrom || dateTo) {
          query.createdAt = {};
          if (dateFrom) query.createdAt.$gte = dateFrom;
          if (dateTo) query.createdAt.$lte = dateTo;
        }

        if (search) {
          query.$or = [
            { orderNumber: { $regex: search, $options: 'i' } },
            { customerName: { $regex: search, $options: 'i' } },
            { customerPhone: { $regex: search, $options: 'i' } },
          ];
        }

        const skip = (page - 1) * Math.min(limit, 100);
        const actualLimit = Math.min(limit, 100);

        const [data, total] = await Promise.all([
          this.orderModel
            .find(query)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(actualLimit)
            .lean()
            .exec(),
          this.orderModel.countDocuments(query),
        ]);

        return createPaginatedResponse(
          data as OrderDocument[],
          total,
          page,
          actualLimit,
        );
      },
      CACHE_TTL.SHORT, // 30 seconds cache for orders
    );
  }

  // PHASE 3: Branch-specific queries
  async listOrdersByBranch(
    shopId: string,
    branchId: string,
    limit = 50,
  ): Promise<OrderDocument[]> {
    return this.orderModel
      .find({
        shopId: new Types.ObjectId(shopId),
        branchId: new Types.ObjectId(branchId),
      })
      .sort({ createdAt: -1 })
      .limit(Math.min(limit, 200))
      .exec();
  }

  async findOrderById(
    shopId: string,
    id: string,
  ): Promise<OrderDocument | null> {
    return this.orderModel
      .findOne({ _id: id, shopId: new Types.ObjectId(shopId) })
      .exec();
  }

  async findByOrderNumber(
    shopId: string,
    orderNumber: string,
  ): Promise<OrderDocument | null> {
    return this.orderModel
      .findOne({ orderNumber, shopId: new Types.ObjectId(shopId) })
      .exec();
  }

  async getDailySales(
    shopId: string,
    date: Date,
  ): Promise<{
    totalRevenue: number;
    totalOrders: number;
    completedOrders: number;
    totalItems: number;
    topProducts: Array<{
      productId: string;
      name: string;
      quantity: number;
      revenue: number;
    }>;
  }> {
    const { start: startOfDay, end: endOfDay } = shopDayForInstant(date, await readShopTimezone(this.shopModel, shopId));

    const orders = await this.orderModel
      .find({
        shopId: new Types.ObjectId(shopId),
        createdAt: { $gte: startOfDay, $lt: endOfDay },
        status: 'completed',
      })
      .exec();

    let totalRevenue = 0;
    let totalItems = 0;
    const productMap = new Map<
      string,
      { name: string; quantity: number; revenue: number }
    >();

    orders.forEach((order) => {
      totalRevenue += order.total;
      order.items.forEach((item) => {
        totalItems += item.quantity;
        const existing = productMap.get(item.productId) || {
          name: item.name,
          quantity: 0,
          revenue: 0,
        };
        existing.quantity += item.quantity;
        existing.revenue += item.lineTotal;
        productMap.set(item.productId, existing);
      });
    });

    const topProducts = Array.from(productMap.entries())
      .map(([productId, data]) => ({ productId, ...data }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 10);

    return {
      totalRevenue,
      totalOrders: orders.length,
      completedOrders: orders.length,
      totalItems,
      topProducts,
    };
  }

  // PHASE 3: Branch-specific daily sales
  async getDailySalesByBranch(
    shopId: string,
    branchId: string,
    date: Date,
  ): Promise<{
    totalRevenue: number;
    totalOrders: number;
    completedOrders: number;
    totalItems: number;
    topProducts: Array<{
      productId: string;
      name: string;
      quantity: number;
      revenue: number;
    }>;
  }> {
    const { start: startOfDay, end: endOfDay } = shopDayForInstant(date, await readShopTimezone(this.shopModel, shopId));

    const orders = await this.orderModel
      .find({
        shopId: new Types.ObjectId(shopId),
        branchId: new Types.ObjectId(branchId),
        createdAt: { $gte: startOfDay, $lt: endOfDay },
        status: 'completed',
      })
      .exec();

    let totalRevenue = 0;
    let totalItems = 0;
    const productMap = new Map<
      string,
      { name: string; quantity: number; revenue: number }
    >();

    orders.forEach((order) => {
      totalRevenue += order.total;
      order.items.forEach((item) => {
        totalItems += item.quantity;
        const existing = productMap.get(item.productId) || {
          name: item.name,
          quantity: 0,
          revenue: 0,
        };
        existing.quantity += item.quantity;
        existing.revenue += item.lineTotal;
        productMap.set(item.productId, existing);
      });
    });

    const topProducts = Array.from(productMap.entries())
      .map(([productId, data]) => ({ productId, ...data }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 10);

    return {
      totalRevenue,
      totalOrders: orders.length,
      completedOrders: orders.length,
      totalItems,
      topProducts,
    };
  }

  /**
   * Get overall shop statistics for dashboard
   * Supports optional branchId filter for branch-specific stats
   */
  /** Read-only snapshot of the current shop-local order cohort. */
  async getOwnerDailySummary(shopId: string, branchId?: string) {
    const shop = await this.shopModel.findById(new Types.ObjectId(shopId)).select('status timezone country currency').lean<{ status?: string; timezone?: string; country?: string; currency?: string } | null>().exec();
    if (!shop || shop.status !== 'active') throw new ForbiddenException('Active shop required');
    const timezone = shopTimezone(shop);
    const asOf = new Date();
    const { start, end } = shopDayForInstant(asOf, timezone);
    const orders = await this.orderModel.find({
      shopId: new Types.ObjectId(shopId),
      ...(branchId ? { branchId: new Types.ObjectId(branchId) } : {}),
      createdAt: { $gte: start, $lt: end, $lte: asOf },
      status: { $in: ['pending', 'completed'] }, transactionType: 'sale', deletedAt: null,
    }).select('status total currency payments refunds paymentStatus pochiReceiptKey pochiCompletion').limit(5001).lean().exec();
    if (orders.length > 5000) throw new ServiceUnavailableException('Daily summary exceeds supported snapshot size');
    return { date: localYmd(asOf, timezone), timezone, asOf: asOf.toISOString(), branchId: branchId ?? null, ...ownerDailyFacts(orders, shop.currency) };
  }

  async getShopStats(
    shopId: string,
    branchId?: string,
  ): Promise<{
    totalRevenue: number;
    totalOrders: number;
    totalProducts: number;
    totalCustomers: number;
    lowStockProducts: number;
    pendingOrders: number;
    todayRevenue: number;
    todayOrders: number;
    branchId?: string;
  }> {
    const { start: today, end: endOfToday } = shopDayForInstant(new Date(), await readShopTimezone(this.shopModel, shopId));

    // Build base query with optional branch filter
    const baseQuery: any = {
      shopId: new Types.ObjectId(shopId),
      status: 'completed',
    };

    // Add branch filter if provided
    if (branchId) {
      baseQuery.branchId = new Types.ObjectId(branchId);
      this.logger.log(`Filtering stats for branch: ${branchId}`);
    }

    // Get all completed orders (filtered by branch if specified)
    const allOrders = await this.orderModel.find(baseQuery).exec();

    // Get today's orders (filtered by branch if specified)
    const todayOrders = await this.orderModel
      .find({
        ...baseQuery,
        createdAt: { $gte: today, $lt: endOfToday },
      })
      .exec();

    // Calculate totals
    const totalRevenue = allOrders.reduce(
      (sum, order) => sum + (order.total || 0),
      0,
    );
    const todayRevenue = todayOrders.reduce(
      (sum, order) => sum + (order.total || 0),
      0,
    );

    // Get product count from inventory service - filter by branch if specified
    let totalProducts = 0;
    let lowStockProducts = 0;
    try {
      const products = await this.inventoryService.listProducts(shopId, {
        limit: 1000,
        branchId: branchId, // Pass branchId for branch-specific inventory
      });
      totalProducts = products.length;
      lowStockProducts = products.filter(
        (p: any) => (p.stock || 0) <= (p.lowStockThreshold || 5),
      ).length;
    } catch (err) {
      console.error('Failed to get product stats:', err);
    }

    // Get unique customers (from orders with customerName)
    const uniqueCustomers = new Set(
      allOrders
        .filter((o) => o.customerName)
        .map((o) => o.customerName?.toLowerCase()),
    );

    return {
      totalRevenue,
      totalOrders: allOrders.length,
      totalProducts,
      totalCustomers: uniqueCustomers.size,
      lowStockProducts,
      pendingOrders: 0, // Could track pending orders if needed
      todayRevenue,
      todayOrders: todayOrders.length,
      branchId: branchId || undefined,
    };
  }

  /**
   * Get cashier-specific statistics
   */
  async getCashierStats(
    shopId: string,
    userId: string,
  ): Promise<{
    todaySales: number;
    todayTransactions: number;
    totalSales: number;
    totalTransactions: number;
    averageTransaction: number;
    recentOrders: any[];
  }> {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const endOfToday = new Date();
    endOfToday.setHours(23, 59, 59, 999);

    // Get today's orders for this cashier
    const todayOrders = await this.orderModel
      .find({
        shopId: new Types.ObjectId(shopId),
        userId: new Types.ObjectId(userId),
        status: 'completed',
        createdAt: { $gte: today, $lte: endOfToday },
      })
      .sort({ createdAt: -1 })
      .exec();

    // Get all orders for this cashier (last 30 days)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const allOrders = await this.orderModel
      .find({
        shopId: new Types.ObjectId(shopId),
        userId: new Types.ObjectId(userId),
        status: 'completed',
        createdAt: { $gte: thirtyDaysAgo },
      })
      .sort({ createdAt: -1 })
      .exec();

    // Calculate stats
    const todaySales = todayOrders.reduce(
      (sum, order) => sum + (order.total || 0),
      0,
    );
    const totalSales = allOrders.reduce(
      (sum, order) => sum + (order.total || 0),
      0,
    );
    const averageTransaction =
      allOrders.length > 0 ? totalSales / allOrders.length : 0;

    // Get recent orders (last 10)
    const recentOrders = todayOrders.slice(0, 10).map((order) => ({
      id: order._id,
      orderNumber: order.orderNumber,
      total: order.total,
      items: order.items.length,
      paymentStatus: order.paymentStatus,
      createdAt: (order as any).createdAt,
    }));

    return {
      todaySales,
      todayTransactions: todayOrders.length,
      totalSales,
      totalTransactions: allOrders.length,
      averageTransaction: Math.round(averageTransaction),
      recentOrders,
    };
  }

  /**
   * Get stats for all cashiers in a shop (for admin dashboard)
   */
  async getAllCashierStats(shopId: string): Promise<
    Array<{
      userId: string;
      cashierName: string;
      todaySales: number;
      todayTransactions: number;
      totalSales: number;
      totalTransactions: number;
    }>
  > {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const endOfToday = new Date();
    endOfToday.setHours(23, 59, 59, 999);

    // Get all orders for this shop today
    const todayOrders = await this.orderModel
      .find({
        shopId: new Types.ObjectId(shopId),
        status: 'completed',
        createdAt: { $gte: today, $lte: endOfToday },
      })
      .exec();

    // Get all orders for this shop (last 30 days)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const allOrders = await this.orderModel
      .find({
        shopId: new Types.ObjectId(shopId),
        status: 'completed',
        createdAt: { $gte: thirtyDaysAgo },
      })
      .exec();

    // Group by userId
    const cashierMap = new Map<
      string,
      {
        userId: string;
        cashierName: string;
        todaySales: number;
        todayTransactions: number;
        totalSales: number;
        totalTransactions: number;
      }
    >();

    // Process today's orders
    todayOrders.forEach((order) => {
      const id = order.userId.toString();
      const existing = cashierMap.get(id) || {
        userId: id,
        cashierName: order.cashierName || 'Unknown',
        todaySales: 0,
        todayTransactions: 0,
        totalSales: 0,
        totalTransactions: 0,
      };
      existing.todaySales += order.total || 0;
      existing.todayTransactions += 1;
      if (order.cashierName) existing.cashierName = order.cashierName;
      cashierMap.set(id, existing);
    });

    // Process all orders for totals
    allOrders.forEach((order) => {
      const id = order.userId.toString();
      const existing = cashierMap.get(id) || {
        userId: id,
        cashierName: order.cashierName || 'Unknown',
        todaySales: 0,
        todayTransactions: 0,
        totalSales: 0,
        totalTransactions: 0,
      };
      existing.totalSales += order.total || 0;
      existing.totalTransactions += 1;
      if (order.cashierName) existing.cashierName = order.cashierName;
      cashierMap.set(id, existing);
    });

    return Array.from(cashierMap.values()).sort(
      (a, b) => b.todaySales - a.todaySales,
    );
  }

  /**
   * Get comprehensive sales analytics
   * Properly filters all data based on the selected range
   * Supports branch-specific analytics when branchId is provided
   */
  async getSalesAnalytics(
    shopId: string,
    range: string = 'month',
    branchId?: string,
  ) {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const DAY_MS = 24 * 60 * 60 * 1000;

    // Determine current period and previous period for comparison
    let periodStart: Date;
    let prevPeriodStart: Date;
    let prevPeriodEnd: Date;
    let trendDays: number;

    switch (range) {
      case 'today':
        periodStart = today;
        prevPeriodStart = new Date(today.getTime() - DAY_MS);
        prevPeriodEnd = today;
        trendDays = 1; // hourly only for today
        break;
      case 'week':
        periodStart = new Date(today.getTime() - 7 * DAY_MS);
        prevPeriodStart = new Date(today.getTime() - 14 * DAY_MS);
        prevPeriodEnd = periodStart;
        trendDays = 7;
        break;
      case 'year':
        periodStart = new Date(today.getTime() - 365 * DAY_MS);
        prevPeriodStart = new Date(today.getTime() - 730 * DAY_MS);
        prevPeriodEnd = periodStart;
        trendDays = 365;
        break;
      default: // month
        periodStart = new Date(today.getTime() - 30 * DAY_MS);
        prevPeriodStart = new Date(today.getTime() - 60 * DAY_MS);
        prevPeriodEnd = periodStart;
        trendDays = 30;
        break;
    }

    // Build base query - filter by branch if provided
    const baseQuery: any = {
      shopId: new Types.ObjectId(shopId),
      status: 'completed',
    };
    if (branchId) {
      baseQuery.branchId = new Types.ObjectId(branchId);
    }

    // Fetch current period, previous period (for comparison), and all-time orders
    const [periodOrders, prevPeriodOrders, allOrders] = await Promise.all([
      this.orderModel
        .find({
          ...baseQuery,
          createdAt: { $gte: periodStart },
        })
        .exec(),
      this.orderModel
        .find({
          ...baseQuery,
          createdAt: { $gte: prevPeriodStart, $lt: prevPeriodEnd },
        })
        .exec(),
      this.orderModel.find(baseQuery).exec(),
    ]);

    // Current period metrics
    const periodRevenue = periodOrders.reduce(
      (sum, o) => sum + (o.total || 0),
      0,
    );
    const periodOrderCount = periodOrders.length;

    // Previous period metrics (for growth comparison)
    const prevRevenue = prevPeriodOrders.reduce(
      (sum, o) => sum + (o.total || 0),
      0,
    );
    const prevOrderCount = prevPeriodOrders.length;

    // All-time metrics
    const totalRevenue = allOrders.reduce((sum, o) => sum + (o.total || 0), 0);
    const totalOrders = allOrders.length;

    // Average order value for current period
    const averageOrderValue =
      periodOrderCount > 0 ? Math.round(periodRevenue / periodOrderCount) : 0;

    // Growth calculations
    const revenueGrowth =
      prevRevenue === 0
        ? periodRevenue > 0
          ? 100
          : 0
        : Math.round(((periodRevenue - prevRevenue) / prevRevenue) * 1000) / 10;
    const ordersGrowth =
      prevOrderCount === 0
        ? periodOrderCount > 0
          ? 100
          : 0
        : Math.round(
            ((periodOrderCount - prevOrderCount) / prevOrderCount) * 1000,
          ) / 10;

    // Top selling products for the selected period
    const productSales = new Map<
      string,
      { name: string; quantity: number; revenue: number }
    >();
    periodOrders.forEach((order) => {
      (order.items || []).forEach((item: any) => {
        const key = item.productId?.toString() || item.name;
        const existing = productSales.get(key) || {
          name: item.name || 'Unknown',
          quantity: 0,
          revenue: 0,
        };
        existing.quantity += item.quantity || 0;
        existing.revenue += (item.unitPrice || 0) * (item.quantity || 0);
        productSales.set(key, existing);
      });
    });
    const topSellingProducts = Array.from(productSales.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5);

    // Hourly breakdown for the selected period (aggregated across all days)
    const hourlyBreakdown = Array.from({ length: 16 }, (_, i) => {
      const hour = 6 + i; // 6 AM to 9 PM
      const hourOrders = periodOrders.filter((o) => {
        const doc = o as any;
        const orderHour = doc.createdAt
          ? new Date(doc.createdAt).getHours()
          : 0;
        return orderHour === hour;
      });
      return {
        hour,
        revenue: hourOrders.reduce((sum, o) => sum + (o.total || 0), 0),
        orders: hourOrders.length,
      };
    });

    // Daily trend for the selected period
    let dailyTrend: Array<{ date: string; revenue: number; orders: number }>;
    if (range === 'year') {
      // For year range, aggregate by month (12 months)
      dailyTrend = Array.from({ length: 12 }, (_, i) => {
        const monthStart = new Date(
          now.getFullYear(),
          now.getMonth() - 11 + i,
          1,
        );
        const monthEnd = new Date(
          now.getFullYear(),
          now.getMonth() - 10 + i,
          1,
        );
        const monthOrders = periodOrders.filter((o) => {
          const doc = o as any;
          if (!doc.createdAt) return false;
          const d = new Date(doc.createdAt);
          return d >= monthStart && d < monthEnd;
        });
        return {
          date: monthStart.toISOString().split('T')[0],
          revenue: monthOrders.reduce((sum, o) => sum + (o.total || 0), 0),
          orders: monthOrders.length,
        };
      });
    } else {
      const days = Math.min(trendDays, 30);
      dailyTrend = Array.from({ length: days }, (_, i) => {
        const date = new Date(today.getTime() - (days - 1 - i) * DAY_MS);
        const nextDate = new Date(date.getTime() + DAY_MS);
        const dayOrders = periodOrders.filter((o) => {
          const doc = o as any;
          if (!doc.createdAt) return false;
          const orderDate = new Date(doc.createdAt);
          return orderDate >= date && orderDate < nextDate;
        });
        return {
          date: date.toISOString().split('T')[0],
          revenue: dayOrders.reduce((sum, o) => sum + (o.total || 0), 0),
          orders: dayOrders.length,
        };
      });
    }

    // Payment methods breakdown for the selected period
    const paymentMethods = new Map<string, { count: number; total: number }>();
    periodOrders.forEach((order) => {
      if (order.payments && order.payments.length > 0) {
        order.payments.forEach((payment: any) => {
          const method = payment.method || 'cash';
          const existing = paymentMethods.get(method) || { count: 0, total: 0 };
          existing.count += 1;
          existing.total += payment.amount || 0;
          paymentMethods.set(method, existing);
        });
      } else {
        const method = 'cash';
        const existing = paymentMethods.get(method) || { count: 0, total: 0 };
        existing.count += 1;
        existing.total += order.total || 0;
        paymentMethods.set(method, existing);
      }
    });

    return {
      // Period-specific metrics
      period: range,
      periodRevenue,
      periodOrders: periodOrderCount,
      prevRevenue,
      prevOrders: prevOrderCount,
      revenueGrowth,
      ordersGrowth,
      averageOrderValue,
      // All-time totals
      totalRevenue,
      totalOrders,
      // Breakdown data
      topSellingProducts,
      hourlyBreakdown,
      dailyTrend,
      paymentMethods: Array.from(paymentMethods.entries()).map(
        ([method, data]) => ({
          method: method.charAt(0).toUpperCase() + method.slice(1),
          count: data.count,
          total: data.total,
        }),
      ),
    };
  }

  /**
   * Get orders analytics
   * Supports branch-specific analytics when branchId is provided
   */
  async getOrdersAnalytics(shopId: string, branchId?: string) {
    if (!shopId) {
      throw new BadRequestException('Shop ID is required for analytics');
    }

    try {
      const now = new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const weekAgo = new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000);
      const monthAgo = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000);

      // Build query - filter by branch if provided
      const query: any = {
        shopId: new Types.ObjectId(shopId),
        createdAt: { $gte: monthAgo },
      };
      if (branchId) {
        query.branchId = new Types.ObjectId(branchId);
      }

      // Get all orders for the month
      const monthOrders = await this.orderModel
        .find(query)
        .sort({ createdAt: -1 })
        .exec();

      // Filter orders by time period
      const todayAllOrders = monthOrders.filter((o) => {
        const doc = o as any;
        return doc.createdAt && new Date(doc.createdAt) >= today;
      });
      const weekAllOrders = monthOrders.filter((o) => {
        const doc = o as any;
        return doc.createdAt && new Date(doc.createdAt) >= weekAgo;
      });

      // Filter COMPLETED orders only (consistent with dashboard stats)
      const todayOrders = todayAllOrders.filter(
        (o) => o.status === 'completed',
      );
      const weekOrders = weekAllOrders.filter((o) => o.status === 'completed');

      // Calculate stats - use 'void' instead of 'cancelled' per schema
      const completedOrders = monthOrders.filter(
        (o) => o.status === 'completed',
      );
      const pendingOrders = monthOrders.filter((o) => o.status === 'pending');
      const voidedOrders = monthOrders.filter((o) => o.status === 'void');
      // Check transactionType for refunds
      const refundedOrders = monthOrders.filter(
        (o) => o.transactionType === 'refund',
      );

      const todayRevenue = todayOrders.reduce(
        (sum, o) => sum + (o.total || 0),
        0,
      );
      const weekRevenue = weekOrders.reduce(
        (sum, o) => sum + (o.total || 0),
        0,
      );
      const monthRevenue = completedOrders.reduce(
        (sum, o) => sum + (o.total || 0),
        0,
      );

      const completionRate =
        monthOrders.length > 0
          ? Math.round((completedOrders.length / monthOrders.length) * 1000) /
            10
          : 100;

      const averageOrderValue =
        completedOrders.length > 0
          ? Math.round(monthRevenue / completedOrders.length)
          : 0;

      // Average items per order
      const totalItems = completedOrders.reduce(
        (sum, o) => sum + (o.items?.length || 0),
        0,
      );
      const averageItemsPerOrder =
        completedOrders.length > 0
          ? Math.round((totalItems / completedOrders.length) * 10) / 10
          : 0;

      // Peak hour
      const hourCounts = new Map<number, number>();
      todayOrders.forEach((o) => {
        const doc = o as any;
        const hour = doc.createdAt ? new Date(doc.createdAt).getHours() : 12;
        hourCounts.set(hour, (hourCounts.get(hour) || 0) + 1);
      });
      let peakHour = 12;
      let maxCount = 0;
      hourCounts.forEach((count, hour) => {
        if (count > maxCount) {
          maxCount = count;
          peakHour = hour;
        }
      });

      // Orders by day for the week
      const ordersByDay = Array.from({ length: 7 }, (_, i) => {
        const date = new Date(today.getTime() - (6 - i) * 24 * 60 * 60 * 1000);
        const nextDate = new Date(date.getTime() + 24 * 60 * 60 * 1000);
        const dayOrders = weekOrders.filter((o) => {
          const doc = o as any;
          if (!doc.createdAt) return false;
          const orderDate = new Date(doc.createdAt);
          return orderDate >= date && orderDate < nextDate;
        });
        const dayCompleted = dayOrders.filter((o) => o.status === 'completed');
        return {
          date: date.toISOString().split('T')[0],
          count: dayOrders.length,
          revenue: dayCompleted.reduce((sum, o) => sum + (o.total || 0), 0),
        };
      });

      // Recent orders
      const recentOrders = monthOrders.slice(0, 10).map((o) => {
        const doc = o as any;
        return {
          _id: o._id.toString(),
          orderNumber: o.orderNumber,
          total: o.total || 0,
          status: o.status,
          paymentMethod: o.payments?.[0]?.method || 'cash',
          itemCount: o.items?.length || 0,
          customerName: o.customerName,
          createdAt: doc.createdAt,
          cashierName: o.cashierName || 'Unknown',
        };
      });

      return {
        todayOrders: todayOrders.length,
        todayRevenue,
        weekOrders: weekOrders.length,
        weekRevenue,
        monthOrders: monthOrders.length,
        monthRevenue,
        averageOrderValue,
        completionRate,
        averageItemsPerOrder,
        peakHour,
        statusBreakdown: [
          { status: 'completed', count: completedOrders.length },
          { status: 'pending', count: pendingOrders.length },
          { status: 'voided', count: voidedOrders.length },
          { status: 'refunded', count: refundedOrders.length },
        ],
        recentOrders,
        ordersByDay,
      };
    } catch (error: any) {
      throw new InternalServerErrorException(
        `Failed to load orders analytics: ${error.message}`,
      );
    }
  }

  /**
   * PROFIT ANALYTICS - Compare purchases vs sales
   *
   * Calculates comprehensive profit margins by comparing:
   * - Total cost of goods sold (from product cost prices)
   * - Total revenue from sales
   * - Stock purchase costs from purchase orders
   *
   * @param shopId - Shop ID for multi-tenant isolation
   * @param range - Time range: 'today', 'week', 'month', 'year'
   * @param branchId - Optional branch ID for branch-specific analytics
   */
  async getProfitAnalytics(
    shopId: string,
    range: string = 'month',
    branchId?: string,
  ) {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const weekAgo = new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000);
    const monthAgo = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000);
    const yearAgo = new Date(today.getTime() - 365 * 24 * 60 * 60 * 1000);

    // Determine date range
    let startDate: Date;
    switch (range) {
      case 'today':
        startDate = today;
        break;
      case 'week':
        startDate = weekAgo;
        break;
      case 'year':
        startDate = yearAgo;
        break;
      default:
        startDate = monthAgo;
    }

    // Build query - filter by branch if provided
    const query: any = {
      shopId: new Types.ObjectId(shopId),
      status: 'completed',
      createdAt: { $gte: startDate },
    };
    if (branchId) {
      query.branchId = new Types.ObjectId(branchId);
    }

    // Get completed orders for the period
    const orders = await this.orderModel.find(query).exec();

    // Calculate revenue and cost of goods sold
    let totalRevenue = 0;
    let totalCostOfGoodsSold = 0;
    let totalItemsSold = 0;
    const productProfits = new Map<
      string,
      {
        name: string;
        revenue: number;
        cost: number;
        profit: number;
        quantity: number;
        margin: number;
      }
    >();

    // Daily breakdown for trend chart
    const dailyProfits = new Map<
      string,
      { revenue: number; cost: number; profit: number; orders: number }
    >();

    for (const order of orders) {
      const orderDate = new Date((order as any).createdAt)
        .toISOString()
        .split('T')[0];
      const dayData = dailyProfits.get(orderDate) || {
        revenue: 0,
        cost: 0,
        profit: 0,
        orders: 0,
      };

      let orderCost = 0;
      for (const item of order.items || []) {
        const itemRevenue = (item.unitPrice || 0) * (item.quantity || 0);
        const itemCost = (item.cost || 0) * (item.quantity || 0);

        totalRevenue += itemRevenue;
        totalCostOfGoodsSold += itemCost;
        totalItemsSold += item.quantity || 0;
        orderCost += itemCost;

        // Track per-product profits
        const productKey = item.productId?.toString() || item.name;
        const existing = productProfits.get(productKey) || {
          name: item.name || 'Unknown',
          revenue: 0,
          cost: 0,
          profit: 0,
          quantity: 0,
          margin: 0,
        };
        existing.revenue += itemRevenue;
        existing.cost += itemCost;
        existing.profit += itemRevenue - itemCost;
        existing.quantity += item.quantity || 0;
        existing.margin =
          existing.revenue > 0
            ? Math.round((existing.profit / existing.revenue) * 1000) / 10
            : 0;
        productProfits.set(productKey, existing);
      }

      dayData.revenue += order.total || 0;
      dayData.cost += orderCost;
      dayData.profit += (order.total || 0) - orderCost;
      dayData.orders += 1;
      dailyProfits.set(orderDate, dayData);
    }

    // Calculate overall metrics
    const grossProfit = totalRevenue - totalCostOfGoodsSold;
    const grossMargin =
      totalRevenue > 0
        ? Math.round((grossProfit / totalRevenue) * 1000) / 10
        : 0;
    const averageOrderProfit =
      orders.length > 0 ? Math.round(grossProfit / orders.length) : 0;
    const averageItemProfit =
      totalItemsSold > 0 ? Math.round(grossProfit / totalItemsSold) : 0;

    // Top profitable products
    const topProfitableProducts = Array.from(productProfits.values())
      .sort((a, b) => b.profit - a.profit)
      .slice(0, 10);

    // Lowest margin products (potential issues)
    const lowMarginProducts = Array.from(productProfits.values())
      .filter((p) => p.margin < 20 && p.quantity > 0)
      .sort((a, b) => a.margin - b.margin)
      .slice(0, 5);

    // Daily trend for chart (last 30 days)
    const dailyTrend = Array.from({ length: 30 }, (_, i) => {
      const date = new Date(today.getTime() - (29 - i) * 24 * 60 * 60 * 1000);
      const dateStr = date.toISOString().split('T')[0];
      const dayData = dailyProfits.get(dateStr) || {
        revenue: 0,
        cost: 0,
        profit: 0,
        orders: 0,
      };
      return {
        date: dateStr,
        revenue: dayData.revenue,
        cost: dayData.cost,
        profit: dayData.profit,
        orders: dayData.orders,
        margin:
          dayData.revenue > 0
            ? Math.round((dayData.profit / dayData.revenue) * 1000) / 10
            : 0,
      };
    });

    return {
      // Summary metrics
      totalRevenue,
      totalCostOfGoodsSold,
      grossProfit,
      grossMargin,
      totalOrders: orders.length,
      totalItemsSold,
      averageOrderProfit,
      averageItemProfit,
      // Product breakdowns
      topProfitableProducts,
      lowMarginProducts,
      // Trend data
      dailyTrend,
      // Period info
      period: range,
      startDate: startDate.toISOString(),
      endDate: now.toISOString(),
    };
  }
}
