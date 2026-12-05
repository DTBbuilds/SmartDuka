import { Types } from 'mongoose';
import { RestockReviewService } from './restock-review.service';
import { RestockReviewController } from './restock-review.controller';

const SHOP='507f1f77bcf86cd799439011',PRODUCT='507f1f77bcf86cd799439012',SUPPLIER='507f1f77bcf86cd799439013';
const product={_id:new Types.ObjectId(PRODUCT),name:'Tea',stock:2,reorderPoint:5,reorderQuantity:8,preferredSupplierId:new Types.ObjectId(SUPPLIER)};
const chain=(rows:any)=>({select:()=>({sort:()=>({limit:()=>({lean:()=>({exec:async()=>rows})})}),lean:()=>({exec:async()=>rows})})});
function boot(orders:any[]=[],active=true){
 const products={find:jest.fn((_q:any)=>chain([product]))};
 const purchases={find:jest.fn((_q:any)=>chain(orders))};
 const suppliers={find:jest.fn((_q:any)=>chain([{_id:new Types.ObjectId(SUPPLIER),name:'Supplier'}]))};
 const shops={findOne:jest.fn((_q:any)=>chain(active?{_id:new Types.ObjectId(SHOP)}:null))};
 const service=new RestockReviewService(products as any,purchases as any,suppliers as any,shops as any);
 return {products,purchases,suppliers,shops,service};
}
describe('restock review read boundary',()=>{
 it('scopes all lookups to the authenticated active shop and excludes deleted products',async()=>{
   const x=boot();
   expect(await x.service.read(SHOP)).toMatchObject({readOnly:true,pendingOrdersComplete:true,nextCursor:null,rows:[{suggestedQuantity:8}]});
   for(const model of [x.products,x.purchases,x.suppliers])expect(String(model.find.mock.calls[0][0].shopId)).toBe(SHOP);
   expect(x.products.find.mock.calls[0][0]).toMatchObject({status:'active',deletedAt:null});
   expect(x.purchases.find.mock.calls[0][0].status).toBe('pending');
   expect(x.suppliers.find.mock.calls[0][0].status).toBe('active');
 });
 it('does not recommend a quantity when pending order scan is truncated',async()=>{
   const x=boot(Array.from({length:501},(_,i)=>({purchaseNumber:'PO-'+i,items:[{productId:PRODUCT}]})));
   expect(await x.service.read(SHOP)).toMatchObject({pendingOrdersComplete:false,rows:[{suggestedQuantity:null,reasons:expect.arrayContaining(['pending_orders_unknown','existing_pending_order'])}]});
 });
 it('refuses unauthorised roles, invalid cursors and inactive shops before querying products',async()=>{
   const x=boot([],false);
   expect(()=>new RestockReviewController(x.service).read({role:'cashier',shopId:SHOP,sub:'actor'})).toThrow('Shop admin required');
   await expect(x.service.read(SHOP,'bad')).rejects.toThrow('Invalid cursor');
   await expect(x.service.read(SHOP)).rejects.toThrow('Active shop required');
   expect(x.products.find).not.toHaveBeenCalled();
 });
});
