import { createConnection, Connection, Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { ProductSchema } from '../inventory/schemas/product.schema';
import { PurchaseSchema } from '../purchases/purchase.schema';
import { SupplierSchema } from '../suppliers/supplier.schema';
import { ShopSchema } from '../shops/schemas/shop.schema';
import { RestockReviewService } from './restock-review.service';

describe('restock review real MongoDB acceptance',()=>{
 jest.setTimeout(300_000);
 let mongo:MongoMemoryServer, db:Connection, products:any, purchases:any, suppliers:any, shops:any, service:RestockReviewService;
 const shop=new Types.ObjectId(),other=new Types.ObjectId(),supplier=new Types.ObjectId(),foreign=new Types.ObjectId();
 beforeAll(async()=>{
  mongo=await MongoMemoryServer.create();
  db=await createConnection(mongo.getUri('restock-acceptance')).asPromise();
  products=db.model('Product',ProductSchema);purchases=db.model('Purchase',PurchaseSchema);
  suppliers=db.model('Supplier',SupplierSchema);shops=db.model('Shop',ShopSchema);
  await Promise.all([products.init(),purchases.init(),suppliers.init(),shops.init()]);
  service=new RestockReviewService(products,purchases,suppliers,shops);
 });
 afterAll(async()=>{await db?.close();await mongo?.stop();});
 beforeEach(async()=>{
  await Promise.all([products.deleteMany({}),purchases.deleteMany({}),suppliers.deleteMany({}),shops.deleteMany({})]);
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
  await purchases.collection.insertOne({shopId:shop,purchaseNumber:'PO-'+new Types.ObjectId(),supplierId:supplier,status:'pending',items:[{productId,quantity:8}],...overrides});
 }
 const read=()=>service.read(String(shop));
 it('recognises ObjectId and legacy string pending lines, excludes completed and foreign orders',async()=>{
  const a=await product(),b=await product(),c=await product(),d=await product();
  await order(a);await order(String(b),{receivingClaimId:'receive'});
  await order(c,{status:'received'});await order(c,{shopId:other});
  await order(d,{status:'cancelled'});
  const rows=(await read()).rows;
  const by=(id:Types.ObjectId)=>rows.find(r=>r.id===String(id));
  expect(by(a)).toMatchObject({suggestedQuantity:null,reasons:['existing_pending_order']});
  expect(by(b)).toMatchObject({suggestedQuantity:null,reasons:['existing_pending_order','receiving_in_progress']});
  expect(by(c)).toMatchObject({suggestedQuantity:8});expect(by(d)).toMatchObject({suggestedQuantity:8});
  expect(await purchases.countDocuments()).toBe(5);
 });
 it('does not expose other shop products or suppliers, inactive or deleted products',async()=>{
  const a=await product({preferredSupplierId:foreign});
  await product({shopId:other});await product({deletedAt:new Date()});await product({status:'inactive'});
  const rows=(await read()).rows;
  expect(rows).toEqual([expect.objectContaining({id:String(a),supplier:null,suggestedQuantity:null,reasons:['active_shop_supplier_unverified']})]);
  expect(await products.countDocuments()).toBe(4);
 });
 it('paginates deterministically without duplicate or missing rows and rejects inactive shops',async()=>{
  for(let i=0;i<102;i++)await product();
  const first=await read();
  expect(first.rows).toHaveLength(100);expect(first.nextCursor).toBeTruthy();
  const second=await service.read(String(shop),first.nextCursor!);
  expect(second.rows).toHaveLength(2);expect(second.nextCursor).toBeNull();
  expect(new Set([...first.rows,...second.rows].map(r=>r.id)).size).toBe(102);
  await shops.updateOne({_id:shop},{$set:{status:'suspended'}});
  await expect(read()).rejects.toThrow('Active shop required');
 });
});
