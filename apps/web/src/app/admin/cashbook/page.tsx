'use client';
import { useEffect,useState } from 'react';
import Link from 'next/link';
import { Button,Input } from '@smartduka/ui';
import { Wallet,RefreshCw } from 'lucide-react';
import { AuthGuard } from '@/components/auth-guard';
import { POSHomeNotice } from '@/components/pos-home-ui';
import { useAuth } from '@/lib/auth-context';
import { config } from '@/lib/config';
import { CURRENCIES,formatMoney } from '@/lib/currency';
type Entry={id:string;date:string;description:string;method:string;currency:string|null;minorAmount:number|null;status:'recorded'|'corrected'|'review'};
type Source={source:string;available:boolean;truncated:boolean;entries:Entry[];totals:Record<string,number>|null};
type CashCase={orderId:string;orderNumber:string;createdAt:string|null;ageMinutes:number|null;currency:string|null;recordedTotal:number|null;stockEvidence:string;paymentEvidence:string;expectedStockLines:number;matchedStockLines:number;reason:string;state:string};
type CashReview={scope:'shop';count:number;limited:boolean;olderThanHour:number;stockReview:number;paymentReview:number;asOf:string;rows:CashCase[]};
type Snapshot={date:string;today:string;timezone:string;scope:'shop';sources:Source[]};
const labels:Record<string,{title:string;detail:string;direction:string}>={pos:{title:'POS payment records',detail:'Completed payment ledger records dated by recorded completion; not independently reconciled.',direction:'In'},repayment:{title:'Customer cash repayments',detail:'Owner-recorded cash on standalone sale invoices only.',direction:'In'},expense:{title:'Operating expenses',detail:'Paid expenses dated when recorded, with corrected entries excluded from subtotals.',direction:'Out'},refund:{title:'Completed refund records',detail:'Recorded completed refunds by event creation date; pending refunds excluded.',direction:'Out'}};
function money(n:number|null,c:string|null){return typeof n==='number'&&Number.isSafeInteger(n)&&c&&Object.prototype.hasOwnProperty.call(CURRENCIES,c)?formatMoney(n/10**CURRENCIES[c].decimals,c):'Unavailable';}
function Cashbook(){
 const {token,shop,user,isDemoMode}=useAuth();
 const [date,setDate]=useState(''),[refresh,setRefresh]=useState(0),[loading,setLoading]=useState(false),[error,setError]=useState(false),[snapshot,setSnapshot]=useState<{key:string;data:Snapshot}|null>(null);
 const [review,setReview]=useState<{key:string;data:CashReview}|null>(null),[reviewLoading,setReviewLoading]=useState(false);
 const allowed=!!token&&!!shop?.id&&user?.role==='admin'&&shop.status==='active'&&!isDemoMode;
 const key=JSON.stringify([shop?.id,user?.sub,date,refresh]);
 useEffect(()=>{
  setSnapshot(null);setError(false);
  if(!allowed){setLoading(false);return;}
  const c=new AbortController();setLoading(true);
  void fetch(config.apiUrl+'/financial/cashbook'+(date?'?date='+encodeURIComponent(date):''),{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:c.signal})
   .then(async r=>{if(!r.ok)throw new Error();const x=await r.json();if(x?.scope!=='shop'||!Array.isArray(x.sources)||x.sources.length!==4||x.sources.some((s:Source)=>!labels[s.source]||!Array.isArray(s.entries))||typeof x.date!=='string'||typeof x.today!=='string')throw new Error();return x as Snapshot;})
   .then(data=>{if(!c.signal.aborted)setSnapshot({key,data});}).catch(()=>{if(!c.signal.aborted)setError(true);}).finally(()=>{if(!c.signal.aborted)setLoading(false);});
  return()=>c.abort();
 },[allowed,token,key,date]);
 const reviewKey=JSON.stringify([shop?.id,user?.sub,refresh,token]);
 useEffect(()=>{
  setReview(null);setReviewLoading(false);
  if(!allowed)return;
  const controller=new AbortController();setReviewLoading(true);
  fetch(config.apiUrl+'/financial/cashbook/cash-outbox-review',{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)])})
   .then(async r=>{if(!r.ok)throw Error();const data=await r.json();if(data?.scope!=='shop'||!Array.isArray(data.rows)||data.rows.length>50||data.count!==data.rows.length||typeof data.limited!=='boolean'||typeof data.asOf!=='string'||data.rows.some((x:CashCase)=>typeof x.orderId!=='string'||typeof x.orderNumber!=='string'))throw Error();if(!controller.signal.aborted)setReview({key:reviewKey,data});})
   .catch(()=>{}).finally(()=>{if(!controller.signal.aborted)setReviewLoading(false);});
  return()=>controller.abort();
 },[allowed,token,reviewKey]);
 const backlog=allowed&&review?.key===reviewKey?review.data:null;
 const data=allowed&&snapshot?.key===key?snapshot.data:null;
 return <main className="min-w-0 bg-background py-6"><div className="container max-w-4xl space-y-4">
 <Link href="/admin" className="text-sm font-semibold text-primary">Back to command centre</Link>
 <header><h1 className="flex items-center gap-2 text-2xl font-bold"><Wallet aria-hidden="true" className="h-6 w-6 text-primary"/> Business cashbook</h1><p className="text-sm text-muted-foreground">Shop-wide dated money records, grouped by source.</p></header>
 <POSHomeNotice title="Recorded movements only">This is not a bank or till balance, profit statement or complete cash-flow ledger. Missing event dates, unverified payments, opening balances, supplier settlements and other money movements are not included. Subtotals are not combined.</POSHomeNotice>
 {allowed&&<section className="rounded-2xl border border-border bg-card p-4 space-y-3">
  <div><h2 className="font-bold">Cash sale reconciliation</h2><p className="text-xs text-muted-foreground">Current server-recorded backlog across all dates. Device-only queued sales cannot be seen here.</p></div>
  {reviewLoading?<p role="status">Checking recorded evidence…</p>:!backlog?<POSHomeNotice title="Review unavailable" tone="warning">Refresh to retry. Unavailable is not zero.</POSHomeNotice>:<>
   <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">{[['Open cases',backlog.count],['Over one hour',backlog.olderThanHour],['Stock review',backlog.stockReview],['Payment review',backlog.paymentReview]].map(([label,value])=><div key={String(label)} className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="text-xl font-bold">{backlog.limited?'≥ ':''}{value}</p></div>)}</div>
   {backlog.limited&&<POSHomeNotice title="Limited evidence" tone="warning">Up to 50 oldest cases. Further records or evidence may exist.</POSHomeNotice>}
   {!backlog.count&&<p className="text-sm text-muted-foreground">No open server-recorded cash outbox cases returned.</p>}
   {backlog.rows.map(row=><div key={row.orderId} className="rounded-lg border p-3 text-sm space-y-1"><div className="flex flex-wrap justify-between gap-2"><strong>{row.orderNumber}</strong><span className="text-muted-foreground">{row.ageMinutes===null?'Age unavailable':row.ageMinutes+' min old'}</span></div><p>{row.reason}</p><p className="text-xs text-muted-foreground">Stock audit: {row.matchedStockLines}/{row.expectedStockLines} lines matched · Payment projection: {row.paymentEvidence==='matched'?'matched':'requires review'}</p></div>)}
   <p className="text-xs text-muted-foreground">Read-only evidence. A missing audit record is not proof of missing stock deduction. Do not take payment again or adjust stock without reviewing the original sale.</p>
  </>}
 </section>}
 <div className="flex flex-wrap items-end gap-2"><label className="text-sm font-medium">Business date<Input className="mt-1" type="date" value={date||data?.date||''} max={data?.today} onChange={e=>setDate(e.target.value)}/></label><Button variant="outline" disabled={!allowed||loading} onClick={()=>setRefresh(x=>x+1)}><RefreshCw aria-hidden="true" className="h-4 w-4 mr-2"/>Refresh</Button></div>
 {!allowed?<POSHomeNotice title="Unavailable">An active shop administrator account is required.</POSHomeNotice>:loading?<p role="status">Checking money records…</p>:error||!data?<POSHomeNotice title="Cashbook unavailable" tone="warning">Refresh to retry. Unavailable is not zero.</POSHomeNotice>:<>
 <p className="text-xs text-muted-foreground">{data.date} · {data.timezone} · All branches</p>
 {data.sources.map(s=><section key={s.source} className="rounded-2xl border border-border bg-card p-4 space-y-3"><div className="flex justify-between gap-3"><div><h2 className="font-bold">{labels[s.source].title}</h2><p className="text-xs text-muted-foreground mt-1">{labels[s.source].detail}</p></div><span className="text-xs text-muted-foreground">{labels[s.source].direction}</span></div>
 {!s.available?<POSHomeNotice title="Source unavailable" tone="warning">Records could not be retrieved.</POSHomeNotice>:<>
 {s.truncated&&<POSHomeNotice title="Limited results" tone="warning">Showing up to 200 entries from a bounded query. Source subtotal unavailable.</POSHomeNotice>}
 {s.totals===null?<p className="text-sm text-muted-foreground">Recorded subtotal unavailable; review source records.</p>:Object.keys(s.totals).length===0?<p className="text-sm text-muted-foreground">No included monetary entries.</p>:<div className="rounded-lg bg-muted/50 p-3"><p className="text-xs text-muted-foreground">Recorded source subtotal by currency</p>{Object.entries(s.totals).map(([c,n])=><p key={c} className="font-bold">{money(n,c)}</p>)}</div>}
 <ul className="divide-y divide-border">{s.entries.map(e=><li key={e.id} className="flex justify-between gap-3 py-3 text-sm"><div className="min-w-0"><p className="font-medium break-words">{e.description}</p><p className="text-xs text-muted-foreground">{e.method==='pochi_la_biashara'?'Pochi la Biashara':e.method} · {e.status} · {new Date(e.date).toLocaleTimeString(undefined,{timeZone:data.timezone,hour:'2-digit',minute:'2-digit'})}</p></div><span className={'shrink-0 '+(e.status==='corrected'?'line-through text-muted-foreground':'font-semibold')}>{money(e.minorAmount,e.currency)}</span></li>)}</ul>
 </>}
 </section>)}
 <div className="flex flex-wrap gap-4 text-sm font-semibold text-primary"><Link href="/admin/expenses">Expense journal</Link><Link href="/admin/customer-balances">Customer balances</Link><Link href="/admin/supplier-purchases">Supplier purchase review</Link><Link href="/admin/reconciliation">Cash reconciliation</Link></div>
 </>}
 </div></main>;
}
export default function CashbookPage(){return <AuthGuard requiredRole="admin"><Cashbook/></AuthGuard>;}
