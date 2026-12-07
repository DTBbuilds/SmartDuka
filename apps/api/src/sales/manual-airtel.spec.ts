import { validateManualAirtel } from './manual-airtel';
import type { CheckoutDto } from './dto/checkout.dto';
import { OrderSchema } from './schemas/order.schema';

const context = { currency: 'KES', shopTill: '123456', payable: 116 };
const sale = (): CheckoutDto => ({
  items: [{ productId: 'product', name: 'Test', quantity: 1, unitPrice: 100 }],
  idempotencyKey: 'test-checkout',
  expectedTotal: 116,
  payments: [{
    method: 'airtel_money', amount: 116, reference: ' abcd12 ',
    manualAirtelTill: '123456', cashierConfirmedReceipt: true,
  }],
});

describe('manual Airtel Till checkout', () => {
  it('records normalized receipt evidence for the shop-owned Till', () => {
    expect(validateManualAirtel(sale(), context)).toBe('ABCD12');
  });

  it('does not affect ordinary tender methods', () => {
    expect(validateManualAirtel({ ...sale(), payments: [{ method: 'cash', amount: 116 }] }, context)).toBeUndefined();
  });

  it.each([
    { isOffline: true }, { idempotencyKey: undefined }, { expectedTotal: 115.99 },
    { loyaltyPointsToRedeem: 1 },
    { payments: [...sale().payments!, { method: 'mpesa', amount: 1 }] },
  ])('rejects unsafe checkout inputs: %j', (override) => {
    expect(() => validateManualAirtel({ ...sale(), ...override }, context)).toThrow();
  });

  it.each([
    { manualAirtelTill: '765432' }, { reference: '' },
    { cashierConfirmedReceipt: false }, { amount: 115.99 },
    { amountTendered: 120, change: 4 },
  ])('rejects unsafe tender inputs: %j', (override) => {
    const dto = sale();
    dto.payments = [{ ...dto.payments![0], ...override }];
    expect(() => validateManualAirtel(dto, context)).toThrow();
  });

  it('fails closed if currency or Till cannot be established', () => {
    expect(() => validateManualAirtel(sale(), { ...context, currency: 'AUD' })).toThrow();
    expect(() => validateManualAirtel(sale(), { ...context, shopTill: undefined })).toThrow();
  });

  it('has a tenant-scoped unique index for Airtel receipt keys only', () => {
    expect(OrderSchema.indexes()).toEqual(expect.arrayContaining([
      [{ shopId: 1, airtelReceiptKey: 1 }, expect.objectContaining({
        unique: true, partialFilterExpression: { airtelReceiptKey: { $type: 'string' } },
      })],
    ]));
  });
});
