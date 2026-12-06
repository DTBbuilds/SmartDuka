import { stocktakeScopeAllowed,validateStocktakeIntent } from './stocktake-facts';
const v={requestId:'12345678-1234-1234-1234-123456789012',systemQuantity:10,observedUpdatedAt:'2026-12-05T00:00:00.000Z'};
describe('stocktake validation',()=>{
 it('rejects invalid counts, request and timestamp',()=>{for(const x of [-1,1.5,NaN,Infinity])expect(()=>validateStocktakeIntent(x,v)).toThrow();expect(()=>validateStocktakeIntent(1,{...v,requestId:'x'})).toThrow();expect(()=>validateStocktakeIntent(1,{...v,observedUpdatedAt:'bad'})).toThrow();});
 it('permits only shared whole-piece stock with no pending mutation receipts',()=>{const p={stock:10,unitOfMeasure:'piece',updatedAt:new Date(v.observedUpdatedAt)};expect(stocktakeScopeAllowed(p)).toBe(true);for(const x of [{...p,stock:undefined},{...p,unitOfMeasure:'kg'},{...p,stockMutations:[{}]},{...p,variants:[{}]}])expect(stocktakeScopeAllowed(x)).toBe(false);});
});
