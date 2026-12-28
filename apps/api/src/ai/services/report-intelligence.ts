import { addCalendarDays,localYmd,shopDayRangeUtc } from '../../common/shop-business-day';
import { invoiceMinor } from '../../sales/invoice-repayment-facts';
import { CURRENCIES } from '../../common/currency';
import type { ReportMetrics } from '../../reports/report-renderer.service';

type Frequency='daily'|'weekly'|'monthly';
export type Window={start:Date;end:Date;days:number};
type Sale={createdAt?:Date;currency?:string;total?:number;tax?:number;voidOperation?:unknown};
type Period={days:number;orders:number;billedRevenue:number};
export type Comparison={status:'supported'|'limited';reason:string|null;periods:Period[];previous:Period|null;baselineDailyRevenue:number|null;baselinePeriods:number;changePercent:number|null};
export type InventorySignals={stockouts:number|null;lowStock:number|null;stockLimited:boolean;expiry:number|null;expiryLimited:boolean;noSales:number|null;coverageRisk:number|null;demandLimited:boolean;writeoffs:number|null;lossLimited:boolean;costUnknown:boolean|null};
export type ReviewAction={id:string;priority:'high'|'review'|'opportunity';title:string;evidence:string;action:string;path:string};
export type ReportIntelligence={comparison:Comparison;actions:ReviewAction[];limitations:string[]};
const dayCount=(a:string,b:string)=>(Date.parse(b+'T00:00:00Z')-Date.parse(a+'T00:00:00Z'))/86400000;
const monthShift=(ymd:string,n:number)=>{const d=new Date(ymd.slice(0,7)+'-01T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+n);return d.toISOString().slice(0,10);};
export function comparisonWindows(start:Date,end:Date,timezone:string,frequency:Frequency,now:Date):Window[]|null{
 if(![start,end,now].every(d=>Number.isFinite(d.getTime()))||end<=start||end>now)return null;
 const a=localYmd(start,timezone),b=localYmd(end,timezone),days=dayCount(a,b);
 if(+shopDayRangeUtc(a,timezone).start!==+start||+shopDayRangeUtc(b,timezone).start!==+end)return null;
 if((frequency==='daily'&&days!==1)||(frequency==='weekly'&&days!==7)||(frequency==='monthly'&&(a.slice(8)!=='01'||monthShift(a,1)!==b)))return null;
 const windows:Window[]=[{start,end,days}];
 for(let n=1;n<=4;n++){
  // Daily: same weekday in each of the previous four weeks. Weekly: preceding complete seven-day windows. Monthly: preceding calendar months.
  const s=frequency==='monthly'?monthShift(a,-n):addCalendarDays(a,-7*n);
  const e=frequency==='monthly'?monthShift(a,1-n):addCalendarDays(s,days);
  windows.push({start:shopDayRangeUtc(s,timezone).start,end:shopDayRangeUtc(e,timezone).start,days:dayCount(s,e)});
 }
 return windows;
}
export const unavailableComparison=(reason:string):Comparison=>({status:'limited',reason,periods:[],previous:null,baselineDailyRevenue:null,baselinePeriods:0,changePercent:null});
export function compareSales(windows:Window[],sales:Sale[],currency:string|undefined,currentOrders:number,currentRevenue:number,limited:boolean):Comparison{
 if(limited||windows.length!==5||!currency||!Object.prototype.hasOwnProperty.call(CURRENCIES,currency))return unavailableComparison('Historical records are incomplete or currency is unsupported.');
 const scale=10**CURRENCIES[currency].decimals;
 const sums=windows.map(w=>({days:w.days,orders:0,minor:0}));
 for(const sale of sales){
  const i=windows.findIndex(w=>sale.createdAt instanceof Date&&sale.createdAt>=w.start&&sale.createdAt<w.end);
  if(i<0)continue;
  const total=invoiceMinor(sale.total,currency),tax=invoiceMinor(sale.tax,currency);
  if(sale.currency!==currency||sale.voidOperation||total===null||tax===null||tax>total)return unavailableComparison('Historical currency, sale totals or adjustments require review.');
  const s=sums[i];
  if(!Number.isSafeInteger(s.minor+total))return unavailableComparison('Historical sales exceed supported precision.');
  s.minor+=total;s.orders++;
 }
 if(sums[0].orders!==currentOrders||sums[0].minor!==invoiceMinor(currentRevenue,currency))return unavailableComparison('Historical sales scope does not reconcile with the digest.');
 const periods=sums.map(s=>({days:s.days,orders:s.orders,billedRevenue:s.minor/scale}));
 const active=periods.slice(1).filter(s=>s.orders>0&&s.billedRevenue>0);
 if(active.length<3)return {...unavailableComparison('Fewer than three prior comparable periods have positive recorded sales.'),periods,baselinePeriods:active.length};
 const rates=active.map(s=>s.billedRevenue/s.days).sort((a,b)=>a-b);
 const m=Math.floor(rates.length/2),median=rates.length%2?rates[m]:(rates[m-1]+rates[m])/2;
 const change=(periods[0].billedRevenue/periods[0].days-median)/median*100;
 if(!Number.isFinite(change))return unavailableComparison('Historical comparison exceeds supported precision.');
 return {status:'supported',reason:null,periods,previous:periods[1],baselineDailyRevenue:median,baselinePeriods:active.length,changePercent:Math.round(change*10)/10};
}
export function analyseDigest(m:ReportMetrics,comparison:Comparison):ReportIntelligence{
 const actions:ReviewAction[]=[],limitations:string[]=[];
 const add=(id:string,priority:ReviewAction['priority'],title:string,evidence:string,action:string,path:string)=>actions.push({id,priority,title,evidence,action,path});
 const f=m.financialEvidence,s=m.inventoryDigest?.signals;
 const money=(n:number)=>m.currency+' '+n.toFixed(CURRENCIES[m.currency??'']?.decimals??2);
 const n=(v:number|null|undefined)=>typeof v==='number'&&Number.isFinite(v)&&v>0;
 if(f?.grossProfit!=null&&f.grossProfit<0)add('negative-gross','high','Review negative recorded gross profit',money(f.grossProfit)+' gross profit on the validated sale cohort.','Review recorded sale prices, costs and supporting transactions.','/admin/analytics/profit');
 else if(m.orders>0&&f?.grossProfit==null)add('profit-evidence','review','Complete profitability evidence',f?.reason??'Financial evidence unavailable.','Review missing costs, adjustments and payment records.','/admin/analytics/profit');
 if(n(m.cashOutboxReviewCount))add('cash-period-review','high','Review incomplete cash sales',m.cashOutboxReviewCount+' cash outbox records in this reporting period require reconciliation; they are excluded from completed sales.','Review the original sale and cash receipt evidence. Do not collect payment again.','/admin/cashbook');
 const backlog=m.cashReviewBacklog;
 if(backlog&&n(backlog.count))add('cash-backlog','high','Review outstanding synchronisation cases',(backlog.limited?'At least ':'')+backlog.count+' server-recorded cases remain open as of '+backlog.asOf+'; '+backlog.olderThanHour+' observed cases are at least one hour old. Stock evidence requires review on '+backlog.stockReview+' and payment evidence on '+backlog.paymentReview+' reviewed records.','Open the cashbook, reconcile physical stock and recorded payments with the original sale. Missing audit evidence does not prove a missing deduction.','/admin/cashbook');
 if(backlog===null||backlog?.limited)limitations.push('Cash outbox review coverage is unavailable or bounded. Device-only unsynchronised sales cannot be observed by the server.');
 if(n(m.pochiReviewCount))add('pochi-review','high','Reconcile incomplete Pochi sales',m.pochiReviewCount+' Pochi sale records in the report period require reconciliation and are excluded from completed sales totals.','Review the existing order, stock movement and merchant receipt evidence. Do not record another sale for the same payment.','/admin/cashbook');
 if(n(m.outstanding))add('payment-gap','review','Reconcile recorded payment difference',money(m.outstanding)+' billed less recorded payments on the sale cohort. This is not confirmed customer debt.','Review payments and customer balances before taking action.','/admin/customer-balances');
 if(m.outstanding<0)add('overpayment','high','Review excess recorded payments',money(Math.abs(m.outstanding))+' recorded payments above billed sales.','Reconcile payments before making corrections.','/admin/dashboard');
 if(n(s?.expiry))add('expiry','high','Review expiry records',(s!.expiryLimited?'At least ':'')+s!.expiry+' returned records have a date passed or within 7 days.','Verify physical labels and quantities. No disposal is authorised.','/admin/inventory-risk');
 if(n(s?.stockouts))add('stockouts','high','Review stockouts',(s!.stockLimited?'At least ':'')+s!.stockouts+' returned out-of-stock records.','Check physical stock and pending supplier orders before replenishing.','/admin/replenishment');
 else if(n(s?.lowStock))add('low-stock','review','Review low stock',(s!.stockLimited?'At least ':'')+s!.lowStock+' returned low-stock / reorder records.','Check stock and pending purchases before ordering.','/admin/replenishment');
 if(n(s?.coverageRisk))add('coverage','review','Review stock coverage',(s!.demandLimited?'At least ':'')+s!.coverageRisk+' reviewed products have indicative coverage below recorded lead time.','Review supplier lead times and stock; historical rates are not forecasts.','/admin/replenishment');
 if(n(s?.writeoffs))add('losses','review','Review recorded write-offs',(s!.lossLimited?'At least ':'')+s!.writeoffs+' recent write-off records.','Inspect causes and recorded cost; reconcile before accounting for losses.','/admin/inventory-risk/write-offs');
 if(n(s?.noSales))add('slow-stock','opportunity','Review stock without observed sales',(s!.demandLimited?'At least ':'')+s!.noSales+' in-stock records with no observed sales over the last 30 completed local days.','Review product availability and purchasing before increasing stock.','/admin/replenishment');
 if(s?.costUnknown===true)add('stock-cost','review','Complete stock cost evidence','Current catalogue cost coverage is incomplete.','Review missing costs, quantities and branch scope.','/admin/inventory-risk');
 if(comparison.status==='supported'&&comparison.changePercent!==null&&Math.abs(comparison.changePercent)>=30){
  const change=comparison.changePercent;
  add('sales-shift',change<0?'review':'opportunity',change<0?'Review lower recorded sales rate':'Review higher recorded sales rate',Math.abs(change).toFixed(1)+'% '+(change<0?'below':'above')+' median daily billed sales rate across '+comparison.baselinePeriods+' prior active comparable periods.','Review trading hours, sales records, availability and context. This is a descriptive change, not proof of a cause or statistical anomaly.','/admin/reports');
 }
 if(m.orders===0)add('no-sales','review','Check trading and records','No completed orders recorded in this report period.','Check whether the shop traded and whether transactions were recorded.','/admin/reports');
 if(f?.movements.some(x=>x.status!=='complete'))limitations.push('One or more period payment, repayment, refund or expense sources require review; no cash balance is inferred.');
 if(!s||s.stockLimited||s.expiryLimited||s.demandLimited||s.lossLimited||[s.stockouts,s.expiry,s.noSales,s.writeoffs].some(v=>v===null))limitations.push('Inventory intelligence covers only supported reviewed records, not a guaranteed full catalogue.');
 if(comparison.reason)limitations.push(comparison.reason);
 const order={high:0,review:1,opportunity:2};
 actions.sort((a,b)=>order[a.priority]-order[b.priority]||a.id.localeCompare(b.id));
 return {comparison,actions,limitations};
}
