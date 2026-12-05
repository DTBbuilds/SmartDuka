import { CURRENCIES } from '../common/currency';
import { invoiceCashBalance } from '../sales/invoice-repayment-facts';

type Payment = { paymentId?:string; amount?:number; status?:string; approvalStatus?:string; date?:Date; method?:string };
type RecordLike = { _id:unknown; type?:string; orderId?:unknown; repaymentRevision?:number; currencySource?:string; invoiceNumber?:string; orderNumber?:string; customerName?:string; currency?:string; total?:number; amountPaid?:number; amountDue?:number; payments?:Payment[]; dueDate?:Date; status?:string; paymentStatus?:string; refunds?:{status?:string}[] };
const amount = (v:unknown):v is number => typeof v==='number' && Number.isFinite(v) && v>=0;
const round = (n:number)=>Math.round((n+Number.EPSILON)*100)/100;
const currencyValid = (v:unknown):v is string=>typeof v==='string'&&Object.prototype.hasOwnProperty.call(CURRENCIES,v);
const validDate=(value:unknown)=>value instanceof Date&&Number.isFinite(value.getTime())?value.toISOString():null;
function paymentHistory(payments:Payment[],kind:'invoice'|'order'){
 return payments.slice(0,50).map(p=>({
   amount:amount(p.amount)?p.amount:null,
   method:typeof p.method==='string'?p.method:'unknown',
   status:(kind==='invoice'?p.approvalStatus:p.status)??'unknown',
   date:validDate(p.date),
 }));
}
export function reviewBalance(row:RecordLike,kind:'invoice'|'order',shopCurrency?:string){
 const payments=Array.isArray(row.payments)?row.payments:[];
 const recorded=payments.filter(p=>kind==='invoice'?['approved','auto_approved'].includes(p.approvalStatus??''):p.status==='completed');
 const knownStates=kind==='invoice'?['approved','auto_approved','pending','rejected']:['completed','pending','failed','reversed'];
 const evidenceValid=Array.isArray(row.payments)&&payments.every(p=>amount(p.amount)&&knownStates.includes((kind==='invoice'?p.approvalStatus:p.status)??''));
 const currency=currencyValid(row.currency)?row.currency:null;
 const paid=evidenceValid?round(recorded.reduce((sum,p)=>sum+p.amount!,0)):null;
 const total=amount(row.total)?round(row.total):null;
 const difference=total!==null&&paid!==null?round(total-paid):null;
 const balance=difference!==null&&difference>=0?difference:null;
 const flags:string[]=[];
 if(!currency)flags.push('currency_missing');
 // Legacy invoice creation has historically defaulted the currency. Even a
 // matching snapshot is a recorded amount, not independently verified cash.
 if(kind==='invoice'&&currency!==shopCurrency)flags.push('invoice_currency_review');
 if(kind==='invoice'&&row.currencySource!=='shop_at_creation')flags.push('invoice_currency_provenance');
 if(!evidenceValid||total===null||paid===null||!Number.isSafeInteger(Math.round((paid??0)*100))||!Number.isSafeInteger(Math.round((total??0)*100)))flags.push('invalid_payment_evidence');
 if(difference!==null&&difference<0)flags.push('overpayment_review');
 if(kind==='invoice'&&(paid===null||balance===null||!amount(row.amountPaid)||!amount(row.amountDue)||round(row.amountPaid)!==paid||round(row.amountDue)!==balance))flags.push('invoice_balance_mismatch');
 if(kind==='order'&&row.status==='pending')flags.push('pending_order_not_credit');
 if(kind==='order'&&row.refunds?.some(r=>r.status==='completed'||r.status==='manual_required'))flags.push('refund_review');
 if(kind==='order'&&row.status==='completed'&&((row.paymentStatus==='paid'&&balance!==0)||(row.paymentStatus!=='paid'&&balance===0)))flags.push('order_status_review');
 const safe=currency!==null&&flags.length===0&&balance!==null;
 const cashEvidence=kind==='invoice'&&safe&&currency===shopCurrency?invoiceCashBalance(row):null;
 return {canRecordCash:!!cashEvidence,id:String(row._id),number:row.invoiceNumber??row.orderNumber??'Unknown',customer:row.customerName?.trim()||'Unnamed customer',currency,total,recordedPaid:paid,balance:safe?balance:null,recordedDue:kind==='invoice'&&amount(row.amountDue)?round(row.amountDue):null,status:row.status??'unknown',paymentStatus:row.paymentStatus??'unknown',dueDate:validDate(row.dueDate),flags,history:paymentHistory(payments,kind),historyTruncated:payments.length>50};
}
