import { SupplierPurchaseReviewService } from './supplier-purchase-review.service';
import { SupplierPurchaseReviewController } from './supplier-purchase-review.controller';

const SHOP = '507f1f77bcf86cd799439011';
const SUPPLIER = '507f1f77bcf86cd799439012';
const OTHER = '507f1f77bcf86cd799439013';
const row = { _id: 'p1', purchaseNumber: 'PO-1', supplierId: SUPPLIER, status: 'received', totalCost: 100 };
const chain = (docs: any[]) => ({
  select: () => ({ sort: () => ({ limit: () => ({ lean: () => ({ exec: async () => docs }) }) }) }),
});
function fixture(pending: any[] = [], received: any[] = [row], active = true) {
  const shops = { findOne: jest.fn((_q: any) => ({ select: () => ({ lean: () => ({ exec: async () => ({ status: active ? 'active' : 'pending' }) }) }) })) };
  const purchases = { find: jest.fn((q: any) => chain(q.status === 'pending' ? pending : received)) };
  const suppliers = { find: jest.fn((_q: any) => ({ select: () => ({ lean: () => ({ exec: async () => [{ _id: SUPPLIER, name: 'Local supplier' }] }) }) })) };
  return { service: new SupplierPurchaseReviewService(shops as any, purchases as any, suppliers as any), shops, purchases, suppliers };
}

describe('supplier purchase review', () => {
  it('scopes both purchase states and supplier resolution to the shop', async () => {
    const f = fixture([], [row, { ...row, _id: 'p2', supplierId: OTHER }]);
    const result = await f.service.read(SHOP);
    for (const [q] of f.purchases.find.mock.calls) expect(String(q.shopId)).toBe(SHOP);
    expect(f.purchases.find.mock.calls.map(([q]) => q.status)).toEqual(['pending', 'received']);
    expect(String(f.suppliers.find.mock.calls[0][0].shopId)).toBe(SHOP);
    expect(result.received.map(r => r.supplierName)).toEqual(['Local supplier', null]);
  });
  it('does not imply debt, currency or settlement from receiving or a recorded cost', async () => {
    const f = fixture([{ ...row, status: 'pending', receivingClaimId: 'claim' }], [row, { ...row, _id: 'p2', totalCost: -1 }]);
    const result = await f.service.read(SHOP);
    expect(result.pending[0]).toMatchObject({ receivingInProgress: true, currency: null, settlementStatus: 'unknown' });
    expect(result.received[0]).toMatchObject({ recordedCost: 100, currency: null, settlementStatus: 'unknown' });
    expect(result.received[1].recordedCost).toBeNull();
    expect(result).not.toHaveProperty('totalPayable');
  });
  it('bounds each result set and identifies truncation', async () => {
    const result = await fixture(Array.from({ length: 201 }, (_, i) => ({ ...row, _id: String(i), status: 'pending' })), []).service.read(SHOP);
    expect(result.pending).toHaveLength(200);
    expect(result.pendingTruncated).toBe(true);
    expect(result.receivedTruncated).toBe(false);
  });
  it('rejects inactive shops before accessing purchases and rejects cashier requests', async () => {
    const f = fixture([], [], false);
    await expect(f.service.read(SHOP)).rejects.toThrow('Active shop required');
    expect(f.purchases.find).not.toHaveBeenCalled();
    expect(() => new SupplierPurchaseReviewController(f.service).read({ shopId: SHOP, role: 'cashier' })).toThrow('Shop admin required');
  });
});
