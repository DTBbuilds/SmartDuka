import { OwnerActionsService } from './owner-actions.service';
import { OwnerActionsController } from '../owner-actions.controller';
const SHOP='507f1f77bcf86cd799439011', BRANCH='507f1f77bcf86cd799439012';
const exec=(v:any)=>({exec:async()=>v});
function boot(){
 const shops={findOne:jest.fn(()=>({select:()=>({lean:()=>exec({status:'active',country:'KE'})})}))};
 const orders={countDocuments:jest.fn(()=>exec(2))};
 const products={countDocuments:jest.fn(()=>exec(3))};
 const reconciliations={countDocuments:jest.fn(()=>exec(0))};
 const branches={exists:jest.fn(()=>exec({_id:BRANCH}))};
 const service=new OwnerActionsService(shops as any,orders as any,products as any,reconciliations as any,branches as any);
 return {service,orders,products,reconciliations,branches};
}
describe('owner action signals',()=>{
 it('scopes all counts to the shop and only order counts to the selected branch',async()=>{
   const x=boot(); const r=await x.service.read(SHOP,BRANCH);
   expect(r).toMatchObject({branchId:BRANCH,pendingOrders:2,earlierPendingOrders:2,refundReviewOrders:2,sharedLowStock:3,pendingVariances:0,reconciliationsToday:0});
   for(const [q] of x.orders.countDocuments.mock.calls as unknown as [any][]) {expect(String(q.shopId)).toBe(SHOP);expect(String(q.branchId)).toBe(BRANCH);}
   for(const [q] of [...x.products.countDocuments.mock.calls,...x.reconciliations.countDocuments.mock.calls] as unknown as [any][]) {expect(String(q.shopId)).toBe(SHOP);expect(q.branchId===undefined||q.branchId===null).toBe(true);}
 });
 it('denies unavailable branches before reading counts',async()=>{
   const x=boot();x.branches.exists.mockReturnValueOnce(exec(null));
   await expect(x.service.read(SHOP,BRANCH)).rejects.toThrow('Branch unavailable');
   expect(x.orders.countDocuments).not.toHaveBeenCalled();
 });
 it('preserves independent unknown signals',async()=>{
   const x=boot();x.products.countDocuments.mockImplementationOnce(()=>({exec:async()=>{throw new Error('offline')}}));
   const r=await x.service.read(SHOP);
   expect(r.sharedLowStock).toBeNull();expect(r.pendingOrders).toBe(2);expect(r.pendingVariances).toBe(0);
 });
 it('requires an owner role',async()=>{
   const x=boot();await expect(new OwnerActionsController(x.service).read({role:'cashier',shopId:SHOP})).rejects.toThrow('Shop admin required');
   expect(x.orders.countDocuments).not.toHaveBeenCalled();
 });
});
