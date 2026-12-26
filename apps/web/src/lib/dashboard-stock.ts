export const STOCK_PREVIEW_LIMIT = 200;
type StockItem = { id: string; name: string; stock: number; threshold: number | null };
const quantity = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;

export function dashboardStock(value: unknown, branchSelected: boolean) {
  if (!Array.isArray(value) || value.length > STOCK_PREVIEW_LIMIT) throw new Error('Invalid stock preview');
  const out: StockItem[] = [];
  const low: StockItem[] = [];
  let excluded = 0;
  let checked = 0;
  for (const p of value) {
    if (!p || typeof p !== 'object' || p.status !== 'active') { excluded++; continue; }
    if (p.isService === true || p.deletedAt != null) continue;
    const stock = branchSelected ? p.checkoutStock : p.stock;
    const hasBranchStock = p.branchInventory != null &&
      (typeof p.branchInventory !== 'object' || Object.keys(p.branchInventory).length > 0);
    // Separate stock is not inferred from global quantities, and variant balances
    // cannot be inferred from product totals. The branch endpoint has its own cap.
    if (typeof p._id !== 'string' || typeof p.name !== 'string' || !p.name.trim() ||
      !quantity(stock) || (!branchSelected && (p.branchId != null || hasBranchStock)) ||
      (Array.isArray(p.variants) && p.variants.length > 0)) { excluded++; continue; }
    const threshold = p.lowStockThreshold == null ? 10 : quantity(p.lowStockThreshold) ? p.lowStockThreshold : null;
    const item = { id: p._id, name: p.name, stock, threshold };
    if (stock === 0) out.push(item);
    else if (threshold === null) { excluded++; continue; }
    else if (stock <= threshold) low.push(item);
    checked++;
  }
  low.sort((a, b) => a.stock - b.stock);
  return { out, low, checked, excluded, limited: value.length === STOCK_PREVIEW_LIMIT };
}
export type DashboardStock = ReturnType<typeof dashboardStock>;
