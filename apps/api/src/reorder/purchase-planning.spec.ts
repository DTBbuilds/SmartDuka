import { purchaseScenario } from './purchase-planning-facts';
import { PurchasePlanningService } from './purchase-planning.service';
import { ReorderController } from './reorder.controller';
import { demandEvidence } from './demand-evidence-facts';
const id='507f1f77bcf86cd799439011',shop='507f1f77bcf86cd799439012';
const m={id,name:'Test',unit:'piece',observedUnits:300,averageDaily:10,stock:20,daysOfStock:2,saleDays:10,leadTimeDays:3,flags:[] as string[]};
const r={id,name:'Test',unit:'piece',stock:20,point:10,threshold:5,configuredQuantity:50,leadTimeDays:3,supplierName:'Supplier',pendingCount:0,flags:[] as string[]};
describe('purchase planning scenario',()=>{
 it('uses observed units, lead time and chosen coverage without subtracting incoming estimates',()=>expect(purchaseScenario(m,r,7,true)).toMatchObject({leadDemand:30,target:100,quantity:80,configuredQuantity:50,flags:[]}));
 it('supports different coverage targets and never orders negative quantities',()=>{expect(purchaseScenario(m,r,0,true).quantity).toBe(10);expect(purchaseScenario(m,r,14,true).quantity).toBe(150);expect(purchaseScenario({...m,stock:200},{...r,stock:200},7,true).quantity).toBe(0);});
 it('withholds pending or receiving purchases, unknown suppliers and incomplete reads',()=>{for(const row of [{...r,pendingCount:1},{...r,pendingCount:null},{...r,supplierName:null},{...r,flags:['receiving_in_progress']}])expect(purchaseScenario(m,row,7,true).quantity).toBeNull();expect(purchaseScenario(m,r,7,false).quantity).toBeNull();});
 it('withholds changed snapshots, mismatched units, fractional quantities and sparse records',()=>{expect(purchaseScenario(m,{...r,stock:21},7,true).quantity).toBeNull();expect(purchaseScenario({...m,unit:'kg'},{...r,unit:'kg'},7,true).quantity).toBeNull();expect(purchaseScenario({...m,observedUnits:300.5},r,7,true).quantity).toBeNull();expect(purchaseScenario({...m,saleDays:2},r,7,true).quantity).toBeNull();});
 it('withholds mixed units from observed sales evidence',()=>{
  const p={_id:id,name:'Test',unitOfMeasure:'piece',stock:10,createdAt:new Date('2026-10-01')};
  const start=new Date('2026-11-01'),end=new Date('2026-12-01');
  const o={createdAt:start,paymentStatus:'paid',items:[{productId:id,quantity:2,unitOfMeasure:'kg'}]};
  expect(demandEvidence([p],[o],{start,end,timezone:'UTC',days:30},false,false).rows[0].observedUnits).toBeNull();
 });
 it('joins internal unsliced evidence and validates cover choice',async()=>{
  const demand={read:jest.fn().mockResolvedValue({complete:true,catalogLimited:false,rows:[m],from:'2026-11-01',through:'2026-11-30'})};
  const restock={read:jest.fn().mockResolvedValue({catalogLimited:false,pendingAvailable:true,rows:[r]})};
  const service=new PurchasePlanningService(demand as any,restock as any);
  await expect(service.read(shop,'99')).rejects.toThrow('Coverage target');
  expect((await service.read(shop,'14')).rows[0].quantity).toBe(150);
  expect(demand.read).toHaveBeenCalledWith(shop,true);expect(restock.read).toHaveBeenCalledWith(shop,true);
 });
 it('requires owner role',()=>{const planning={read:jest.fn()};const c=new ReorderController({} as any,{} as any,{} as any,planning as any);expect(()=>c.plan({role:'cashier',shopId:shop})).toThrow('Shop admin required');expect(planning.read).not.toHaveBeenCalled();});
});
