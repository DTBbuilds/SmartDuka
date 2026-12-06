import {makeRepayment,restoreRepayment,confirmedRepayment} from './invoice-repayment';
const id='507f1f77bcf86cd799439011',shop='507f1f77bcf86cd799439012',actor='507f1f77bcf86cd799439013';
const request='12345678-1234-1234-1234-123456789012';
const row={id,number:'INV-1',customer:'Test',currency:'KES',balance:100,repaymentEligible:true};
describe('cash repayment client safety',()=>{
 it('creates exact cash-only payload and preserves identity on reload',()=>{
   const draft=makeRepayment(row,'12.50',request);
   expect(draft).toEqual({invoiceId:id,requestId:request,currency:'KES',amount:12.5,method:'cash'});
   expect(restoreRepayment(JSON.stringify(draft))).toEqual(draft);
 });
 it.each(['0','-1','101','1.001','1e1','NaN','Infinity',''] )('rejects invalid amount %s',amount=>expect(()=>makeRepayment(row,amount,request)).toThrow());
 it('rejects unknown or ineligible rows and unsupported precision',()=>{
   expect(()=>makeRepayment({...row,repaymentEligible:false},'1',request)).toThrow();
   expect(()=>makeRepayment({...row,currency:'JPY'},'1.1',request)).toThrow();
   expect(()=>makeRepayment({...row,currency:null},'1',request)).toThrow();
   expect(()=>restoreRepayment(JSON.stringify({...makeRepayment(row,'1',request),method:'mpesa'}))).toThrow();
 });
 it('requires matching persisted tenant, invoice, actor, request, method and amount',()=>{
   const draft=makeRepayment(row,'12.5',request);
   const payment={paymentId:request,recordedBy:actor,method:'cash',approvalStatus:'auto_approved',amount:12.5};
   const response={_id:id,shopId:shop,currency:'KES',payments:[payment]};
   expect(confirmedRepayment(response,draft,shop,actor)).toBe(true);
   expect(confirmedRepayment({...response,shopId:'other'},draft,shop,actor)).toBe(false);
   expect(confirmedRepayment({...response,payments:[payment,payment]},draft,shop,actor)).toBe(false);
   expect(confirmedRepayment({...response,payments:[{...payment,amount:13}]},draft,shop,actor)).toBe(false);
   expect(confirmedRepayment({...response,payments:[{...payment,recordedBy:'other'}]},draft,shop,actor)).toBe(false);
   expect(confirmedRepayment({},draft,shop,actor)).toBe(false);
 });
});
