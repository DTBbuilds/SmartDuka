import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createConnection,Connection,Model,Types } from 'mongoose';
import { InventoryService } from './inventory.service';
import { Product,ProductDocument,ProductSchema } from './schemas/product.schema';
import { StockAdjustment,StockAdjustmentDocument,StockAdjustmentSchema } from './schemas/stock-adjustment.schema';
import { StockReconciliation,StockReconciliationDocument,StockReconciliationSchema } from './schemas/stock-reconciliation.schema';
jest.mock('nanoid',()=>({nanoid:()=> 'TEST'}));
describe('transactional stocktake authority on disposable replica set',()=>{
 jest.setTimeout(180000);
 let mongo:MongoMemoryReplSet,db:Connection,products:Model<ProductDocument>,audits:Model<StockAdjustmentDocument>,counts:Model<StockReconciliationDocument>,service:InventoryService;
 const shop=new Types.ObjectId(),other=new Types.ObjectId(),actor=new Types.ObjectId().toHexString(),key='12345678-1234-1234-1234-123456789012';
 beforeAll(async()=>{
  mongo=await MongoMemoryReplSet.create({replSet:{count:1}});
  db=await createConnection(mongo.getUri('stocktake-test')).asPromise();
  products=db.model<ProductDocument>(Product.name,ProductSchema);audits=db.model<StockAdjustmentDocument>(StockAdjustment.name,StockAdjustmentSchema);counts=db.model<StockReconciliationDocument>(StockReconciliation.name,StockReconciliationSchema);
  await Promise.all([products.init(),audits.init(),counts.init()]);
  await db.collection('shops').insertMany([{_id:shop,status:'active'},{_id:other,status:'active'}]);
  await db.collection('branches').insertOne({shopId:other,status:'active',inventoryType:'shared'});
  service=new InventoryService(products,{} as any,audits,counts,{} as any,{} as any,{} as any,{} as any);
 });
 afterAll(async()=>{await db?.close();await mongo?.stop();});
 beforeEach(async()=>{await Promise.all([products.deleteMany({}),audits.deleteMany({}),counts.deleteMany({})]);});
 async function seed(stock=10){return products.create({shopId:shop,name:'Test',price:10,stock,unitOfMeasure:'piece',status:'active'});}
 async function snapshot(p:ProductDocument){const x=await service.getStocktakeSnapshot(String(shop),String(p._id));return {requestId:key,systemQuantity:x.systemQuantity!,observedUpdatedAt:x.observedUpdatedAt};}
 const count=(p:ProductDocument,physical:number,intent:any)=>service.createStockReconciliation(String(shop),String(p._id),physical,new Date(),actor,'count',intent);
 it('concurrent same request applies one variance, one audit and one reconciliation',async()=>{
  const p=await seed(),v=await snapshot(p);
  const [a,b]=await Promise.all([count(p,7,v),count(p,7,v)]);
  expect(String(a._id)).toBe(String(b._id));expect(a.variance).toBe(-3);
  expect((await products.findById(p._id))!.stock).toBe(7);expect(await audits.countDocuments()).toBe(1);expect(await counts.countDocuments()).toBe(1);
  await expect(count(p,6,v)).rejects.toThrow('differs');
 });
 it('stale count after a stock movement cannot overwrite newer stock',async()=>{
  const p=await seed(),v=await snapshot(p);await products.updateOne({_id:p._id},{$inc:{stock:-1}});
  await expect(count(p,7,v)).rejects.toThrow('snapshot');
  expect((await products.findById(p._id))!.stock).toBe(9);expect(await audits.countDocuments()).toBe(0);expect(await counts.countDocuments()).toBe(0);
 });
 it('competing different stocktakes cannot both commit from one snapshot',async()=>{
  const p=await seed(),v=await snapshot(p);
  const r=await Promise.allSettled([count(p,7,v),count(p,6,{...v,requestId:'22345678-1234-1234-1234-123456789012'})]);
  expect(r.filter(x=>x.status==='fulfilled')).toHaveLength(1);expect(await counts.countDocuments()).toBe(1);expect(await audits.countDocuments()).toBe(1);
 });
 it('rolls back stock and audit if reconciliation insertion fails',async()=>{
  const p=await seed(),v=await snapshot(p);
  const spy=jest.spyOn(counts,'create').mockRejectedValueOnce(new Error('injected reconciliation failure') as never);
  try{await expect(count(p,7,v)).rejects.toThrow('injected');}finally{spy.mockRestore();}
  expect((await products.findById(p._id))!.stock).toBe(10);expect(await counts.countDocuments()).toBe(0);expect(await audits.countDocuments()).toBe(0);
 });
 it('records zero variance and a later valid count to zero',async()=>{
  const p=await seed(2),v=await snapshot(p);await count(p,2,v);expect(await audits.countDocuments()).toBe(0);
  const next={...await snapshot(p),requestId:'32345678-1234-1234-1234-123456789012'};
  await count(p,0,next);expect((await products.findById(p._id))!.stock).toBe(0);expect(await audits.countDocuments()).toBe(1);expect(await counts.countDocuments()).toBe(2);
 });
 it('rejects foreign tenant and branch/variant records',async()=>{
  const p=await seed();await expect(service.getStocktakeSnapshot(String(other),String(p._id))).rejects.toThrow('not found');
  await products.updateOne({_id:p._id},{$set:{branchInventory:{b:{stock:2}}}});await expect(snapshot(p)).rejects.toThrow('snapshot unavailable');
 });
});
