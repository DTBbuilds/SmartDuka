import { createConnection, Connection, Model, Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { InvoiceService } from './invoice.service';
import { Invoice, InvoiceDocument, InvoiceSchema } from '../schemas/invoice.schema';
import { Shop, ShopDocument, ShopSchema } from '../../shops/schemas/shop.schema';
import { Order, OrderDocument, OrderSchema } from '../schemas/order.schema';
import { reviewBalance } from '../../financial/customer-balance-facts';

jest.mock('nanoid',()=>({nanoid:()=> 'TEST'}));
describe('invoice repayment authority on disposable MongoDB',()=>{
 jest.setTimeout(180000);
 let mongo:MongoMemoryServer,connection:Connection, invoices:Model<InvoiceDocument>,shops:Model<ShopDocument>,orders:Model<OrderDocument>,service:InvoiceService;
 const SHOP=new Types.ObjectId(),OTHER=new Types.ObjectId(),ACTOR=new Types.ObjectId().toHexString();
 const request={requestId:'12345678-1234-1234-1234-123456789012',currency:'AUD',amount:60,method:'cash' as const};
 const second={...request,requestId:'22345678-1234-1234-1234-123456789012'};
 beforeAll(async()=>{
  mongo=await MongoMemoryServer.create();
  connection=await createConnection(mongo.getUri('smartduka-invoice-repayment-test')).asPromise();
  invoices=connection.model<InvoiceDocument>(Invoice.name,InvoiceSchema);
  shops=connection.model<ShopDocument>(Shop.name,ShopSchema);
  orders=connection.model<OrderDocument>(Order.name,OrderSchema);
  await invoices.init();
  // Minimal tenant fixtures are intentionally isolated from registration workflows.
  await shops.init();
  await shops.collection.insertMany([{_id:SHOP,status:'active',currency:'AUD',email:'shop-a@example.test',phone:'test-a',shopId:'TEST-A'},{_id:OTHER,status:'active',currency:'AUD',email:'shop-b@example.test',phone:'test-b',shopId:'TEST-B'}] as any);
  service=new InvoiceService(invoices,orders,{} as any,shops);
 });
 afterAll(async()=>{await connection?.close();await mongo?.stop();});
 beforeEach(async()=>{await invoices.deleteMany({});});
 async function seed(overrides:Partial<Invoice>={}){
  return invoices.create({shopId:SHOP,invoiceNumber:'TEST-'+new Types.ObjectId().toHexString(),type:'sale',businessName:'Test shop',customerName:'Example',issueDate:new Date(),dueDate:new Date(),subtotal:100,taxAmount:0,total:100,amountPaid:0,amountDue:100,status:'sent',paymentStatus:'unpaid',currency:'AUD',currencySource:'shop_at_creation',repaymentRevision:0,payments:[],...overrides});
 }
 const record=(id:string,dto=request)=>service.recordPayment(String(SHOP),id,dto,ACTOR);
 it('concurrent same-key writes persist one repayment and exact counters; retry after settlement is safe',async()=>{
  const doc=await seed(),id=String(doc._id);
  await Promise.all([record(id),record(id)]);
  let saved=(await invoices.findById(id).lean().exec())!;
  expect(saved).toMatchObject({amountPaid:60,amountDue:40,repaymentRevision:1});
  expect(saved.payments).toHaveLength(1);
  expect(reviewBalance(saved,'invoice','AUD')).toMatchObject({canRecordCash:true,balance:40});
  const last={...second,amount:40};
  await record(id,last);await record(id,last);
  saved=(await invoices.findById(id).lean().exec())!;
  expect(saved).toMatchObject({amountPaid:100,amountDue:0,repaymentRevision:2,status:'paid',paymentStatus:'paid'});
  expect(saved.payments).toHaveLength(2);expect(saved.payments[1].recordedBy).toBe(ACTOR);
  expect(reviewBalance(saved,'invoice','AUD').canRecordCash).toBe(false);
 });
 it('competing different requests cannot overpay',async()=>{
  const id=String((await seed())._id);
  const result=await Promise.allSettled([record(id),record(id,second)]);
  expect(result.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  expect(await invoices.findById(id).lean().exec()).toMatchObject({amountDue:40,amountPaid:60,repaymentRevision:1});
 });
 it('cancellation and repayment cannot both succeed',async()=>{
  const id=String((await seed())._id);
  const result=await Promise.allSettled([record(id),service.cancelInvoice(String(SHOP),id,'Test correction')]);
  expect(result.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  const saved=(await invoices.findById(id).lean().exec())!;
  if(saved.status==='cancelled'){expect(saved.amountPaid).toBe(0);expect(saved.payments).toHaveLength(0);}
  else{expect(saved.amountDue).toBe(40);expect(saved.payments).toHaveLength(1);}
 });
 it('rejects foreign tenant, linked and historical invoices without writes',async()=>{
  const id=String((await seed())._id);
  await expect(service.recordPayment(String(OTHER),id,request,ACTOR)).rejects.toThrow('not found');
  const linked=String((await seed({orderId:new Types.ObjectId(),currencySource:'order_snapshot'}))._id);
  const legacy=String((await seed({currencySource:undefined,repaymentRevision:undefined}))._id);
  await expect(record(linked)).rejects.toThrow('review');
  await expect(record(legacy)).rejects.toThrow('review');
  expect(await invoices.countDocuments({'payments.0':{$exists:true}})).toBe(0);
 });
 it('rejects changed amount or actor on replay and preserves the original receipt',async()=>{
  const id=String((await seed())._id);
  const first=await record(id);
  const replay=await record(id);
  expect(replay.payments[0].date).toEqual(first.payments[0].date);
  await expect(record(id,{...request,amount:50})).rejects.toThrow('differs');
  await expect(service.recordPayment(String(SHOP),id,request,OTHER.toHexString())).rejects.toThrow('differs');
  const saved=(await invoices.findById(id).lean().exec())!;
  expect(saved.payments).toHaveLength(1);
  expect(saved.payments[0]).toMatchObject({paymentId:request.requestId,recordedBy:ACTOR,amount:60,method:'cash',approvalStatus:'auto_approved'});
 });
 it('blocks invoices with pending payment approval without changing counters',async()=>{
  const doc=await seed();
  await invoices.collection.updateOne({_id:doc._id},{$push:{payments:{date:new Date(),method:'cash',amount:10,paymentId:'pending',approvalStatus:'pending'}}} as any);
  await expect(record(String(doc._id))).rejects.toThrow('review');
  const saved=(await invoices.findById(doc._id).lean().exec())!;
  expect(saved).toMatchObject({amountPaid:0,amountDue:100,repaymentRevision:0});
  expect(saved.payments).toHaveLength(1);
  expect(saved.payments[0].approvalStatus).toBe('pending');
 });
});
