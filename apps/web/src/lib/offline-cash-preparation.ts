import type { CashOutboxScope } from './cash-outbox';
import type { PendingOrder } from './db';
import type { CatalogueSnapshot } from './offline-catalogue';

// An in-memory, bounded preparation window for an already-open owner register.
// This is not a signed offline login grant and must never be restored from disk.
export const OFFLINE_CASH_WINDOW_MS = 15 * 60 * 1000;
export type OfflineCashPreparation = {
  scope: CashOutboxScope;
  sessionId: string;
  preparedAt: number;
  expiresAt: number;
  catalogue: CatalogueSnapshot;
};
export function prepareOfflineCash(
  scope: CashOutboxScope, catalogue: CatalogueSnapshot, claims: any,
  capabilityAt: number, now = Date.now()
): OfflineCashPreparation | null {
  if (!Number.isSafeInteger(now) || now < 0 || !claims || claims.role !== 'admin' || claims.shopId !== scope.shopId ||
      claims.sub !== scope.userId || String(claims.branchId ?? '') !== scope.branchId ||
      typeof claims.sessionId !== 'string' || !claims.sessionId ||
      claims.sessionId !== catalogue.scope.sessionId || catalogue.scope.shopId !== scope.shopId ||
      catalogue.scope.userId !== scope.userId || catalogue.scope.branchId !== scope.branchId ||
      !Number.isFinite(claims.exp) || !Number.isFinite(capabilityAt) || capabilityAt > now ||
      !Number.isFinite(catalogue.savedAt) || catalogue.savedAt > now || !Number.isFinite(catalogue.expiresAt)) return null;
  const expiresAt = Math.min(claims.exp*1000, capabilityAt+OFFLINE_CASH_WINDOW_MS,
    catalogue.savedAt+OFFLINE_CASH_WINDOW_MS, catalogue.expiresAt);
  if (expiresAt <= now) return null;
  return {scope:{...scope},sessionId:claims.sessionId,preparedAt:now,expiresAt,catalogue};
}
export function offlineCashStockAllowed(preparation: OfflineCashPreparation, scope: CashOutboxScope,
  items: PendingOrder['payload']['items'], pending: PendingOrder[], now = Date.now()): boolean {
  if (!Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(preparation.expiresAt) ||
      !Number.isSafeInteger(preparation.preparedAt) || preparation.expiresAt <= now || preparation.preparedAt > now ||
      preparation.scope.shopId !== scope.shopId || preparation.scope.userId !== scope.userId ||
      preparation.scope.branchId !== scope.branchId || !Array.isArray(items) || !items.length || items.length > 100) return false;
  const requested = new Map<string, number>();
  for (const item of items) {
    const product = preparation.catalogue.products.find(p=>p._id===item.productId);
    if (!product || !Number.isSafeInteger(item.quantity) || item.quantity <= 0 ||
        !Number.isSafeInteger(product.stock) || product.stock! < 0 ||
        item.unitPrice !== product.price) return false;
    requested.set(item.productId,(requested.get(item.productId)??0)+item.quantity);
  }
  // Count unresolved same-shop orders conservatively across users and branches.
  // Legacy or unknown scope is not evidence that stock is available.
  for (const row of pending) {
    if (row.shopId !== scope.shopId) continue;
    // A damaged same-shop record may represent reserved stock. Do not
    // silently interpret missing or malformed line items as zero demand.
    const lines = row.payload?.items;
    if (!Array.isArray(lines) || !lines.length) return false;
    for (const item of lines) {
      if (!item || typeof item.productId !== 'string' || !item.productId ||
          !Number.isSafeInteger(item.quantity) || item.quantity <= 0) return false;
      if (!requested.has(item.productId)) continue;
      requested.set(item.productId,requested.get(item.productId)!+item.quantity);
    }
  }
  return [...requested].every(([id,quantity])=>Number.isSafeInteger(quantity) &&
    quantity <= (preparation.catalogue.products.find(p=>p._id===id)?.stock??-1));
}
