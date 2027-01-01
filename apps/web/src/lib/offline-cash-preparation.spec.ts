import { prepareOfflineCash, offlineCashStockAllowed, OFFLINE_CASH_WINDOW_MS } from './offline-cash-preparation';
import { catalogueScope, makeCatalogueSnapshot } from './offline-catalogue';
import type { PendingOrder } from './db';

describe('offline cash preparation and stock admission', () => {
  const now=1700000000000;
  const scope={shopId:'shop',userId:'owner',branchId:'branch'};
  const claims={shopId:'shop',sub:'owner',branchId:'branch',sessionId:'session',role:'admin',exp:(now+3600000)/1000};
  const catalogue=makeCatalogueSnapshot(catalogueScope(claims,'shop','owner','branch',now)!,[{_id:'p1',name:'Rice',price:100,stock:5}],now+3600000,now)!;
  const prep=()=>prepareOfflineCash(scope,catalogue,claims,now,now)!;
  const items=(quantity:number,unitPrice=100)=>[{productId:'p1',name:'Rice',quantity,unitPrice}];
  const pending=(quantity:number,shopId='shop')=>({shopId,payload:{items:items(quantity)}} as PendingOrder);
  it('limits preparation to a recently verified owner session',()=>{
    expect(prep().expiresAt).toBe(now+OFFLINE_CASH_WINDOW_MS);
    expect(prepareOfflineCash(scope,catalogue,{...claims,role:'cashier'},now,now)).toBeNull();
    expect(prepareOfflineCash(scope,catalogue,{...claims,sessionId:'other'},now,now)).toBeNull();
    expect(prepareOfflineCash(scope,catalogue,claims,now-OFFLINE_CASH_WINDOW_MS,now)).toBeNull();
    expect(prepareOfflineCash(scope,catalogue,{...claims,exp:now/1000},now,now)).toBeNull();
  });
  it('requires matching stock and unchanged unit price',()=>{
    expect(offlineCashStockAllowed(prep(),scope,items(5),[],now)).toBe(true);
    expect(offlineCashStockAllowed(prep(),scope,items(6),[],now)).toBe(false);
    expect(offlineCashStockAllowed(prep(),scope,items(1,99),[],now)).toBe(false);
    expect(offlineCashStockAllowed(prep(),scope,[...items(3),...items(3)],[],now)).toBe(false);
  });
  it('deducts unresolved same-shop sales, but not other-shop sales',()=>{
    expect(offlineCashStockAllowed(prep(),scope,items(3),[pending(2)],now)).toBe(true);
    expect(offlineCashStockAllowed(prep(),scope,items(4),[pending(2)],now)).toBe(false);
    expect(offlineCashStockAllowed(prep(),scope,items(5),[pending(5,'other')],now)).toBe(true);
  });
  it('fails closed when unresolved same-shop stock evidence is damaged',()=>{
    const missing={shopId:scope.shopId,payload:{}} as unknown as PendingOrder;
    const empty={shopId:scope.shopId,payload:{items:[]}} as unknown as PendingOrder;
    const invalid={shopId:scope.shopId,payload:{items:[{productId:'other',quantity:NaN}]}} as unknown as PendingOrder;
    expect(offlineCashStockAllowed(prep(),scope,items(1),[missing],now)).toBe(false);
    expect(offlineCashStockAllowed(prep(),scope,items(1),[empty],now)).toBe(false);
    expect(offlineCashStockAllowed(prep(),scope,items(1),[invalid],now)).toBe(false);
    expect(offlineCashStockAllowed(prep(),scope,items(1),[{...missing,shopId:'other'}],now)).toBe(true);
  });
  it('refuses invalid clocks at preparation and stock admission',()=>{
    for (const clock of [NaN,Infinity,-1,now+0.5]) {
      expect(prepareOfflineCash(scope,catalogue,claims,now,clock)).toBeNull();
      expect(offlineCashStockAllowed(prep(),scope,items(1),[],clock)).toBe(false);
    }
    expect(offlineCashStockAllowed({...prep(),expiresAt:NaN},scope,items(1),[],now)).toBe(false);
  });
  it('refuses stale or mismatched preparation',()=>{
    expect(offlineCashStockAllowed(prep(),scope,items(1),[],now+OFFLINE_CASH_WINDOW_MS)).toBe(false);
    expect(offlineCashStockAllowed(prep(),{...scope,branchId:'other'},items(1),[],now)).toBe(false);
    expect(offlineCashStockAllowed(prep(),{...scope,userId:'other'},items(1),[],now)).toBe(false);
  });
});
