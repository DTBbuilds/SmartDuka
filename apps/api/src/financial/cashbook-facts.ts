import { CURRENCIES } from '../common/currency';
import { invoiceMinor } from '../sales/invoice-repayment-facts';
export type CashbookSource='pos'|'repayment'|'expense'|'refund';
export type CashbookEntry={id:string;source:CashbookSource;date:string;description:string;method:string;currency:string|null;minorAmount:number|null;status:'recorded'|'corrected'|'review'};
type Movement={id:string;source:CashbookSource;date:Date;description:string;method:string;currency?:string|null;amount?:number;minorAmount?:number;corrected?:boolean;review?:boolean};
export function inRange(date:unknown,start:Date,end:Date):date is Date{
 return date instanceof Date&&Number.isFinite(date.getTime())&&date>=start&&date<end;
}
export function cashbookEntry(x:Movement):CashbookEntry{
 const currency=x.currency&&Object.prototype.hasOwnProperty.call(CURRENCIES,x.currency)?x.currency:null;
 const minor=currency?(x.minorAmount!==undefined?(Number.isSafeInteger(x.minorAmount)&&x.minorAmount>0?x.minorAmount:null):invoiceMinor(x.amount,currency)):null;
 return {id:x.id,source:x.source,date:x.date.toISOString(),description:x.description,method:x.method,currency,minorAmount:minor!==null&&minor>0?minor:null,status:x.corrected?'corrected':x.review||minor===null||minor<=0?'review':'recorded'};
}
// Source subtotals are record sums, not an assertion of actual cash on hand.
// Never combine currencies, corrected entries, or an incomplete source.
export function sourceTotals(rows:CashbookEntry[],limited:boolean){
 if(limited||rows.some(r=>r.status==='review'))return null;
 const result:Record<string,number>={};
 for(const r of rows){
   if(r.status==='corrected')continue;
   if(!r.currency||r.minorAmount===null)return null;
   const next=(result[r.currency]??0)+r.minorAmount;
   if(!Number.isSafeInteger(next))return null;
   result[r.currency]=next;
 }
 return result;
}
