import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createConnection,Connection,Model,Types } from 'mongoose';
import { Product,ProductDocument,ProductSchema } from './schemas/product.schema';
import { StockAdjustment,StockAdjustmentDocument,StockAdjustmentSchema } from './schemas/stock-adjustment.schema';
import { Shop,ShopDocument,ShopSchema } from '../shops/schemas/shop.schema';
import { ShopsService } from '../shops/shops.service';
import { WriteOffService,recordedCostMinor } from './services/write-off.service';
describe('transactional write-off authority',()=>{
 jest.setTimeout(180000);
 let mongo:MongoMemoryReplSet,db:Connection,products:Model<ProductDocument>,audits:Model<StockAdjustmentDocument>,service:WriteOffService;
 const shop=new Types.ObjectId(),other=new Types.ObjectId(),actor=String(new Types.ObjectId()),key='12345678-1234-1234-1234-123456789012';
 beforeAll(async()=>{mongo=await MongoMemoryReplSet.create({replSet:{count:1}});db=await createConnection(mongo.getUri('writeoff-test')).asPromise();products=db.model<ProductDocument>(Product.name,ProductSchema);audits=db.model<StockAdjustmentDocument>(StockAdjustment.name,StockAdjustmentSchema);await Promise.all([products.init(),audits.init()]);await db.collection('shops').insertMany([{_id:shop,status:'active',currency:'KES',country:'KE'},{_id:other,status:'active',currency:'AUD',country:'AU'}]);service=new WriteOffService(products,audits);});
 afterAll(async()=>{await db?.close();await mongo?.stop();});
 beforeEach(async()=>{await Promise.all([products.deleteMany({}),audits.deleteMany({})]);await db.collection('shops').updateOne({_id:shop},{$set:{currency:'KES'},$unset:{writeOffCurrencyLocked:1}});});
 async function seed(cost=12.35){return products.create({shopId:shop,name:'Test',price:20,cost,stock:10,unitOfMeasure:'piece',status:'active'});}
 async function intent(p:ProductDocument){return {...await service.getSnapshot(String(shop),String(p._id)),requestId:key,quantity:3,reason:'damaged',notes:'verified'};}
 const record=(p:ProductDocument,v:unknown)=>service.record(String(shop),actor,String(p._id),v);
 it('deducts once, snapshots cost and preserves replay after cost changes',async()=>{const p=await seed(),v=await intent(p);const [a,b]=await Promise.all([record(p,v),record(p,v)]);expect(a).toEqual(b);expect(a.lossMinor).toBe(3705);expect((await products.findById(p._id))!.stock).toBe(7);expect(await audits.countDocuments()).toBe(1);await products.updateOne({_id:p._id},{$set:{cost:99}});expect(await record(p,v)).toEqual(a);expect((await service.report(String(shop))).totals?.KES.minor).toBe(3705);await expect(record(p,{...v,quantity:2})).rejects.toThrow('differs');});
 it('rejects stale and oversize requests',async()=>{const p=await seed(),v=await intent(p);await expect(record(p,{...v,quantity:11})).rejects.toThrow();await products.updateOne({_id:p._id},{$inc:{stock:-1}});await expect(record(p,v)).rejects.toThrow('snapshot');expect(await audits.countDocuments()).toBe(0);});
 it('rolls back stock on audit failure',async()=>{const p=await seed(),v=await intent(p);const spy=jest.spyOn(audits,'create').mockRejectedValueOnce(new Error('audit failed') as never);try{await expect(record(p,v)).rejects.toThrow('audit failed');}finally{spy.mockRestore();}expect((await products.findById(p._id))!.stock).toBe(10);expect(await audits.countDocuments()).toBe(0);});
 it('records unknown costs without inventing a zero loss',async()=>{const p=await seed(0),v=await intent(p);expect(v.unitCostMinor).toBeNull();expect((await record(p,v)).lossMinor).toBeNull();const report=await service.report(String(shop));expect(report.totals?.KES.unvalued).toBe(1);});
 it('rejects cross-shop access and batch-labelled stock',async()=>{const p=await seed();await expect(service.getSnapshot(String(other),String(p._id))).rejects.toThrow('not found');await products.updateOne({_id:p._id},{$set:{batchNumber:'B1'}});await expect(intent(p)).rejects.toThrow('non-batch');});
 it('blocks a currency update whose preflight raced the first write-off',async()=>{
  const p=await seed(),v=await intent(p);
  const shops=db.model<ShopDocument>(Shop.name,ShopSchema);
  const policy={assertCurrencyChangeAllowed:jest.fn(async()=>{await record(p,v);})};
  const service=new ShopsService(shops,policy as any);
  await expect(service.update(String(shop),{currency:'AUD'})).rejects.toThrow('write-off');
  expect((await db.collection('shops').findOne({_id:shop}))?.currency).toBe('KES');
  expect((await db.collection('shops').findOne({_id:shop}))?.writeOffCurrencyLocked).toBe(true);
  expect(await audits.countDocuments()).toBe(1);
 });
 it('rejects stale currency if change wins before write-off',async()=>{
  const p=await seed(),v=await intent(p);
  await db.collection('shops').updateOne({_id:shop},{$set:{currency:'AUD'}});
  await expect(record(p,v)).rejects.toThrow('snapshot');
  expect((await products.findById(p._id))?.stock).toBe(10);
  expect(await audits.countDocuments()).toBe(0);
 });
 it('competing distinct write-offs from one snapshot cannot both commit',async()=>{
  const p=await seed(),v=await intent(p);
  const result=await Promise.allSettled([record(p,v),record(p,{...v,requestId:'22345678-1234-1234-1234-123456789012'})]);
  expect(result.filter(x=>x.status==='fulfilled')).toHaveLength(1);
  expect((await products.findById(p._id))?.stock).toBe(7);
  expect(await audits.countDocuments()).toBe(1);
 });
 it('reports only tenant-owned records and keeps legacy adjustments unvalued',async()=>{
  const p=await seed(),v=await intent(p);await record(p,v);
  await audits.create({shopId:shop,productId:p._id,adjustedBy:new Types.ObjectId(actor),quantityChange:-1,reason:'loss'});
  const report=await service.report(String(shop)),foreign=await service.report(String(other));
  expect(report.rows).toHaveLength(1);expect(report.legacyUnvaluedRecords).toBe(1);expect(report.totals?.KES.minor).toBe(3705);
  expect(foreign.rows).toHaveLength(0);expect(foreign.legacyUnvaluedRecords).toBe(0);
 });
 it('does not publish partial totals beyond the review bound',async()=>{
  const p=await seed(),v=await intent(p);await record(p,v);
  const original=(await audits.findOne({shopId:shop}).lean().exec())!;
  const {_id,mutationId,...fields}=original;
  await audits.insertMany(Array.from({length:200},(_,i)=>({...fields,mutationId:'test:'+i,writeOffRequestId:'test:'+i})));
  const report=await service.report(String(shop));expect(report.limited).toBe(true);expect(report.rows).toHaveLength(200);expect(report.totals).toBeNull();
 });
 it('uses configured precision, not retail prices or implicit defaults',()=>{expect(recordedCostMinor(12.35,'KES')).toBe(1235);expect(recordedCostMinor(12.35,'JPY')).toBeNull();expect(recordedCostMinor(0,'AUD')).toBeNull();expect(recordedCostMinor(12,'UNKNOWN')).toBeNull();});
});
