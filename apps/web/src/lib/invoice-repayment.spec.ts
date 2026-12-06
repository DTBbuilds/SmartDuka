import { makeCashDraft,readCashDraft,confirmedCashDraft } from './invoice-repayment';
const id='507f1f77bcf86cd799439011',request='12345678-1234-1234-1234-123456789012',shop='507f1f77bcf86cd799439012';
describe('repayment draft identity',()=>{
 it('rejects invalid amounts, precision and overpayment',()=>{for(const v of ['0','NaN','1e2','10.001','101'])expect(()=>makeCashDraft(id,request,'AUD',v,100)).toThrow();});
 it('restores the exact request after a lost response',()=>{const d=makeCashDraft(id,request,'AUD','10.20',100);expect(readCashDraft(JSON.stringify(d))).toEqual(d);});
 it('requires an exact persisted payment witness before clearing the draft',()=>{
  const d=makeCashDraft(id,request,'AUD','20',100);
  const p={paymentId:request,recordedBy:'owner',method:'cash',approvalStatus:'auto_approved',amount:20};
  expect(confirmedCashDraft({_id:id,shopId:shop,currency:'AUD',payments:[p]},d,'owner',shop)).toBe(true);
  expect(confirmedCashDraft({_id:id,shopId:shop,currency:'AUD',payments:[{...p,amount:10}]},d,'owner',shop)).toBe(false);
  expect(confirmedCashDraft({_id:id,shopId:shop,currency:'AUD',payments:[p]},d,'another',shop)).toBe(false);
  expect(confirmedCashDraft({_id:id,shopId:id,currency:'AUD',payments:[p]},d,'owner',shop)).toBe(false);
  expect(confirmedCashDraft({_id:id,shopId:shop,currency:'AUD',payments:[p,p]},d,'owner',shop)).toBe(false);
  expect(confirmedCashDraft({_id:id,shopId:shop,currency:'AUD',payments:[p]}, {...d,amount:NaN},'owner',shop)).toBe(false);
 });
});
