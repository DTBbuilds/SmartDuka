export type StockEvidence = {
  _id: unknown; name?: string; sku?: string; stock?: unknown;
  reorderPoint?: unknown; reorderQuantity?: unknown; lowStockThreshold?: unknown;
  preferredSupplierId?: unknown; branchId?: unknown; branchInventory?: unknown;
  isService?: boolean; variants?: unknown; cost?: unknown;
};
export type SupplierEvidence = { _id: unknown; name: string };
export type PendingEvidence = { productId: string; purchaseNumber: string; receiving: boolean; branchScoped: boolean };
export function stockId(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v);
  return /^[a-f0-9]{24}$/i.test(s) ? s.toLowerCase() : null;
}
const quantity = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER;
const positive = (v: unknown): v is number => quantity(v) && v > 0;
export function restockReview(
  product: StockEvidence,
  suppliers: Map<string, SupplierEvidence>,
  pending: PendingEvidence[],
  pendingComplete: boolean,
) {
  const id = stockId(product._id);
  const reasons: string[] = [];
  const scoped = product.branchId != null || (product.branchInventory != null &&
    (typeof product.branchInventory !== 'object' || Object.keys(product.branchInventory).length > 0));
  const variantScoped = product.variants != null && (!Array.isArray(product.variants) || product.variants.length > 0);
  const stock = !scoped && !variantScoped && quantity(product.stock) ? product.stock : null;
  const point = quantity(product.reorderPoint) ? product.reorderPoint : null;
  const alert = quantity(product.lowStockThreshold) ? product.lowStockThreshold : null;
  const configuredQuantity = positive(product.reorderQuantity) ? product.reorderQuantity : null;
  const supplierId = stockId(product.preferredSupplierId);
  const supplier = supplierId ? suppliers.get(supplierId) : undefined;
  const orders = pending.filter(p => p.productId === id);
  if (!id) reasons.push('invalid_product_identity');
  if (product.isService) reasons.push('service_not_stock');
  if (scoped) reasons.push('branch_scope_review');
  if (variantScoped) reasons.push('variant_scope_review');
  if (stock === null && !scoped && !variantScoped) reasons.push('stock_unknown');
  if (point === null) reasons.push('reorder_point_unknown');
  if (point === 0) reasons.push('reorder_disabled');
  const low = stock !== null && point !== null && point > 0 ? stock <= point : null;
  if (low === true) {
    if (!configuredQuantity) reasons.push('reorder_quantity_missing');
    if (!supplier) reasons.push('active_shop_supplier_unverified');
    if (!pendingComplete) reasons.push('pending_orders_unknown');
    if (orders.length) reasons.push('existing_pending_order');
    if (orders.some(p => p.receiving)) reasons.push('receiving_in_progress');
    if (orders.some(p => p.branchScoped)) reasons.push('pending_branch_order_review');
  }
  const ready = low === true && reasons.length === 0;
  return {
    id, name: product.name ?? 'Unnamed product', sku: product.sku ?? null,
    stock, reorderPoint: point, lowStockThreshold: alert,
    thresholdSource: 'reorderPoint' as const, configuredQuantity,
    supplier: supplier ? {id: supplierId, name: supplier.name} : null,
    pendingOrders: orders.map(p => ({number:p.purchaseNumber, receiving:p.receiving, branchScoped:p.branchScoped})),
    state: product.isService ? 'not_stock' : ready ? 'review_restock' : low === false && !reasons.length ? 'stock_above_point' : 'review_required',
    lowStock: product.isService ? null : low, reasons,
    suggestedQuantity: ready ? configuredQuantity : null,
  };
}
