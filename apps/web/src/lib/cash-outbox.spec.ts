import {canonicalCashProof,classifyOutboxResponse,eligibleOutbox,nextOutboxAttempt,validOutboxPayload,type CashOutboxScope} from './cash-outbox';
import type {PendingOrder} from './db';
const scope:CashOutboxScope={shopId:'shop-a',userId:'cashier-a',branchId:'branch-a'};
const now=1800000000000;
const row:PendingOrder={
 id:1,shopId:scope.shopId,createdAt:now,
 outbox:{version:1,userId:scope.userId,branchId:scope.branchId,state:'queued',attempts:1,nextAttemptAt:now},
 payload:{items:[{productId:'p1',name:'Product',quantity:2,unitPrice:50}],payments:[{method:'cash',amount:100,amountTendered:120,change:20}],cashOutbox:true,cashOutboxBranchId:scope.branchId,cashierId:scope.userId,idempotencyKey:'cash-test-001',expectedTotal:100,status:'completed',isOffline:true},
};
const order={_id:'order-a',orderNumber:'STK-TEST',shopId:scope.shopId,userId:scope.userId,branchId:scope.branchId,idempotencyKey:'cash-test-001',cashOutboxCompletion:'complete',status:'completed',paymentStatus:'paid',total:100,items:row.payload.items,payments:[{method:'cash',status:'completed',amount:100,amountTendered:120,change:20}]};
describe('Durable cash outbox evidence',()=>{
 it('accepts only full cash tender with the original scope and quote',()=>{
  expect(validOutboxPayload(row.payload,scope)).toBe(true);
  expect(validOutboxPayload({...row.payload,expectedTotal:99},scope)).toBe(false);
  expect(validOutboxPayload({...row.payload,customerId:'customer'},scope)).toBe(false);
  expect(validOutboxPayload({...row.payload,payments:[{method:'card',amount:100}]},scope)).toBe(false);
  expect(validOutboxPayload({...row.payload,payments:undefined} as any,scope)).toBe(false);
 });
 it('requires canonical evidence rather than an HTTP success status',()=>{
  expect(canonicalCashProof(row,scope,order)).toBe(true);
  for(const patch of [{shopId:'other'},{userId:'other'},{branchId:'other'},{idempotencyKey:'other-key'},{cashOutboxCompletion:'recording'},{cashOutboxCompletion:'review'},{total:99},{paymentStatus:'partial'},{status:'pending'},{items:[]},{payments:[]}])expect(canonicalCashProof(row,scope,{...order,...patch})).toBe(false);
  expect(canonicalCashProof(row,scope,{})).toBe(false);
  expect(canonicalCashProof(row,scope,{...order,payments:[{...order.payments[0],change:10}]})).toBe(false);
  expect(canonicalCashProof(row,scope,{...order,items:[null]})).toBe(false);
 });
 it('isolates legacy, differently scoped and already leased records',()=>{
  expect(eligibleOutbox(row,scope,now)).toBe(true);
  expect(eligibleOutbox({...row,outbox:undefined},scope,now)).toBe(false);
  expect(eligibleOutbox(row,{...scope,userId:'different'},now)).toBe(false);
  expect(eligibleOutbox({...row,outbox:{...row.outbox!,state:'sending',leaseUntil:now+1000}},scope,now)).toBe(false);
  expect(eligibleOutbox({...row,outbox:{...row.outbox!,state:'review'}},scope,now)).toBe(false);
  expect(eligibleOutbox({...row,outbox:{...row.outbox!,attempts:12}},scope,now)).toBe(false);
 });
 it('backs off transient errors and holds conflicts for review',()=>{
  for(const status of [0,401,403,408,429,500,503])expect(classifyOutboxResponse(status).state).toBe('queued');
  for(const status of [400,404,409,422])expect(classifyOutboxResponse(status).state).toBe('review');
  expect(nextOutboxAttempt(1,now)).toBe(now+5000);
  expect(nextOutboxAttempt(12,now)).toBe(now+300000);
 });
});
