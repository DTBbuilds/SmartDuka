import { catalogueScope, catalogueKey, makeCatalogueSnapshot, readCatalogueSnapshot, filterCatalogue } from './offline-catalogue';

describe('offline catalogue scope and freshness', () => {
  const now = 1700000000000;
  const claims = {shopId:'shop-a',sub:'owner-a',branchId:'branch-a',sessionId:'session-a',role:'admin',exp:(now+3600000)/1000};
  const scope = catalogueScope(claims,'shop-a','owner-a','branch-a',now)!;
  const products = [{_id:'p1',name:'Milk',price:100,stock:2,categoryId:'dairy',barcode:'123',sku:'MILK',secret:'discarded'},
    {_id:'p2',name:'Rice',price:120,stock:4,categoryId:'grain'}];
  const snapshot = () => makeCatalogueSnapshot(scope,products,now+3600000,now)!;
  it('binds catalogue to exact user, shop, branch and session', () => {
    expect(scope).toEqual({shopId:'shop-a',userId:'owner-a',branchId:'branch-a',sessionId:'session-a'});
    expect(catalogueScope(claims,'shop-b','owner-a','branch-a',now)).toBeNull();
    expect(catalogueScope(claims,'shop-a','owner-b','branch-a',now)).toBeNull();
    expect(catalogueScope(claims,'shop-a','owner-a','branch-b',now)).toBeNull();
    expect(catalogueScope({...claims,role:'super_admin'},'shop-a','owner-a','branch-a',now)).toBeNull();
    expect(catalogueScope({...claims,exp:now/1000},'shop-a','owner-a','branch-a',now)).toBeNull();
    expect(catalogueKey({...scope,sessionId:'session-b'})).not.toEqual(catalogueKey(scope));
  });
  it('omits non-catalogue data and caps freshness at session expiry', () => {
    const s = snapshot();
    expect(s.products[0]).not.toHaveProperty('secret');
    expect(s.expiresAt).toBe(now+3600000);
    expect(makeCatalogueSnapshot(scope,products,now+86400000,now)?.expiresAt).toBe(now+14400000);
  });
  it('refuses expired, malformed, future-dated or foreign snapshots', () => {
    const raw = JSON.stringify(snapshot());
    expect(readCatalogueSnapshot(raw,scope,now+1)?.products).toHaveLength(2);
    expect(readCatalogueSnapshot(raw,{...scope,sessionId:'other'},now+1)).toBeNull();
    expect(readCatalogueSnapshot(raw,{...scope,branchId:'other'},now+1)).toBeNull();
    expect(readCatalogueSnapshot(raw,scope,now+3600000)).toBeNull();
    expect(readCatalogueSnapshot(raw,scope,now-1)).toBeNull();
    expect(readCatalogueSnapshot('{',scope,now)).toBeNull();
    expect(makeCatalogueSnapshot(scope,[{_id:'p',name:'Bad',price:-1}],now+10000,now)).toBeNull();
  });
  it('supports local search by name, barcode or SKU and category', () => {
    const s = snapshot();
    expect(filterCatalogue(s,'123','all').map(p=>p._id)).toEqual(['p1']);
    expect(filterCatalogue(s,'milk','dairy').map(p=>p._id)).toEqual(['p1']);
    expect(filterCatalogue(s,'milk','grain')).toEqual([]);
  });
});
