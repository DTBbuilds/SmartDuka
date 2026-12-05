import { InvoiceService } from './invoice.service';
import { Types } from 'mongoose';
jest.mock('nanoid',()=>({nanoid:()=> 'TEST'}));
const SHOP='507f1f77bcf86cd799439011',OTHER='507f1f77bcf86cd799439012',ID='507f1f77bcf86cd799439013',ACTOR='507f1f77bcf86cd799439014';
const request={requestId:'12345678-1234-1234-1234-123456789012',currency:'AUD',amount:60,method:'cash' as const};
function boot(){
 const row:any={_id:new Types.ObjectId(ID),shopId:new Types.ObjectId(SHOP),type:'sale',currencySource:'shop_at_creation',currency:'AUD',status:'sent',paymentStatus:'unpaid',repaymentRevision:0,total:100,amountPaid:0,amountDue:100,payments:[]};
 const snapshot=()=>({...row,payments:row.payments.map((p:any)=>({...p}))});
 const belongs=(q:any)=>String(q.shopId)===SHOP&&String(q._id)===ID;
 const model={
  findOne:jest.fn(q=>({exec:async()=>belongs(q)?snapshot():null})),
  findOneAndUpdate:jest.fn((q,u,_o)=>({exec:async()=>{
    if(!belongs(q)||q.repaymentRevision!==row.repaymentRevision||q.status!==row.status||q.amountDue!==row.amountDue||row.payments.some((p:any)=>p.paymentId===q['payments.paymentId']?.$ne))return null;
    row.repaymentRevision+=u.$inc.repaymentRevision;row.payments.push(u.$push.payments);Object.assign(row,u.$set);return snapshot();
  }})),
 };
 const shops={findOne:jest.fn(()=>({select:()=>({lean:()=>({exec:async()=>({status:'active',currency:'AUD'})})})}))};
 return {row,model,service:new InvoiceService(model as any,{} as any,{} as any,shops as any)};
}
describe('atomic owner invoice repayments',()=>{
 it('repeated request credits cash once, including retry after full payment',async()=>{
  const x=boot();await Promise.all([x.service.recordPayment(SHOP,ID,request,ACTOR),x.service.recordPayment(SHOP,ID,request,ACTOR)]);
  expect(x.row.amountDue).toBe(40);expect(x.row.payments).toHaveLength(1);
  const last={...request,requestId:'22345678-1234-1234-1234-123456789012',amount:40};
  await x.service.recordPayment(SHOP,ID,last,ACTOR);await x.service.recordPayment(SHOP,ID,last,ACTOR);
  expect(x.row).toMatchObject({amountDue:0,amountPaid:100,paymentStatus:'paid',status:'paid'});expect(x.row.payments).toHaveLength(2);
 });
 it('rejects competing overpayment and changed retries',async()=>{
  const x=boot();const results=await Promise.allSettled([x.service.recordPayment(SHOP,ID,request,ACTOR),x.service.recordPayment(SHOP,ID,{...request,requestId:'22345678-1234-1234-1234-123456789012'},ACTOR)]);
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect(x.row.amountDue).toBe(40);
  const winner=x.row.payments[0].paymentId;await expect(x.service.recordPayment(SHOP,ID,{...request,requestId:winner,amount:50},ACTOR)).rejects.toThrow('differs');
 });
 it('rejects another shop, legacy currency, pending approval and noncash',async()=>{
  const x=boot();await expect(x.service.recordPayment(OTHER,ID,request,ACTOR)).rejects.toThrow('not found');
  await expect(x.service.recordPayment(SHOP,ID,{...request,method:'mpesa'},ACTOR)).rejects.toThrow('cash');
  x.row.currencySource=undefined;await expect(x.service.recordPayment(SHOP,ID,request,ACTOR)).rejects.toThrow('review');
  expect(x.model.findOneAndUpdate).not.toHaveBeenCalled();
 });
});
