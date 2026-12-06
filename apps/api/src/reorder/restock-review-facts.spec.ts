import {restockReview} from './restock-review-facts';
const id='507f1f77bcf86cd799439011',sid='507f1f77bcf86cd799439012';
const suppliers=new Map([[sid,{_id:sid,name:'Verified supplier'}]]);
const base={_id:id,name:'Tea',stock:3,reorderPoint:5,reorderQuantity:12,lowStockThreshold:10,preferredSupplierId:sid};
describe('read-only restock evidence',()=>{
  it('uses configured quantity only and includes threshold provenance',()=>{
    expect(restockReview(base,suppliers,[],true)).toMatchObject({state:'review_restock',stock:3,lowStock:true,thresholdSource:'reorderPoint',suggestedQuantity:12,reasons:[]});
  });
  it('does not confuse a low-stock alert with an ordering threshold',()=>{
    expect(restockReview({...base,stock:7},suppliers,[],true)).toMatchObject({state:'stock_above_point',lowStock:false,suggestedQuantity:null});
    expect(restockReview({...base,reorderPoint:0},suppliers,[],true)).toMatchObject({lowStock:null,suggestedQuantity:null,reasons:['reorder_disabled']});
  });
  it.each([undefined,0,-1,NaN,Infinity])('does not invent an order quantity: %s',reorderQuantity=>{
    expect(restockReview({...base,reorderQuantity},suppliers,[],true)).toMatchObject({suggestedQuantity:null,reasons:['reorder_quantity_missing']});
  });
  it('blocks uncertain supplier or pending-order evidence',()=>{
    expect(restockReview(base,new Map(),[],true).reasons).toContain('active_shop_supplier_unverified');
    expect(restockReview(base,suppliers,[],false).reasons).toContain('pending_orders_unknown');
    expect(restockReview(base,suppliers,[{productId:id,purchaseNumber:'PO-1',receiving:true,branchScoped:true}],true)).toMatchObject({suggestedQuantity:null,reasons:['existing_pending_order','receiving_in_progress','pending_branch_order_review']});
  });
  it('does not substitute global stock for branch or variant stock',()=>{
    for(const row of [{...base,branchId:sid},{...base,branchInventory:{[sid]:{stock:0}}},{...base,variants:[{stock:1}]}]){
      expect(restockReview(row,suppliers,[],true)).toMatchObject({stock:null,lowStock:null,suggestedQuantity:null});
    }
  });
  it('preserves unknown stock and excludes services',()=>{
    expect(restockReview({...base,stock:undefined},suppliers,[],true)).toMatchObject({stock:null,suggestedQuantity:null});
    expect(restockReview({...base,isService:true},suppliers,[],true)).toMatchObject({state:'not_stock',lowStock:null,suggestedQuantity:null});
  });
});
