import { CURRENCIES } from '../common/currency';

export function invoiceMinor(value:unknown,currency:unknown):number|null{
 if(typeof currency!=='string'||!Object.prototype.hasOwnProperty.call(CURRENCIES,currency)||typeof value!=='number'||!Number.isFinite(value)||value<0)return null;
 const scale=10**CURRENCIES[currency].decimals;
 const minor=Math.round(value*scale);
 // Accommodate IEEE-754 representation noise, not additional precision.
 return Number.isSafeInteger(minor)&&Math.abs(value-minor/scale)<=1e-9?minor:null;
}
type InvoiceEvidence={type?:string;orderId?:unknown;currencySource?:string;currency?:string;status?:string;paymentStatus?:string;repaymentRevision?:number;total?:number;amountPaid?:number;amountDue?:number;payments?:{amount?:number;approvalStatus?:string;paymentId?:string}[]};
export function invoiceCashBalance(invoice:InvoiceEvidence){
 if(invoice.type!=='sale'||invoice.orderId||invoice.currencySource!=='shop_at_creation'||!['sent','viewed','overdue'].includes(invoice.status??'')||!['unpaid','partial','overdue'].includes(invoice.paymentStatus??'')||!Number.isSafeInteger(invoice.repaymentRevision)||invoice.repaymentRevision!<0||!Array.isArray(invoice.payments))return null;
 const total=invoiceMinor(invoice.total,invoice.currency),paid=invoiceMinor(invoice.amountPaid,invoice.currency),due=invoiceMinor(invoice.amountDue,invoice.currency);
 if(total===null||paid===null||due===null||due<=0||total!==paid+due)return null;
 if((invoice.paymentStatus==='unpaid'&&paid!==0)||(invoice.paymentStatus==='partial'&&paid===0))return null;
 let sum=0;const ids=new Set<string>();
 for(const p of invoice.payments){
   const value=invoiceMinor(p.amount,invoice.currency);
   if(value===null||value<=0||!p.paymentId||ids.has(p.paymentId)||!['approved','auto_approved','rejected'].includes(p.approvalStatus??''))return null;
   ids.add(p.paymentId);
   if(p.approvalStatus!=='rejected')sum+=value;
 }
 if(!Number.isSafeInteger(sum)||sum!==paid)return null;
 return {total,paid,due};
}
