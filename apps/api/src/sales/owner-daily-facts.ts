import {isPochiOrder,completedPochiEvidence} from './pochi-report-evidence';
import { CURRENCIES } from '../common/currency';
type Sale = { status?: string; currency?: string; total?: number; pochiReceiptKey?:string;pochiCompletion?:string;paymentStatus?:string;payments?: {status?:string;amount?:number;method?:string;reference?:string;pochiVerification?:string}[]; refunds?: {status?:string;amount?:number}[] };
const validAmount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
export function ownerDailyFacts(orders: Sale[], configuredCurrency?: string) {
  const counts = { completedOrders: orders.filter(o=>o.status==='completed').length, pendingOrders: orders.filter(o=>o.status==='pending').length };
  const unavailable = { ...counts, currency:null, billed:null, collected:null, outstanding:null, refunds:null };
  const currencies = new Set(orders.map(o=>o.currency));
  const currency = orders.length===0 ? configuredCurrency : currencies.size===1 ? orders[0].currency : undefined;
  if (!currency || !Object.prototype.hasOwnProperty.call(CURRENCIES,currency)) return unavailable;
  // Checkout snapshots use major-unit amounts, including historical fractions.
  const minor = (v:number)=>Math.round(v*100);
  let billed=0,collected=0,outstanding=0,refunds=0;
  for(const order of orders){
    if(isPochiOrder(order)&&!completedPochiEvidence(order))return unavailable;
    if(!validAmount(order.total)||!Array.isArray(order.payments))return unavailable;
    const settled=order.payments.filter(p=>p.status==='completed');
    const returned=(order.refunds??[]).filter(r=>r.status==='completed');
    if(settled.some(p=>!validAmount(p.amount))||returned.some(r=>!validAmount(r.amount)))return unavailable;
    const paid=settled.reduce((sum,p)=>sum+minor(p.amount!),0);
    collected+=paid;
    refunds+=returned.reduce((sum,r)=>sum+minor(r.amount!),0);
    if(order.status==='completed'){
      billed+=minor(order.total);
      outstanding+=Math.max(0,minor(order.total)-paid);
    }
  }
  if(![billed,collected,outstanding,refunds].every(Number.isSafeInteger))return unavailable;
  return {...counts,currency,billed:billed/100,collected:collected/100,outstanding:outstanding/100,refunds:refunds/100};
}
