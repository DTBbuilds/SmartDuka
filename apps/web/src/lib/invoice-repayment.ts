import { CURRENCIES } from './currency';

export type RepayableInvoice = {id:string; number:string; customer:string; currency:string|null; balance:number|null; repaymentEligible?:boolean};
export type RepaymentDraft = {invoiceId:string;requestId:string;currency:string;amount:number;method:'cash'};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const objectId=/^[a-f0-9]{24}$/i;

function minor(value:unknown,currency:string):number|null {
  if(!Object.prototype.hasOwnProperty.call(CURRENCIES,currency)||typeof value!=='number'||!Number.isFinite(value)||value<0)return null;
  const scale=10**CURRENCIES[currency].decimals;
  const n=Math.round(value*scale);
  return Number.isSafeInteger(n)&&Math.abs(value-n/scale)<=1e-9?n:null;
}
export function makeRepayment(row:RepayableInvoice,raw:string,requestId:string):RepaymentDraft {
  const c=row.currency;
  if(row.repaymentEligible!==true||!c||!Object.prototype.hasOwnProperty.call(CURRENCIES,c)||!objectId.test(row.id)||!uuid.test(requestId))throw new Error('Invoice is not eligible.');
  const input=raw.trim();
  if(!/^\d{1,12}(?:\.\d{1,3})?$/.test(input)||(input.split('.')[1]??'').length>CURRENCIES[c].decimals)throw new Error('Enter a valid amount in the invoice currency.');
  const amount=Number(input),value=minor(amount,c),due=minor(row.balance,c);
  if(value===null||value<=0||due===null||value>due)throw new Error('Amount must be positive and no more than the outstanding balance.');
  return {invoiceId:row.id,requestId:requestId.toLowerCase(),currency:c,amount,method:'cash'};
}
export function restoreRepayment(raw:string):RepaymentDraft {
  const d=JSON.parse(raw);
  if(!d||typeof d.invoiceId!=='string'||!objectId.test(d.invoiceId)||typeof d.requestId!=='string'||!uuid.test(d.requestId)||typeof d.currency!=='string'||d.method!=='cash'||!(typeof d.amount==='number'&&d.amount>0)||minor(d.amount,d.currency)===null)throw new Error('Saved repayment needs review.');
  return {invoiceId:d.invoiceId,requestId:d.requestId.toLowerCase(),currency:d.currency,amount:d.amount,method:'cash'};
}
export function confirmedRepayment(response:unknown,draft:RepaymentDraft,shopId:string,actor:string):boolean {
  if(!response||typeof response!=='object')return false;
  const r=response as Record<string,unknown>;
  if(r._id!==draft.invoiceId||r.shopId!==shopId||r.currency!==draft.currency||!Array.isArray(r.payments))return false;
  const matching=r.payments.filter(p=>p&&p.paymentId===draft.requestId);
  return matching.length===1&&matching[0].recordedBy===actor&&matching[0].method==='cash'&&matching[0].approvalStatus==='auto_approved'&&minor(matching[0].amount,draft.currency)===minor(draft.amount,draft.currency);
}
