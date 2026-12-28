import {cashReviewEvidence,completedCashEvidence,summarizeCashReview} from './cash-outbox-review-facts';
const now=new Date('2026-12-28T10:00:00Z'),id='507f1f77bcf86cd799439011',p='507f1f77bcf86cd799439012';
const order={_id:id,userId:'u',branchId:'b',orderNumber:'STK-TEST',total:100,currency:'KES',createdAt:new Date('2026-12-28T08:00:00Z'),cashOutboxCompletion:'recording',status:'pending',paymentStatus:'paid',items:[{productId:p,quantity:2}],payments:[{method:'cash',status:'completed',amount:100}]};
const movement={mutationId:'sale:'+id+':'+p,productId:p,quantityChange:-2,reason:'sale',adjustedBy:'u'};
const payment={orderId:id,cashierId:'u',branchId:'b',paymentMethod:'cash',status:'completed',amount:100};
describe('Cash outbox read-only reconciliation',()=>{
 it('matches stock and payment projections but never infers sale completion',()=>{
  const r=cashReviewEvidence(order,[movement],[payment],now);
  expect(r).toMatchObject({stockEvidence:'matched',paymentEvidence:'matched',ageMinutes:120,state:'recording'});
  expect(completedCashEvidence(order)).toBe(false);
  expect(completedCashEvidence({...order,cashOutboxCompletion:'complete',status:'completed'})).toBe(true);
 });
 it('flags missing, duplicate and mismatched evidence',()=>{
  expect(cashReviewEvidence(order,[],[],now)).toMatchObject({stockEvidence:'review',paymentEvidence:'review'});
  expect(cashReviewEvidence(order,[movement,movement],[payment,payment],now)).toMatchObject({stockEvidence:'review',paymentEvidence:'review'});
  expect(cashReviewEvidence(order,[{...movement,quantityChange:-1}],[{...payment,branchId:'other'}],now)).toMatchObject({stockEvidence:'review',paymentEvidence:'review'});
 });
 it('keeps old unresolved sales visible and labels partial coverage',()=>{
  const r=cashReviewEvidence(order,[],[],now);
  expect(summarizeCashReview([r],true,now)).toMatchObject({count:1,limited:true,olderThanHour:1,stockReview:1,paymentReview:1});
 });
});
