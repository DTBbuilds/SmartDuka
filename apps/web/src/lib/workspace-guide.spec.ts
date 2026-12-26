import { BASIC_PRODUCT_CSV, guideStorageKey, recommendedGuideStep, WORKSPACE_GUIDE_VERSION } from './workspace-guide';

describe('workspace guide', () => {
  it('scopes tutorial acknowledgement to a shop, account and guide version', () => {
    expect(guideStorageKey('shop-a', 'owner')).not.toBe(guideStorageKey('shop-b', 'owner'));
    expect(guideStorageKey('shop-a', 'owner')).not.toBe(guideStorageKey('shop-a', 'other'));
    expect(guideStorageKey('shop-a', 'owner')).toContain(WORKSPACE_GUIDE_VERSION);
  });
  it('recommends the earliest missing confirmed business milestone', () => {
    expect(recommendedGuideStep(null)).toBe(0);
    expect(recommendedGuideStep({ approved: false, product: null, paidSale: null, reconciliation: null })).toBe(0);
    expect(recommendedGuideStep({ approved: true, product: false, paidSale: false, reconciliation: false })).toBe(0);
    expect(recommendedGuideStep({ approved: true, product: true, paidSale: false, reconciliation: false })).toBe(1);
    expect(recommendedGuideStep({ approved: true, product: true, paidSale: true, reconciliation: false })).toBe(2);
    expect(recommendedGuideStep({ approved: true, product: true, paidSale: true, reconciliation: true })).toBe(3);
  });
  it('recommends payment setup after the first product for mobile-money shops only', () => {
    const empty = { approved: true, product: false, paidSale: false, reconciliation: false };
    const stocked = { ...empty, product: true };
    expect(recommendedGuideStep(empty, true)).toBe(0);
    expect(recommendedGuideStep(stocked, true)).toBe(1);
    expect(recommendedGuideStep({ ...stocked, paidSale: true }, true)).toBe(3);
    expect(recommendedGuideStep({ ...stocked, paidSale: true, reconciliation: true }, true)).toBe(4);
    expect(recommendedGuideStep({ ...stocked, paidSale: true }, false)).toBe(2);
  });
  it('provides a blank currency-neutral template with no invented stock or sample products', () => {
    expect(BASIC_PRODUCT_CSV.trim().split('\n')).toEqual(['name,price,stock,cost,sku,barcode,category']);
  });
});
