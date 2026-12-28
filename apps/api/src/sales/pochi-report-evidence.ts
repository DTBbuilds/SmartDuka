export const POCHI_METHOD='pochi_la_biashara';
type Payment={method?:string;reference?:string;amount?:number;status?:string;pochiVerification?:string};
type Order={pochiReceiptKey?:string;pochiCompletion?:string;currency?:string;status?:string;paymentStatus?:string;total?:number;payments?:Payment[]};
export function isPochiOrder(o:Order):boolean{return !!o.pochiReceiptKey||(o.payments??[]).some(p=>p.method===POCHI_METHOD);}
export function completedPochiEvidence(o:Order):boolean{
 const p=o.payments?.[0];
 return o.pochiCompletion==='complete'&&o.status==='completed'&&o.paymentStatus==='paid'&&o.currency==='KES'&&typeof o.total==='number'&&Number.isFinite(o.total)&&o.total>0&&o.payments?.length===1&&p?.method===POCHI_METHOD&&p.status==='completed'&&p.pochiVerification==='merchant_confirmed'&&typeof o.pochiReceiptKey==='string'&&/^[A-Z0-9]{5,40}$/.test(o.pochiReceiptKey)&&p.reference===o.pochiReceiptKey&&p.amount===o.total;
}
export function matchesPochiProjection(o:Order|undefined,p:{referenceNumber?:string;pochiReceiptKey?:string;pochiVerification?:string;amount?:number}):boolean{return !!o&&completedPochiEvidence(o)&&p.pochiVerification==='merchant_confirmed'&&p.referenceNumber===o.pochiReceiptKey&&p.pochiReceiptKey===o.pochiReceiptKey&&p.amount===o.total;}
export const paymentLabel=(method:string)=>method===POCHI_METHOD?'Pochi la Biashara (merchant-confirmed)':method.replace(/_/g,' ');
