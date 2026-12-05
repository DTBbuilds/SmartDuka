import { reviewBalance } from './customer-balance-facts';
import { CustomerBalancesService } from './customer-balances.service';
import { CustomerBalancesController } from './customer-balances.controller';
const SHOP='507f1f77bcf86cd799439011';
const invoice={_id:'i1',invoiceNumber:'INV-1',customerName:'Example customer',currency:'AUD',currencySource:'shop_at_creation',total:100,amountPaid:30,amountDue:70,status:'sent',paymentStatus:'partial',payments:[{amount:30,approvalStatus:'approved'},{amount:20,approvalStatus:'pending'}]};
describe('customer balance review',()=>{
 it('exposes repayment eligibility only when the authoritative invoice predicate passes',()=>{
  const eligible={...invoice,type:'sale',repaymentRevision:1,payments:[{amount:30,approvalStatus:'auto_approved',paymentId:'payment-1'}]};
  expect(reviewBalance(eligible,'invoice','AUD').repaymentEligible).toBe(true);
  expect(reviewBalance(invoice,'invoice','AUD').repaymentEligible).toBe(false);
  for(const row of [
    {...eligible,orderId:'linked'},
    {...eligible,currencySource:undefined},
    {...eligible,repaymentRevision:undefined},
    {...eligible,status:'draft'},
    {...eligible,amountDue:71},
    {...eligible,payments:[{amount:30,approvalStatus:'approved'}]},
    {...eligible,payments:[...eligible.payments,{amount:20,approvalStatus:'pending',paymentId:'pending'}]},
  ]) expect(reviewBalance(row,'invoice','AUD').repaymentEligible).toBe(false);
  expect(reviewBalance(eligible,'invoice','KES').repaymentEligible).toBe(false);
  expect(reviewBalance(eligible,'order','AUD').repaymentEligible).toBe(false);
 });
 it('uses recorded approved amounts and keeps pending receipts separate',()=>{
  expect(reviewBalance(invoice,'invoice','AUD')).toMatchObject({recordedPaid:30,balance:70,flags:[]});
 });
 it('does not trust mismatched counters, unconfirmed currency or overpayment',()=>{
  expect(reviewBalance({...invoice,amountDue:50},'invoice','AUD')).toMatchObject({balance:null,flags:['invoice_balance_mismatch']});
  expect(reviewBalance(invoice,'invoice','KES')).toMatchObject({balance:null,flags:['invoice_currency_review']});
  expect(reviewBalance({...invoice,payments:[{amount:110,approvalStatus:'approved'}]},'invoice','AUD').flags).toContain('overpayment_review');
 });
 it('does not treat pending POS payment as customer debt',()=>{
  expect(reviewBalance({_id:'o1',currency:'AUD',total:100,status:'pending',payments:[{status:'pending',amount:100}]},'order','AUD')).toMatchObject({balance:null,flags:['pending_order_not_credit']});
 });
 it('flags unknown payment evidence and refunds',()=>{
  expect(reviewBalance({...invoice,payments:[{amount:30}]},'invoice','AUD').balance).toBeNull();
  expect(reviewBalance({_id:'o1',currency:'AUD',total:100,status:'completed',paymentStatus:'partial',payments:[{status:'completed',amount:20}],refunds:[{status:'completed'}]},'order','AUD').flags).toContain('refund_review');
 });
 it('keeps invoice mirrors out of standalone balances and scopes every query',async()=>{
  const chain=(docs:any[])=>({select:()=>({sort:()=>({limit:()=>({lean:()=>({exec:async()=>docs})})})})});
  const invoices={find:jest.fn((_q:any)=>chain([invoice])),countDocuments:jest.fn((_q:any)=>({exec:async()=>2}))};
  const orders={find:jest.fn((_q:any)=>chain([]))};
  const shops={findOne:jest.fn(()=>({select:()=>({lean:()=>({exec:async()=>({status:'active',currency:'AUD'})})})}))};
  const service=new CustomerBalancesService(shops as any,invoices as any,orders as any);
  const r=await service.read(SHOP);
  expect(r).toMatchObject({scope:'shop',linkedInvoiceCount:2,invoices:[{balance:70}],orders:[]});
  expect(invoices.find.mock.calls[0][0].orderId).toBeNull();
  for(const q of [invoices.find.mock.calls[0][0],invoices.countDocuments.mock.calls[0][0],orders.find.mock.calls[0][0]])expect(String(q.shopId)).toBe(SHOP);
  expect(()=>new CustomerBalancesController(service).read({role:'cashier',shopId:SHOP})).toThrow('Shop admin required');
 });
});
