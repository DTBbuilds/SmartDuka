import { cashbookEntry,inRange,sourceTotals } from './cashbook-facts';
import { CashbookController } from './cashbook.controller';
const day=new Date('2026-12-05T00:00:00Z'),end=new Date('2026-12-06T00:00:00Z');
const entry=(x:any={})=>cashbookEntry({id:'1',source:'pos',date:day,description:'Test',method:'cash',currency:'AUD',amount:10.25,...x});
describe('recorded cashbook facts',()=>{
 it('uses half-open event dates',()=>{expect(inRange(day,day,end)).toBe(true);expect(inRange(end,day,end)).toBe(false);expect(inRange(undefined,day,end)).toBe(false);});
 it('does not invent currency or round invalid payment precision',()=>{expect(entry({currency:undefined})).toMatchObject({status:'review',minorAmount:null,currency:null});expect(entry({amount:1.234}).minorAmount).toBeNull();});
 it('keeps currency subtotals separate and excludes corrected expense entries',()=>{
  expect(sourceTotals([entry(),entry({currency:'KES',amount:50}),entry({source:'expense',corrected:true,amount:100})],false)).toEqual({AUD:1025,KES:5000});
 });
 it('withholds incomplete or questionable totals',()=>{expect(sourceTotals([entry()],true)).toBeNull();expect(sourceTotals([entry({review:true})],false)).toBeNull();expect(sourceTotals([],false)).toEqual({});});
 it('rejects non-owner access',()=>{const service={read:jest.fn()};expect(()=>new CashbookController(service as any).read({role:'cashier',shopId:'shop'})).toThrow('Shop admin required');expect(service.read).not.toHaveBeenCalled();});
});
