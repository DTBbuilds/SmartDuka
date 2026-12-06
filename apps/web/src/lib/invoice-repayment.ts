import { CURRENCIES } from './currency';
export type CashRepaymentDraft={invoiceId:string;requestId:string;currency:string;amount:number;method:'cash'};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const oid=/^[a-f0-9]{24}$/i;
export function cashMinor(amount:unknown,currency:string):number|null{
 if(!Object.prototype.hasOwnProperty.call(CURRENCIES,currency)||typeof amount!=='number'||!Number.isFinite(amount)||amount<=0)return null;
 const scale=10**CURRENCIES[currency].decimals,minor=Math.round(amount*scale);
 return Number.isSafeInteger(minor)&&minor>0&&Math.abs(amount-minor/scale)<=1e-9?minor:null;
}
export function makeCashDraft(invoiceId:string,requestId:string,currency:string,amount:string,balance:number):CashRepaymentDraft{
 if(!/^\d{1,12}(?:\.\d{1,3})?$/.test(amount)||!oid.test(invoiceId)||!uuid.test(requestId))throw new Error('Invalid repayment details');
 const value=Number(amount),minor=cashMinor(value,currency),due=cashMinor(balance,currency);
 if(minor===null||due===null||minor>due)throw new Error('Enter a positive amount within the recorded balance and currency precision');
 return {invoiceId,requestId,currency,amount:value,method:'cash'};
}
export function readCashDraft(raw:string):CashRepaymentDraft{
 const x=JSON.parse(raw);
 if(!x||typeof x.invoiceId!=='string'||!oid.test(x.invoiceId)||typeof x.requestId!=='string'||!uuid.test(x.requestId)||typeof x.currency!=='string'||x.method!=='cash'||cashMinor(x.amount,x.currency)===null)throw new Error('Invalid saved repayment');
 return {invoiceId:x.invoiceId,requestId:x.requestId,currency:x.currency,amount:x.amount,method:'cash'};
}
export function confirmedCashDraft(value:unknown,draft:CashRepaymentDraft,actor:string,shopId:string):boolean{
 if(!value||typeof value!=='object'||!oid.test(shopId))return false;
 const x=value as Record<string,unknown>,minor=cashMinor(draft.amount,draft.currency);
 if(minor===null||x._id!==draft.invoiceId||x.shopId!==shopId||x.currency!==draft.currency||!Array.isArray(x.payments))return false;
 const matches=x.payments.filter(p=>p?.paymentId===draft.requestId);
 if(matches.length!==1)return false;
 const p=matches[0];
 return p.recordedBy===actor&&p.method==='cash'&&p.approvalStatus==='auto_approved'&&cashMinor(p.amount,draft.currency)===minor;
}
