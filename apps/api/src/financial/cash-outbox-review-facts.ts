/** Read-only evidence: a missing audit projection is not proof of missing stock movement. */
type Line={productId?:unknown;quantity?:number};
type Sale={_id:unknown;userId?:unknown;branchId?:unknown;orderNumber?:string;total?:number;currency?:string;createdAt?:Date;cashOutboxCompletion?:string;cashOutboxReviewReason?:string;status?:string;paymentStatus?:string;items?:Line[];payments?:{method?:string;status?:string;amount?:number}[]};
type Movement={mutationId?:string;productId?:unknown;quantityChange?:number;reason?:string;adjustedBy?:unknown};
type Payment={orderId?:unknown;cashierId?:unknown;branchId?:unknown;paymentMethod?:string;status?:string;amount?:number};
export type CashReviewSummary={count:number;limited:boolean;olderThanHour:number;stockReview:number;paymentReview:number;asOf:string};
export function completedCashEvidence(o:Sale):boolean{
 const p=o.payments?.[0];
 return o.cashOutboxCompletion==='complete'&&o.status==='completed'&&o.paymentStatus==='paid'&&Number.isFinite(o.total)&&o.total!>0&&o.payments?.length===1&&p?.method==='cash'&&p.status==='completed'&&p.amount===o.total;
}
export function cashReviewEvidence(o:Sale,movements:Movement[],payments:Payment[],now:Date){
 const quantities=new Map<string,number>();
 let valid=Array.isArray(o.items)&&o.items.length>0;
 for(const item of Array.isArray(o.items)?o.items:[]){
  if(!item){valid=false;continue;}
  const id=String(item.productId??'');
  if(!/^[a-f0-9]{24}$/i.test(id)||!Number.isSafeInteger(item.quantity)||item.quantity!<=0){valid=false;continue;}
  const next=(quantities.get(id)??0)+item.quantity!;
  if(!Number.isSafeInteger(next))valid=false;
  quantities.set(id,next);
 }
 const stock=Array.from(quantities,([id,qty])=>{
  const key='sale:'+String(o._id)+':'+id;
  const rows=movements.filter(m=>m.mutationId===key);
  return rows.length===1&&String(rows[0].productId)===id&&rows[0].quantityChange===-qty&&rows[0].reason==='sale'&&String(rows[0].adjustedBy)===String(o.userId);
 });
 const paymentRows=payments.filter(p=>String(p.orderId)===String(o._id));
 const p=paymentRows[0];
 const paymentMatched=paymentRows.length===1&&p?.paymentMethod==='cash'&&p.status==='completed'&&Number.isFinite(o.total)&&o.total!>0&&p.amount===o.total&&String(p.cashierId)===String(o.userId)&&String(p.branchId??'')===String(o.branchId??'');
 const created=o.createdAt instanceof Date&&Number.isFinite(+o.createdAt)&&o.createdAt<=now?o.createdAt:null;
 return {orderId:String(o._id),orderNumber:o.orderNumber??'Unknown order',currency:o.currency??null,recordedTotal:Number.isFinite(o.total)&&o.total!>0?o.total!:null,createdAt:created?.toISOString()??null,ageMinutes:created?Math.floor((+now-+created)/60000):null,state:o.cashOutboxCompletion==='review'?'review':'recording',stockEvidence:valid&&stock.length>0&&stock.every(Boolean)?'matched':'review',expectedStockLines:quantities.size,matchedStockLines:stock.filter(Boolean).length,paymentEvidence:paymentMatched?'matched':'review',reason:o.cashOutboxReviewReason==='stock_reconciliation_required'?'Stock reconciliation required':o.cashOutboxReviewReason==='payment_projection_required'?'Payment reconciliation required':'Completion not confirmed'};
}
export function summarizeCashReview(rows:ReturnType<typeof cashReviewEvidence>[],limited:boolean,now:Date):CashReviewSummary{
 return {count:rows.length,limited,olderThanHour:rows.filter(r=>r.ageMinutes!==null&&r.ageMinutes>=60).length,stockReview:rows.filter(r=>r.stockEvidence!=='matched').length,paymentReview:rows.filter(r=>r.paymentEvidence!=='matched').length,asOf:now.toISOString()};
}
