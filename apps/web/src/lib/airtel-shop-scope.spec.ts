import { airtelShopScope } from './airtel-shop-scope';

describe('Airtel shop identity', () => {
  it('supports missing or matching shop metadata', () => {
    expect(airtelShopScope('a', null)).toBe('a');
    expect(airtelShopScope('a', { _id: 'a' })).toBe('a');
    expect(airtelShopScope('a', { id: 'a' })).toBe('a');
  });

  it('rejects missing account identity and conflicting profiles', () => {
    expect(airtelShopScope(undefined, { id: 'a' })).toBeNull();
    expect(airtelShopScope('a', { id: 'b' })).toBeNull();
    expect(airtelShopScope('a', { id: 'a', _id: 'b' })).toBeNull();
  });
});
