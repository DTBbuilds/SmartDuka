import type {PendingOrder} from './db';
export type CashOutboxScope={shopId:string;userId:string;branchId:string};
export type OutboxState='queued'|'sending'|'review';
export type OutboxMeta={version:1;userId:string;branchId:string;state:OutboxState;attempts:number;nextAttemptAt:number;leaseToken?:string;leaseUntil?:number;reason?:string;receiptCurrency?:string};
const validId=(x:unknown):x is string=>typeof x==='string'&&x.length>0&&x.length<=128;
const keyOk=(x:unknown)=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{8,128}$/.test(x);
const cents=(x:number)=>Math.round(x*100);
export function sameOutboxScope(row:PendingOrder,scope:CashOutboxScope):boolean{
 return row.shopId===scope.shopId&&row.outbox?.version===1&&row.outbox.userId===scope.userId&&row.outbox.branchId===scope.branchId;
}
export function validOutboxPayload(payload:PendingOrder['payload'],scope:CashOutboxScope):boolean{
 const p=payload?.payments?.[0];
 return !!payload&&payload.cashOutbox===true&&keyOk(payload.idempotencyKey)&&payload.cashierId===scope.userId&&payload.cashOutboxBranchId===scope.branchId&&payload.status==='completed'&&typeof payload.isOffline==='boolean'&&Array.isArray(payload.items)&&payload.items.length>0&&payload.items.length<=100&&payload.items.every(i=>!!i&&validId(i.productId)&&Number.isSafeInteger(i.quantity)&&i.quantity>0&&Number.isFinite(i.unitPrice)&&i.unitPrice>=0)&&Array.isArray(payload.payments)&&payload.payments.length===1&&p?.method==='cash'&&Number.isFinite(payload.expectedTotal)&&payload.expectedTotal!>0&&p.amount===payload.expectedTotal&&Number.isFinite(p.amountTendered)&&p.amountTendered!>=p.amount&&Number.isFinite(p.change)&&cents(p.amountTendered!-p.amount)===cents(p.change!)&&!p.reference&&!payload.customerName&&!payload.customerId&&!payload.customerPhone&&!payload.notes&&!payload.loyaltyPointsToRedeem;
}
export function canonicalCashProof(row:PendingOrder,scope:CashOutboxScope,order:any):boolean{
 if(!sameOutboxScope(row,scope)||!validOutboxPayload(row.payload,scope)||!order||!validId(order.orderNumber)||!validId(order._id??order.id)||order.shopId!==scope.shopId||order.userId!==scope.userId||String(order.branchId??'')!==scope.branchId||order.idempotencyKey!==row.payload.idempotencyKey||order.cashOutboxCompletion!=='complete'||order.status!=='completed'||order.paymentStatus!=='paid'||order.total!==row.payload.expectedTotal||order.payments?.length!==1||order.payments[0]?.method!=='cash'||order.payments[0]?.status!=='completed'||order.payments[0]?.amount!==order.total||order.payments[0]?.amountTendered!==row.payload.payments[0].amountTendered||order.payments[0]?.change!==row.payload.payments[0].change||!Array.isArray(order.items))return false;
 if(order.items.some((i:any)=>!i||!validId(i.productId)||!Number.isSafeInteger(i.quantity)||i.quantity<=0))return false;
 const fingerprint=(items:any[])=>items.map(i=>String(i.productId)+'|'+String(i.quantity)).sort().join(';');
 return fingerprint(order.items)===fingerprint(row.payload.items);
}
export function classifyOutboxResponse(status:number):{state:'queued'|'review';reason:string}{
 if(status===0||status===408||status===429||status>=500)return {state:'queued',reason:'Connection or server unavailable'};
 if(status===401||status===403)return {state:'queued',reason:'Sign-in or access required'};
 return {state:'review',reason:'Server requires reconciliation'};
}
export function nextOutboxAttempt(attempts:number,now=Date.now()){
 return now+Math.min(300000,5000*Math.pow(2,Math.max(0,Math.min(6,attempts-1))));
}
export function eligibleOutbox(row:PendingOrder,scope:CashOutboxScope,now=Date.now()){
 return sameOutboxScope(row,scope)&&validOutboxPayload(row.payload,scope)&&['queued','sending'].includes(row.outbox!.state)&&Number.isSafeInteger(row.outbox!.attempts)&&row.outbox!.attempts>=0&&row.outbox!.attempts<12&&row.outbox!.nextAttemptAt<=now&&(!row.outbox!.leaseUntil||row.outbox!.leaseUntil<=now);
}
