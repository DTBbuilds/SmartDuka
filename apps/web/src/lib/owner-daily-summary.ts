export type OwnerDailySummary={date:string;timezone:string;asOf:string;branchId:string|null;currency:string|null;completedOrders:number;pendingOrders:number;billed:number|null;collected:number|null;outstanding:number|null;refunds:number|null};
export function parseOwnerDailySummary(value:unknown,branchId?:string):OwnerDailySummary{
 if(!value||typeof value!=='object')throw new Error('Invalid summary');
 const x=value as Record<string,unknown>;
 const amount=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
 if(typeof x.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x.date)||typeof x.timezone!=='string'||typeof x.asOf!=='string'||!Number.isFinite(Date.parse(x.asOf))||x.branchId!==(branchId??null)||!Number.isSafeInteger(x.completedOrders)||!Number.isSafeInteger(x.pendingOrders)||!amount(x.completedOrders)||!amount(x.pendingOrders))throw new Error('Invalid summary');
 const money=[x.billed,x.collected,x.outstanding,x.refunds];
 if(x.currency===null?money.some(v=>v!==null):typeof x.currency!=='string'||!(/^[A-Z]{3}$/.test(x.currency))||!money.every(amount))throw new Error('Invalid monetary summary');
 return x as unknown as OwnerDailySummary;
}
