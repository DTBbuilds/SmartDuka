import { invoiceMinor } from '../sales/invoice-repayment-facts';
type Sale={currency?:string;total?:number;tax?:number;paymentStatus?:string;payments?:{amount?:number;status?:string}[];items?:{cost?:number;quantity?:number}[];refunds?:unknown[];refundAmount?:number;refundStatus?:string;discounts?:unknown[];discountAmount?:number;tipAmount?:number;voidOperation?:unknown};
type Expense={currency?:string;minorAmount?:number;status?:string};
const add=(a:number,b:number)=>{const n=a+b;return Number.isSafeInteger(n)?n:null;};
export function saleEvidence(row:Sale){
 const currency=row.currency;
 const total=invoiceMinor(row.total,currency),tax=invoiceMinor(row.tax,currency);
 if(total===null||tax===null||tax>total||!currency)return {reason:'invalid_money' as const};
 // This first slice has no tax/COGS reversal authority. Withhold rather
 // than subtract a refund from revenue alone or double subtract discounts.
 if(row.voidOperation||row.refunds?.length||(row.refundAmount??0)!==0||(row.refundStatus&&row.refundStatus!=='not_refunded')||row.discounts?.length||(row.discountAmount??0)!==0||(row.tipAmount??0)!==0)return {reason:'adjustment_review' as const};
 if(row.paymentStatus!=='paid'||!Array.isArray(row.payments)||row.payments.some(p=>p.status!=='completed'))return {reason:'payment_review' as const};
 let paid=0;
 for(const p of row.payments){const v=invoiceMinor(p.amount,currency);if(v===null)return {reason:'payment_review' as const};const n=add(paid,v);if(n===null)return {reason:'payment_review' as const};paid=n;}
 if(paid!==total)return {reason:'payment_review' as const};
 if(!Array.isArray(row.items)||!row.items.length)return {reason:'cost_review' as const};
 let cost=0;
 for(const item of row.items){
  // Historical zero was also the default for an unknown cost.
  if(typeof item.cost!=='number'||!Number.isFinite(item.cost)||item.cost<=0||typeof item.quantity!=='number'||!Number.isFinite(item.quantity)||item.quantity<=0)return {reason:'cost_review' as const};
  const v=invoiceMinor(item.cost*item.quantity,currency);
  if(v===null||v<=0)return {reason:'cost_review' as const};
  const n=add(cost,v);if(n===null)return {reason:'cost_review' as const};cost=n;
 }
 return {reason:null,currency,revenue:total-tax,cost,gross:total-tax-cost};
}
export function profitabilityFacts(sales:Sale[],expenses:Expense[],saleLimited:boolean,expenseLimited:boolean){
 const issues={invalid_money:0,adjustment_review:0,payment_review:0,cost_review:0};
 const groups:Record<string,{revenue:number;cost:number;gross:number;orders:number}>={};
 let eligible=0,overflow=false;
 for(const sale of sales){
  const fact=saleEvidence(sale);
  if(fact.reason){issues[fact.reason]++;continue;}
  eligible++;
  const g=groups[fact.currency]??{revenue:0,cost:0,gross:0,orders:0};
  const revenue=add(g.revenue,fact.revenue),cost=add(g.cost,fact.cost),gross=add(g.gross,fact.gross);
  if(revenue===null||cost===null||gross===null){overflow=true;continue;}
  groups[fact.currency]={revenue,cost,gross,orders:g.orders+1};
 }
 const expensesByCurrency:Record<string,number>={};
 let expenseUnknown=false;
 for(const expense of expenses){
  if(expense.status==='voided')continue;
  const c=expense.currency;
  if(expense.status!=='recorded'||!c||invoiceMinor(0,c)===null||!Number.isSafeInteger(expense.minorAmount)||expense.minorAmount!<=0){expenseUnknown=true;continue;}
  const n=add(expensesByCurrency[c]??0,expense.minorAmount!);
  if(n===null){expenseUnknown=true;continue;}expensesByCurrency[c]=n;
 }
 const complete=!saleLimited&&!overflow&&eligible===sales.length;
 return {saleRecords:sales.length,eligible,issues,saleLimited,expenseLimited,overflow,cohortGross:complete?groups:null,recordedExpenses:expenseLimited||expenseUnknown?null:expensesByCurrency};
}
