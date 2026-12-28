'use client';
import {useEffect,useState,useRef} from 'react';
import {useParams} from 'next/navigation';
import Link from 'next/link';
import {AuthGuard} from '@/components/auth-guard';
import {useAuth} from '@/lib/auth-context';
import {config} from '@/lib/config';
import {formatMoney,CURRENCIES} from '@/lib/currency';

type Digest = {
 version:number;shopName:string;periodLabel:string;currency?:string;generatedAt:string;
 billedRevenue:number;collectedPayments:number;outstanding:number;tax:number;refunds:number;discounts:number;
 orders:number;itemsSold:number;averageOrderValue:number;
 profitability?:{costOfGoodsSold:number|null;grossProfit:number|null;grossMargin:number|null;costedLines:number;totalLines:number;reason:string|null};
 financialEvidence?:{currency:string|null;recordedExpenses:number|null;eligibleSales:number|null;saleRecords:number|null;movements:{source:string;status:string;totals:{currency:string;amount:number}[]}[]};
 intelligence?:{comparison:{status:string;reason:string|null;baselinePeriods:number;changePercent:number|null;periods?:{days:number;orders:number;billedRevenue:number}[]};actions:{id:string;priority:string;title:string;evidence:string;action:string;path:string}[];limitations:string[]};
 previousPeriod?:{billedRevenue:number;orders:number};
 paymentMethods:{method:string;amount:number}[];topProducts:{productName:string;quantity:number;revenue:number}[];
 lowStock:{name:string;stock:number;reorderPoint:number}[];inventoryNote?:string;inventoryDigest?:{asOf:string;rows:{label:string;value:string}[];reminders:string[]};insights:{kind:string;text:string}[];
};
type Snapshot={frequency:string;periodKey:string;periodStart:string;periodEnd:string;timezone:string;digest:Digest};
function DigestView(){
 const params=useParams<{id:string}>();const id=params.id;
 const {token,user,shop,isDemoMode}=useAuth();
 const shopId=user?.shopId;
 const allowed=!!token&&!!shopId&&!!shop&&user?.role==='admin'&&shop.id===shopId&&shop.status==='active'&&!isDemoMode;
 const [result,setResult]=useState<{shopId:string;id:string;data:Snapshot}|null>(null);
 const [error,setError]=useState(false);
 const [downloading,setDownloading]=useState(false),[downloadError,setDownloadError]=useState(false);
 const downloadController=useRef<AbortController|null>(null);
 useEffect(()=>{setDownloading(false);setDownloadError(false);return()=>downloadController.current?.abort();},[shopId,id,token]);
 const download=async()=>{
  if(!allowed||!id||downloading)return;
  const ctrl=new AbortController();downloadController.current=ctrl;setDownloading(true);setDownloadError(false);
  try{
   const r=await fetch(config.apiUrl+'/reports/digest/'+encodeURIComponent(id)+'/pdf',{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:ctrl.signal});
   if(!r.ok||!r.headers.get('content-type')?.includes('application/pdf'))throw Error();
   const blob=await r.blob();if(ctrl.signal.aborted)return;
   const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='smartduka-business-report.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch{if(!ctrl.signal.aborted)setDownloadError(true);}finally{if(!ctrl.signal.aborted)setDownloading(false);}
 };
 useEffect(()=>{
  setResult(null);setError(false);
  if(!allowed||!shopId||!id)return;
  const c=new AbortController();
  fetch(config.apiUrl+'/reports/digest/'+encodeURIComponent(id),{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:c.signal})
   .then(async r=>{if(!r.ok)throw Error();const x=await r.json();if(x?.digest?.version!==1)throw Error();return x as Snapshot;})
   .then(data=>{if(!c.signal.aborted)setResult({shopId,id,data});})
   .catch(()=>{if(!c.signal.aborted)setError(true);});
  return()=>c.abort();
 },[allowed,shopId,id,token]);
 const data=allowed&&result?.shopId===shopId&&result?.id===id?result.data:null;
 const d=data?.digest;
 const money=(n:number|null|undefined)=>typeof n==='number'&&Number.isFinite(n)&&d?.currency&&Object.prototype.hasOwnProperty.call(CURRENCIES,d.currency)?formatMoney(n,d.currency):'Unavailable';
 const tile=(name:string,value:string)=> <div key={name} className="min-w-0 rounded-xl border border-border bg-card p-4"><p className="text-xs text-muted-foreground">{name}</p><p className="mt-2 break-words text-xl font-bold">{value}</p></div>;
 return <main className="min-w-0 bg-background py-6"><div className="container max-w-4xl space-y-5">
  <Link href="/admin/reports" className="text-sm font-semibold text-primary">All reports</Link>
  <header><p className="text-xs font-semibold uppercase tracking-wider text-primary">SmartDuka business intelligence</p><h1 className="mt-1 text-2xl font-bold sm:text-3xl">Business report</h1>{d&&data&&<p className="text-sm text-muted-foreground mt-2">{d.shopName} · {d.periodLabel} · {data.timezone}</p>}</header>
  {!allowed?<p className="text-sm">An active shop administrator account is required.</p>:error?<p role="alert" className="text-sm">Report unavailable. Check that you are signed into the correct shop or return to Reports.</p>:!d?<p role="status" className="text-sm">Loading report…</p>:<>
   <div className="flex flex-wrap gap-2"><button type="button" onClick={download} disabled={downloading} className="min-h-11 rounded-xl bg-primary text-primary-foreground px-4 py-2 text-sm font-semibold disabled:opacity-50">{downloading?'Preparing PDF…':'Download report PDF'}</button><Link href="/admin/reports" className="min-h-11 rounded-xl border border-border px-4 py-3 text-sm font-semibold">Report archive</Link>{downloadError&&<p role="alert" className="w-full text-sm text-destructive">PDF could not be downloaded. Try again.</p>}</div>
   <p className="text-xs text-muted-foreground">Saved digest snapshot. Sales relate to orders created in the period; payment and refund records reflect the generation time. Inventory is a current review, not a historical closing balance. Generated {new Date(d.generatedAt).toLocaleString()}.</p>
   {d.intelligence?.comparison.status==='supported'&&d.intelligence.comparison.periods?.length===5&&<section className="rounded-2xl border border-border bg-card p-4 space-y-3"><h2 className="font-bold">Historical sales comparison</h2><p className="text-xs text-muted-foreground">Billed sales per local calendar day. Daily reports use the same weekday in prior weeks; weekly and monthly reports use prior complete periods.</p>{[...d.intelligence.comparison.periods].reverse().map((p,i,all)=>{const rate=p.days>0?p.billedRevenue/p.days:0;const max=Math.max(1,...all.map(x=>x.days>0?x.billedRevenue/x.days:0));return <div key={i} className="space-y-1"><div className="flex justify-between gap-2 text-sm"><span>{i===4?'Report period':'Prior '+(4-i)}</span><span className="font-semibold">{money(rate)}</span></div><div className="h-3 rounded-full bg-muted overflow-hidden" aria-hidden="true"><div className={'h-full rounded-full '+(i===4?'bg-primary':'bg-muted-foreground/50')} style={{width:Math.min(100,Math.max(0,rate/max*100))+'%'}}/></div></div>})}</section>}
   <section className="grid grid-cols-2 sm:grid-cols-3 gap-3">{tile('Billed sales',money(d.billedRevenue))}{tile('Payments recorded',money(d.collectedPayments))}{tile('Billed less collected',money(d.outstanding))}{tile('Gross profit',money(d.profitability?.grossProfit))}{tile('Gross margin',d.profitability?.grossMargin==null?'Unavailable':d.profitability.grossMargin.toFixed(1)+'%')}{tile('Cost of goods',money(d.profitability?.costOfGoodsSold))}{tile('Orders',String(d.orders))}{tile('Items sold',String(d.itemsSold))}{tile('Average order',money(d.averageOrderValue))}{tile('Refunds',money(d.refunds))}{tile('Tax recorded',money(d.tax))}{tile('Discounts',money(d.discounts))}</section>
   <p className="text-xs text-muted-foreground">{d.profitability?.reason?'Profit unavailable: '+d.profitability.reason+'.':'Gross profit excludes tax and operating expenses; it is not net profit.'}</p>
   {d.financialEvidence&&<section className="rounded-2xl border border-border bg-card p-4 space-y-3"><h2 className="font-bold">Financial evidence &amp; period movements</h2><p className="text-xs text-muted-foreground">These payment, repayment and refund records use their event dates. They are not the same as payments linked to orders created in the reporting period.</p>{tile('Recorded operating expenses',money(d.financialEvidence.recordedExpenses))}{tile('Net profit','Not established')}<p className="text-xs text-muted-foreground">Recorded expenses may not cover all business expenses. No complete net profit or cash balance is inferred.</p>{d.financialEvidence.movements.map(m=><div key={m.source} className="flex justify-between gap-2 text-sm"><span>{({pos:'POS payments',repayment:'Invoice repayments',refund:'Refunds',expense:'Expense movements'} as Record<string,string>)[m.source]??m.source}</span><span className="font-semibold">{m.status==='complete'?(m.totals.length?m.totals.map(t=>Object.prototype.hasOwnProperty.call(CURRENCIES,t.currency)?formatMoney(t.amount,t.currency):'Unavailable').join(' / '):'No recorded movements'):m.status==='review'?'Requires review':'Unavailable'}</span></div>)}</section>}
   <section className="rounded-2xl border border-border bg-card p-4 space-y-3"><h2 className="font-bold">Payments by method</h2>{d.paymentMethods.length===0?<p className="text-sm text-muted-foreground">No completed payment records.</p>:d.paymentMethods.map((p,i)=><div key={i} className="flex justify-between gap-2 text-sm"><span>{p.method==='pochi_la_biashara'?'Pochi la Biashara (merchant-confirmed)':p.method.replace(/_/g,' ')}</span><span className="font-semibold">{money(p.amount)}</span></div>)}</section>
   <section className="rounded-2xl border border-border bg-card p-4 space-y-3"><h2 className="font-bold">Best-selling products by revenue</h2>{d.topProducts.length===0?<p className="text-sm text-muted-foreground">No completed sales.</p>:d.topProducts.map((p,i)=><div key={i} className="flex justify-between gap-2 text-sm"><div className="min-w-0 break-words">{p.productName}<p className="text-xs text-muted-foreground">{p.quantity} sold</p></div><span className="font-semibold">{money(p.revenue)}</span></div>)}</section>
   <section className="rounded-2xl border border-border bg-card p-4 space-y-3"><h2 className="font-bold">Inventory attention</h2><p className="text-xs text-muted-foreground">{d.inventoryNote||'Stock review not recorded.'}</p>{d.lowStock.map((p,i)=><div key={i} className="flex justify-between gap-2 text-sm"><span>{p.name}</span><span className="font-semibold">{p.stock} left</span></div>)}<Link href="/admin/replenishment" className="text-sm font-semibold text-primary">Review replenishment</Link></section>
   {d.inventoryDigest&&<section className="rounded-2xl border border-border bg-card p-4 space-y-3"><h2 className="font-bold">Inventory intelligence</h2><p className="text-xs text-muted-foreground">Current review as of {new Date(d.inventoryDigest.asOf).toLocaleString()}. Not a historical closing inventory balance.</p>{d.inventoryDigest.rows.map((r,i)=><div key={i} className="flex flex-wrap justify-between gap-2 border-b border-border pb-2 text-sm"><span className="text-muted-foreground">{r.label}</span><span className="font-semibold break-words">{r.value}</span></div>)}{d.inventoryDigest.reminders.map((r,i)=><p key={i} className="text-sm">{r}</p>)}<Link href="/admin/inventory-risk" className="text-sm font-semibold text-primary">Review inventory risks</Link></section>}
   {d.intelligence&&<section className="rounded-2xl border border-border bg-card p-4 space-y-4"><div><p className="text-xs uppercase font-semibold text-primary">Hyper Engine</p><h2 className="font-bold text-lg">Priority review</h2></div><div className="rounded-xl border border-border p-3"><p className="text-sm font-semibold">Recorded sales rate</p>{d.intelligence.comparison.status==='supported'&&d.intelligence.comparison.changePercent!==null?<><p className="text-xl font-bold">{d.intelligence.comparison.changePercent>0?'+':''}{d.intelligence.comparison.changePercent.toFixed(1)}%</p><p className="text-xs text-muted-foreground">Compared with the median daily billed sales rate of {d.intelligence.comparison.baselinePeriods} prior active comparable periods. Descriptive, not a prediction.</p></>:<p className="text-sm text-muted-foreground">{d.intelligence.comparison.reason||'Unavailable'}</p>}</div>{d.intelligence.actions.length===0&&<p className="text-sm text-muted-foreground">No matching actions returned. This does not guarantee that all issues are resolved.</p>}{d.intelligence.actions.map(a=><article key={a.id} className="border-b border-border pb-3 space-y-2"><p className="text-xs uppercase font-semibold text-muted-foreground">{a.priority==='high'?'High priority':a.priority==='review'?'Review':'Opportunity'}</p><h3 className="font-semibold">{a.title}</h3><p className="text-sm text-muted-foreground">{a.evidence}</p><p className="text-sm">{a.action}</p>{['/admin/analytics/profit','/admin/customer-balances','/admin/dashboard','/admin/inventory-risk','/admin/replenishment','/admin/inventory-risk/write-offs','/admin/reports','/admin/cashbook'].includes(a.path)&&<Link href={a.path} className="inline-block text-sm font-semibold text-primary">Review records</Link>}</article>)}{d.intelligence.limitations.map((v,i)=><p key={i} className="text-xs text-muted-foreground">{v}</p>)}</section>}
   <section className="rounded-2xl border border-border bg-card p-4 space-y-3"><h2 className="font-bold">Insights & reminders</h2>{d.insights.map((x,i)=><p key={i} className="text-sm"><strong>{x.kind==='suggestion'?'Suggestion':'Recorded insight'}:</strong> {x.text}</p>)}<Link href="/settings?tab=reports" className="text-sm font-semibold text-primary">Manage email preferences</Link></section>
  </>}
 </div></main>;
}
export default function BusinessDigestPage(){return <AuthGuard requiredRole="admin"><DigestView/></AuthGuard>;}
