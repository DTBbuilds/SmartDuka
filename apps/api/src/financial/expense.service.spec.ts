import { ExpenseService, expenseMinorAmount } from './expense.service';
import { ExpenseController } from './expense.controller';
import { Types } from 'mongoose';
const SHOP='507f1f77bcf86cd799439011',OTHER='507f1f77bcf86cd799439012',ACTOR='507f1f77bcf86cd799439013';
const dto={requestId:'12345678-1234-1234-1234-123456789012',currency:'AUD',amount:'12.34',category:'rent',method:'cash',description:'Example'};
const exec=(f:()=>any)=>({exec:async()=>f()});
function boot(){
 const docs=new Map<string,any>();
 const own=(q:any,d:any)=>String(q.shopId)===String(d.shopId);
 const expenses={
  findOne:jest.fn(q=>exec(()=>{const d=docs.get(String(q._id));return d&&own(q,d)?d:null;})),
  create:jest.fn(async d=>{const k=String(d._id);if(docs.has(k))throw Object.assign(new Error('duplicate'),{code:11000});const doc={...d,get(key:string){return this[key];}};docs.set(k,doc);return doc;}),
  findOneAndUpdate:jest.fn((q,u,_o)=>exec(()=>{const d=docs.get(String(q._id));if(!d||!own(q,d)||d.status!==q.status)return null;Object.assign(d,u.$set);return d;}))
 };
 const shops={findOne:jest.fn(()=>({select:()=>({lean:()=>exec(()=>({status:'active',currency:'AUD',country:'AU'}))})}))};
 return {docs,expenses,service:new ExpenseService(expenses as any,shops as any)};
}
describe('operating expenses',()=>{
 it('validates currency precision and positive exact minor amounts',()=>{
  expect(expenseMinorAmount('12.34','AUD')).toBe(1234);
  expect(expenseMinorAmount('300','JPY')).toBe(300);
  for(const v of ['0','-1','1e3','1.234','NaN'])expect(()=>expenseMinorAmount(v,'AUD')).toThrow();
  expect(()=>expenseMinorAmount('1.1','JPY')).toThrow();
 });
 it('concurrent same-key submissions produce one record and conflicting retries fail',async()=>{
  const x=boot();const [a,b]=await Promise.all([x.service.record(SHOP,ACTOR,dto),x.service.record(SHOP,ACTOR,dto)]);
  expect(String(a._id)).toBe(String(b._id));expect(x.docs.size).toBe(1);
  await expect(x.service.record(SHOP,ACTOR,{...dto,amount:'99'})).rejects.toThrow('differs');
 });
 it('keeps identical request ids separate by shop and rejects a wrong currency',async()=>{
  const x=boot();await x.service.record(SHOP,ACTOR,dto);await x.service.record(OTHER,ACTOR,dto);expect(x.docs.size).toBe(2);
  await expect(x.service.record(SHOP,ACTOR,{...dto,requestId:'22345678-1234-1234-1234-123456789012',currency:'KES'})).rejects.toThrow('currency changed');
 });
 it('correction preserves original amount and refuses another shop',async()=>{
  const x=boot();const a=await x.service.record(SHOP,ACTOR,dto);
  await expect(x.service.correct(OTHER,ACTOR,String(a._id),'Mistake')).rejects.toThrow('not found');
  const corrected=await x.service.correct(SHOP,ACTOR,String(a._id),'Mistake');
  expect(corrected).toMatchObject({status:'voided',minorAmount:1234,voidReason:'Mistake'});
  expect(await x.service.correct(SHOP,ACTOR,String(a._id),'Mistake')).toEqual(corrected);
  await expect(x.service.correct(SHOP,ACTOR,String(a._id),'Changed')).rejects.toThrow('already corrected');
 });
 it('requires admin role',async()=>{
  const x=boot();expect(()=>new ExpenseController(x.service).record({role:'cashier',shopId:SHOP,sub:ACTOR},dto)).toThrow('Shop admin required');
  expect(x.docs.size).toBe(0);
 });
});
