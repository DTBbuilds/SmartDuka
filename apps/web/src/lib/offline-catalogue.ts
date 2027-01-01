// A local catalogue is display data, never an authorization or checkout quote.
export type CatalogueScope = { shopId: string; userId: string; branchId: string; sessionId: string };
export type CatalogueProduct = { _id: string; name: string; price: number; stock?: number; categoryId?: string; barcode?: string; sku?: string; updatedAt?: string };
export type CatalogueSnapshot = { version: 1; scope: CatalogueScope; savedAt: number; expiresAt: number; products: CatalogueProduct[] };
const MAX_AGE = 4 * 60 * 60 * 1000;
const MAX_PRODUCTS = 10000;
const text = (x: unknown, max = 256): x is string => typeof x === 'string' && x.length <= max;
const id = (x: unknown): x is string => text(x,128) && x.length > 0;
export function catalogueScope(claims: any, shopId: string, userId: string, branchId: string, now = Date.now()): CatalogueScope | null {
  if (!id(shopId) || !id(userId) || !id(claims?.sessionId) || !text(branchId,128) ||
    claims.shopId !== shopId || claims.sub !== userId || String(claims.branchId ?? '') !== branchId ||
    !['admin','cashier'].includes(claims.role) || !Number.isFinite(claims.exp) || claims.exp * 1000 <= now) return null;
  return {shopId,userId,branchId,sessionId:claims.sessionId};
}
export function catalogueKey(s: CatalogueScope) { return 'offline-catalogue-v1:' + JSON.stringify([s.shopId,s.userId,s.branchId,s.sessionId]); }
function safeProduct(p: any): CatalogueProduct | null {
  if (!p || !id(p._id) || !text(p.name,500) || !p.name || !Number.isFinite(p.price) || p.price < 0) return null;
  return { _id:p._id, name:p.name, price:p.price,
    ...(Number.isFinite(p.stock) && p.stock >= 0 ? {stock:p.stock} : {}),
    ...Object.fromEntries(['categoryId','barcode','sku','updatedAt'].filter(k => text(p[k])).map(k => [k,p[k]])) };
}
export function makeCatalogueSnapshot(scope: CatalogueScope, products: unknown[], tokenExpiry: number, now = Date.now()): CatalogueSnapshot | null {
  if (!Array.isArray(products) || products.length > MAX_PRODUCTS || !Number.isFinite(tokenExpiry) || tokenExpiry <= now) return null;
  const clean = products.map(safeProduct);
  if (clean.some(p=>!p)) return null;
  return {version:1,scope,savedAt:now,expiresAt:Math.min(tokenExpiry,now+MAX_AGE),products:clean as CatalogueProduct[]};
}
export function readCatalogueSnapshot(raw: unknown, scope: CatalogueScope, now = Date.now()): CatalogueSnapshot | null {
  try {
    if (typeof raw !== 'string') return null;
    const s = JSON.parse(raw);
    if (s?.version !== 1 || catalogueKey(s.scope) !== catalogueKey(scope) ||
      !Number.isFinite(s.savedAt) || !Number.isFinite(s.expiresAt) || s.savedAt > now ||
      s.expiresAt <= now || s.expiresAt > s.savedAt+MAX_AGE) return null;
    return makeCatalogueSnapshot(scope,s.products,s.expiresAt,s.savedAt);
  } catch { return null; }
}
export function filterCatalogue(snapshot: CatalogueSnapshot, search: string, category: string) {
  const q = search.trim().toLowerCase();
  return snapshot.products.filter(p => (category === 'all' || p.categoryId === category) &&
    (!q || [p.name,p.sku,p.barcode].some(v => v?.toLowerCase().includes(q))));
}
