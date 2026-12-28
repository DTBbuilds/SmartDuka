import {completedPochiEvidence,isPochiOrder,matchesPochiProjection,paymentLabel} from './pochi-report-evidence';
const receipt='TEST12345';
const order={pochiReceiptKey:receipt,pochiCompletion:'complete',status:'completed',paymentStatus:'paid',currency:'KES',total:100,payments:[{method:'pochi_la_biashara',status:'completed',pochiVerification:'merchant_confirmed',reference:receipt,amount:100}]};
const projection={pochiReceiptKey:receipt,referenceNumber:receipt,pochiVerification:'merchant_confirmed',amount:100};
describe('Pochi reporting evidence',()=>{
 it('accepts complete matching merchant records',()=>{expect(completedPochiEvidence(order)).toBe(true);expect(matchesPochiProjection(order,projection)).toBe(true);});
 it.each([{pochiCompletion:'recording'},{pochiCompletion:'review'},{currency:'AUD'},{status:'pending'},{total:101},{payments:[]}])('withholds incomplete or inconsistent order %o',patch=>expect(completedPochiEvidence({...order,...patch})).toBe(false));
 it('identifies reserved receipts and excludes mismatched projections',()=>{expect(isPochiOrder({pochiReceiptKey:receipt})).toBe(true);expect(isPochiOrder({payments:[{method:'cash'}]})).toBe(false);expect(matchesPochiProjection(order,{...projection,amount:99})).toBe(false);expect(matchesPochiProjection(order,{...projection,pochiVerification:undefined})).toBe(false);expect(paymentLabel('pochi_la_biashara')).toContain('merchant-confirmed');});
});
