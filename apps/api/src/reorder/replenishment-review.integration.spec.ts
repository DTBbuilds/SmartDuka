import { createConnection, Connection, Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { ProductSchema } from '../inventory/schemas/product.schema';
import { PurchaseSchema } from '../purchases/purchase.schema';
import { SupplierSchema } from '../suppliers/supplier.schema';
import { ShopSchema } from '../shops/schemas/shop.schema';
import { BranchSchema } from '../branches/branch.schema';
import { ReplenishmentReviewService } from './replenishment-review.service';

describe('canonical replenishment review on disposable MongoDB',()=>{
 jest.setTimeout(300000);
 let mongo:MongoMemoryServer, db:Connection, products:any, purchases:any, suppliers:any, shops:any, branches:any, service:ReplenishmentReviewService;
 const shop=new Types.ObjectId(),other=new Types.ObjectId(),supplier=new Types.ObjectId(),foreign=new Types.ObjectId();
 beforeAll(async()=>{
  mongo=await MongoMemoryServer.create();
  db=await createConnection(mongo.getUri('replenishment-acceptance')).asPromise();
  products=db.model('Product',ProductSchema);purchases=db.model('Purchase',PurchaseSchema);
  suppliers=db.model('Supplier',SupplierSchema);shops=db.model('Shop',ShopSchema);branches=db.model('Branch',BranchSchema);
  await Promise.all([products.init(),purchases.init(),suppliers.init(),shops.init(),branches.init()]);
  service=new ReplenishmentReviewService(shops,products,purchases,suppliers,branches);
 });
 afterAll(async()=>{await db?.close();await mongo?.stop();});
 beforeEach(async()=>{
  await Promise.all([products.deleteMany({}),purchases.deleteMany({}),suppliers.deleteMany({}),shops.deleteMany({}),branches.deleteMany({})]);
  await shops.collection.insertMany([
   {_id:shop,name:'Fixture',email:'one@example.test',phone:'+61400000001',shopId:'RESTOCK-ONE',status:'active',currency:'AUD'},
   {_id:other,name:'Other',email:'two@example.test',phone:'+61400000002',shopId:'RESTOCK-TWO',status:'active',currency:'AUD'}
  ]);
  await suppliers.collection.insertMany([{_id:supplier,shopId:shop,name:'Active',status:'active'},{_id:foreign,shopId:other,name:'Foreign',status:'active'}]);
 });
 async function product(overrides:Record<string,unknown>={}){
  const _id=new Types.ObjectId();
  await products.collection.insertOne({_id,shopId:shop,name:'Fixture',status:'active',stock:2,reorderPoint:5,reorderQuantity:8,preferredSupplierId:supplier,...overrides});
  return _id;
 }
 async function order(productId:Types.ObjectId|string,overrides:Record<string,unknown>={}){
  await purchases.collection.insertOne({shopId:shop,purchaseNumber:'PO-'+new Types.ObjectId().toHexString(),supplierId:supplier,status:'pending',items:[{productId,quantity:8}],...overrides});
 }
 const read=()=>service.read(String(shop));
 it('recognises pending ObjectId and historical string lines but not completed or foreign orders',async()=>{
  const a=await product(),b=await product(),c=await product(),d=await product();
  await order(a);await order(String(b),{receivingClaimId:'receive'});
  await order(c,{status:'received'});await order(c,{shopId:other});
  await order(d,{status:'cancelled'});
  const rows=(await read()).rows;
  const by=(id:Types.ObjectId)=>rows.find(r=>r.id===String(id));
  expect(by(a)).toMatchObject({canReviewOrder:false,pendingCount:1,flags:['pending_purchase']});
  expect(by(b)).toMatchObject({canReviewOrder:false,pendingCount:1,flags:['receiving_in_progress']});
  expect(by(c)).toMatchObject({canReviewOrder:true,pendingCount:0,configuredQuantity:8});
  expect(by(d)).toMatchObject({canReviewOrder:true,pendingCount:0});
  expect(await purchases.countDocuments()).toBe(5);
 });
 it('isolates supplier and product ownership, excludes deleted, inactive and service products',async()=>{
  const a=await product({preferredSupplierId:foreign});
  await product({shopId:other});await product({deletedAt:new Date()});await product({status:'inactive'});await product({isService:true});
  expect((await read()).rows).toEqual([expect.objectContaining({id:String(a),supplierName:null,canReviewOrder:false,flags:['supplier_review']})]);
  expect(await products.countDocuments()).toBe(5);
 });
 it('does not use global stock when a separate active branch exists and refuses inactive shops',async()=>{
  const id=await product();
  await branches.collection.insertOne({shopId:shop,name:'Branch',code:'B-1',status:'active',inventoryType:'separate'});
  const result=await read();
  expect(result.hasSeparateBranches).toBe(true);
  expect(result.rows).toEqual([expect.objectContaining({id:String(id),stock:null,canReviewOrder:false,state:'review'})]);
  await shops.updateOne({_id:shop},{$set:{status:'suspended'}});
  await expect(read()).rejects.toThrow('Active shop required');
 });
 it('discloses bounded results rather than presenting them as a complete catalog',async()=>{
  const rows=Array.from({length:201},(_,i)=>({shopId:shop,name:'Fixture '+i,status:'active',stock:2,reorderPoint:5,reorderQuantity:8,preferredSupplierId:supplier}));
  await products.collection.insertMany(rows);
  const result=await read();
  expect(result).toMatchObject({catalogScanned:201,catalogLimited:false,resultsLimited:true,pendingAvailable:true});
  expect(result.rows).toHaveLength(200);
 });
});
