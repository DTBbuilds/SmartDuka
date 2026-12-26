import { dashboardStock, STOCK_PREVIEW_LIMIT } from './dashboard-stock';

const product = { _id: '1', name: 'Tea', status: 'active', stock: 3, lowStockThreshold: 3 };

describe('dashboard stock alerts', () => {
  it('separates zero counts from low stock and honours per-product thresholds', () => {
    const result = dashboardStock([
      product,
      { ...product, _id: '2', stock: 0, lowStockThreshold: 0 },
      { ...product, _id: '3', stock: 4 },
      { ...product, _id: '4', stock: 5, lowStockThreshold: null },
      { ...product, _id: '5', stock: 0, isService: true },
      { ...product, _id: '6', stock: 0, status: 'inactive' },
    ], false);
    expect(result.out.map(row => row.id)).toEqual(['2']);
    expect(result.low.map(row => row.id)).toEqual(['1', '4']);
  });

  it('does not substitute shared quantities for a branch or variant product', () => {
    const branch = { ...product, stock: 12, checkoutStock: 0, branchInventory: { store: { stock: 12 } } };
    const variant = { ...product, _id: '2', variants: [{ name: 'Large' }] };
    expect(dashboardStock([branch, variant], false)).toMatchObject({ out: [], low: [], excluded: 2 });
    expect(dashboardStock([branch, product], true)).toMatchObject({ out: [{ id: '1', stock: 0 }], low: [], excluded: 1 });
  });
  it('flags capped and damaged data rather than treating it as a complete report', () => {
    expect(dashboardStock(Array.from({ length: STOCK_PREVIEW_LIMIT }, () => ({ ...product, stock: undefined })), false)).toMatchObject({
      limited: true, checked: 0, excluded: STOCK_PREVIEW_LIMIT,
    });
    expect(() => dashboardStock({ items: [] }, false)).toThrow();
  });
});
