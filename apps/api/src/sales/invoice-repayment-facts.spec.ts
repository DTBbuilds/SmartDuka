import { invoiceCashBalance, invoiceMinor } from './invoice-repayment-facts';
const invoice={type:'sale',currencySource:'shop_at_creation',currency:'AUD',status:'sent',paymentStatus:'partial',repaymentRevision:1,total:100,amountPaid:30,amountDue:70,payments:[{amount:30,approvalStatus:'auto_approved',paymentId:'p1'}]};
describe('invoice repayment evidence',()=>{
 it('computes exact integer balances',()=>expect(invoiceCashBalance(invoice)).toEqual({total:10000,paid:3000,due:7000}));
 it('rejects invalid precision and unsupported currency',()=>{expect(invoiceMinor(12.34,'AUD')).toBe(1234);expect(invoiceMinor(12.345,'AUD')).toBeNull();expect(invoiceMinor(1.1,'JPY')).toBeNull();expect(invoiceMinor(1,'BAD')).toBeNull();expect(invoiceMinor(NaN,'AUD')).toBeNull();});
 it('blocks legacy, linked, inconsistent and unsettled invoice records',()=>{
  for(const row of [{...invoice,currencySource:undefined},{...invoice,orderId:'other'},{...invoice,amountDue:50},{...invoice,payments:[...invoice.payments,{amount:10,paymentId:'p2',approvalStatus:'pending'}]},{...invoice,status:'cancelled'},{...invoice,payments:[...invoice.payments,...invoice.payments]}])expect(invoiceCashBalance(row)).toBeNull();
 });
});
