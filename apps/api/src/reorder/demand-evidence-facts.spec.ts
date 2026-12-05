import { demandEvidence } from './demand-evidence-facts';
import { DemandEvidenceService } from './demand-evidence.service';
const ID='507f1f77bcf86cd799439011',SHOP='507f1f77bcf86cd799439012';
const start=new Date('2026-11-01T00:00:00Z'),end=new Date('2026-12-01T00:00:00Z');
const period={start,end,timezone:'UTC',days:30};
const p={_id:ID,name:'Example',stock:10,createdAt:new Date('2026-10-01'),leadTimeDays:6};
const orders=Array.from({length:5},(_,i)=>({createdAt:new Date(Date.UTC(2026,10,i+1)),paymentStatus:'paid',items:[{productId:ID,quantity:12}]}));
describe('observed demand evidence',()=>{
 it('uses complete calendar days and observed quantities',()=>expect(demandEvidence([p],orders,period,false,false).rows[0]).toMatchObject({observedUnits:60,saleDays:5,averageDaily:2,daysOfStock:5,leadTimeRisk:true}));
 it('does not turn zero sales into infinite stock coverage',()=>expect(demandEvidence([p],[],period,false,false).rows[0]).toMatchObject({observedUnits:0,averageDaily:0,daysOfStock:null}));
 it('withholds rates for new products and coverage for sparse histories',()=>{
  expect(demandEvidence([{...p,createdAt:new Date('2026-11-15')}],orders,period,false,false).rows[0].averageDaily).toBeNull();
  expect(demandEvidence([p],orders.slice(0,2),period,false,false).rows[0].daysOfStock).toBeNull();
 });
 it('withholds stock coverage for separate branches and variants',()=>{for(const [product,separate] of [[p,true],[{...p,variants:[{}]},false]] as const)expect(demandEvidence([product as any],orders,period,false,separate).rows[0]).toMatchObject({stock:null,daysOfStock:null});});
 it('withholds adjusted, malformed and truncated sales evidence',()=>{
  expect(demandEvidence([p],[...orders,{...orders[0],refunds:[{}]}],period,false,false).rows[0].observedUnits).toBeNull();
  expect(demandEvidence([p],[...orders,{...orders[0],items:[{productId:'invalid',quantity:1}]}],period,false,false).complete).toBe(false);
  expect(demandEvidence([p],orders,period,true,false).rows[0].observedUnits).toBeNull();
 });
 it('aggregates repeated product lines without double-counting sale orders',()=>expect(demandEvidence([p],[{...orders[0],items:[{productId:ID,quantity:2},{productId:ID,quantity:3}]}],period,false,false).rows[0]).toMatchObject({observedUnits:5,saleOrders:1}));
 it('uses tenant-scoped queries and excludes current partial business day',async()=>{
  const query=(rows:any[])=>({select:()=>({sort:()=>({limit:()=>({lean:()=>({exec:async()=>rows})})})})});
  const products={find:jest.fn((_q:any)=>query([p]))},sales={find:jest.fn((_q:any)=>query([]))},branches={exists:jest.fn((_q:any)=>({exec:async()=>null}))};
  const shops={findOne:()=>({select:()=>({lean:()=>({exec:async()=>({status:'active',country:'AU'})})})})};
  const r=await new DemandEvidenceService(shops as any,products as any,sales as any,branches as any).read(SHOP);
  for(const q of [products.find.mock.calls[0][0],sales.find.mock.calls[0][0],branches.exists.mock.calls[0][0]])expect(String(q.shopId)).toBe(SHOP);
  expect(sales.find.mock.calls[0][0]).toMatchObject({status:'completed',transactionType:'sale',deletedAt:null,createdAt:{$gte:expect.any(Date),$lt:expect.any(Date)}});
  expect(r.days).toBe(30);expect(r.timezone).toBe('Australia/Sydney');
 });
});
