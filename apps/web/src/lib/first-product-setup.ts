// SD-ACTIVATION-001: preserve authoritative product fields; omit empty optional
// identifiers instead of weakening the server's strict validation.
export const FIRST_PRODUCT_PATH = '/admin/products?setup=first-product';
export function isFirstProductSetup(search: string): boolean {
  return new URLSearchParams(search).get('setup') === 'first-product';
}

export function normalizeQuickAddProduct<T extends Record<string, unknown>>(product: T): T {
  const normalized: Record<string, unknown> = { ...product };
  if (typeof normalized.name === 'string') normalized.name = normalized.name.trim();
  for (const key of ['categoryId', 'sku', 'barcode', 'image']) {
    if (typeof normalized[key] === 'string') {
      const value = (normalized[key] as string).trim();
      if (value === '') delete normalized[key];
      else normalized[key] = value;
    }
  }
  return normalized as T;
}

// Never claim a branch is stocked from a shop-level product creation response.
export function firstProductNextAction(
  stock: unknown, shopStatus: string | undefined, branchSelected: boolean, branchRequired: boolean,
): 'open-pos' | 'review-stock' | 'review-access' {
  if (shopStatus !== 'active') return 'review-access';
  if (branchSelected || branchRequired || typeof stock !== 'number' || !Number.isFinite(stock) || stock <= 0) return 'review-stock';
  return 'open-pos';
}

// Map known validation messages to useful, bounded user-facing text without
// exposing raw database errors, stack traces or arbitrary response content.
export function productCreationError(status: number, body: unknown): string {
  const payload = body && typeof body === 'object' ? body as {message?: unknown} : {};
  const messages = Array.isArray(payload.message) ? payload.message : [payload.message];
  const text = messages.filter((m): m is string => typeof m === 'string').join(' ').toLowerCase();
  if (status === 401 || status === 403) return 'Your session or shop access does not permit adding products. Check your access and sign in again if needed.';
  if (status === 409 || /duplicate|already exists/.test(text)) return 'A product with these details already exists. Check its name, SKU or barcode.';
  if (status === 400 || status === 422) {
    if (/category/.test(text)) return 'Check the category or leave it unselected.';
    if (/price/.test(text)) return 'Enter a valid selling price and cost.';
    if (/stock/.test(text)) return 'Enter a valid non-negative stock quantity.';
    if (/name/.test(text)) return 'Enter a valid product name.';
    return 'Check the product details and try again.';
  }
  return 'The product could not be confirmed. Check the product list before retrying.';
}
