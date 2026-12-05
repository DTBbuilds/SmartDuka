import { FIRST_PRODUCT_PATH, isFirstProductSetup, normalizeQuickAddProduct, firstProductNextAction, productCreationError } from './first-product-setup';
describe('SD-ACTIVATION-001 first-product setup', () => {
  it('opens the existing product entry route', () => {
    expect(FIRST_PRODUCT_PATH).toBe('/admin/products?setup=first-product');
    expect(isFirstProductSetup('?setup=first-product')).toBe(true);
    expect(isFirstProductSetup('?setup=other')).toBe(false);
  });
  it('omits empty optional identifiers without changing numeric values', () => {
    const raw = { name: ' Milk ', categoryId: '', sku: ' ', barcode: '', image: '', price: 65, cost: 0, stock: 0 };
    expect(normalizeQuickAddProduct(raw)).toEqual({ name: 'Milk', price: 65, cost: 0, stock: 0 });
    expect(raw.categoryId).toBe('');
  });
  it('preserves supplied category and product fields for server validation', () => {
    expect(normalizeQuickAddProduct({name:'Milk', categoryId:'invalid', barcode:' 123 ', stock:2, custom:'x'})).toEqual({name:'Milk', categoryId:'invalid', barcode:'123', stock:2, custom:'x'});
  });
  it('does not infer sellable branch stock or bypass shop approval', () => {
    expect(firstProductNextAction(2, 'active', false, false)).toBe('open-pos');
    expect(firstProductNextAction(0, 'active', false, false)).toBe('review-stock');
    expect(firstProductNextAction(undefined, 'active', false, false)).toBe('review-stock');
    expect(firstProductNextAction(2, 'active', true, false)).toBe('review-stock');
    expect(firstProductNextAction(2, 'active', false, true)).toBe('review-stock');
    expect(firstProductNextAction(2, 'pending', false, false)).toBe('review-access');
  });
  it('maps validation errors without exposing internal messages', () => {
    expect(productCreationError(400,{message:['categoryId must be a mongodb id']})).toContain('category');
    expect(productCreationError(400,{message:['price must be a number']})).toContain('price');
    expect(productCreationError(409,{})).toContain('already exists');
    expect(productCreationError(500,{message:'secret internal stack'})).not.toContain('secret');
  });
});
