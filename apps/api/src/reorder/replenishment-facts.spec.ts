import { sharedStockReview } from './replenishment-facts';
import { ReplenishmentReviewService } from './replenishment-review.service';
import { ReorderService } from './reorder.service';
const p={_id:'x',name:'Example',stock:2,reorderPoint:5,lowStockThreshold:3,reorderQuantity:12,leadTimeDays:3};
const none={count:0,receiving:false,otherScope:false};
describe('replenishment evidence',()=>{
 it('uses configured quantities and thresholds without inventing orders',()=>expect(sharedStockReview(p,false,none,'Supplier')).toMatchObject({state:'reorder_point',stock:2,configuredQuantity:12,canReviewOrder:true}));
 it('distinguishes no stock from missing stock and excludes services',()=>{
  expect(sharedStockReview({...p,stock:0},false,none,'Supplier')?.state).toBe('out_of_stock');
  expect(sharedStockReview({...p,stock:undefined},false,none,'Supplier')).toMatchObject({state:'review',stock:null,canReviewOrder:false});
  expect(sharedStockReview({...p,isService:true},false,none,'Supplier')).toBeNull();
 });
 it('never infers branch stock from global stock',()=>{for(const product of [{...p,branchId:'b'},{...p,branchInventory:{b:{stock:2}}},{...p,variants:[{}]}])expect(sharedStockReview(product,false,none,'Supplier')).toMatchObject({stock:null,state:'review',canReviewOrder:false});expect(sharedStockReview(p,true,none,'Supplier')?.stock).toBeNull();});
 it('blocks recommendations for pending and unknown purchase evidence',()=>{
  expect(sharedStockReview(p,false,{count:1,receiving:true,otherScope:false},'Supplier')).toMatchObject({canReviewOrder:false,flags:['receiving_in_progress']});
  expect(sharedStockReview(p,false,null,'Supplier')?.flags).toContain('purchase_unknown');
 });
 it('requires supplier and configured order quantity, not guessed defaults',()=>expect(sharedStockReview({...p,reorderQuantity:0},false,none,null)).toMatchObject({configuredQuantity:null,canReviewOrder:false,flags:['supplier_review','quantity_review']}));
 it('blocks unsafe automatic order creation without touching models',async()=>{
  const model={find:jest.fn()};await expect(new ReorderService(model as any,model as any).checkAndCreatePOs('shop','actor')).rejects.toThrow('disabled');expect(model.find).not.toHaveBeenCalled();
 });
 it('scopes supplier and pending purchase reads and excludes historical received POs',async()=>{
  const shop='507f1f77bcf86cd799439011',id='507f1f77bcf86cd799439012';
  const query=(rows:any[])=>({select:()=>({sort:()=>({limit:()=>({lean:()=>({exec:async()=>rows})})}),limit:()=>({lean:()=>({exec:async()=>rows})}),lean:()=>({exec:async()=>rows})})});
  const shops={findOne:jest.fn(()=>query([{status:'active'}]).select().lean())};
  const products={find:jest.fn((_q:any)=>query([{...p,_id:id,preferredSupplierId:id}]))};
  const purchases={find:jest.fn((_q:any)=>query([]))};
  const suppliers={find:jest.fn((_q:any)=>query([{_id:id,name:'Supplier'}]))};
  const branches={exists:jest.fn((_q:any)=>({exec:async()=>null}))};
  const service=new ReplenishmentReviewService({findOne:()=>({select:()=>({lean:()=>({exec:async()=>({status:'active'})})})})} as any,products as any,purchases as any,suppliers as any,branches as any);
  const r=await service.read(shop);
  expect(r.rows[0]).toMatchObject({supplierName:'Supplier',pendingCount:0,canReviewOrder:true});
  for(const model of [products,purchases,suppliers])expect(String(model.find.mock.calls[0][0].shopId)).toBe(shop);
  expect(purchases.find.mock.calls[0][0].status).toBe('pending');
 });
});
