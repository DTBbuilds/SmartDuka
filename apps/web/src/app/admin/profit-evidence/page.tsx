'use client';
import { useEffect,useState } from 'react';
import Link from 'next/link';
import { Button,Input } from '@smartduka/ui';
import { BarChart3,RefreshCw } from 'lucide-react';
import { AuthGuard } from '@/components/auth-guard';
import { POSHomeNotice } from '@/components/pos-home-ui';
import { useAuth } from '@/lib/auth-context';
import { config } from '@/lib/config';
import { CURRENCIES,formatMoney } from '@/lib/currency';
type Snapshot={date:string;today:string;timezone:string;scope:'shop';saleRecords:number;eligible:number;issues:Record<string,number>;saleLimited:boolean;expenseLimited:boolean;overflow:boolean;cohortGross:Record<string,{revenue:number;cost:number;gross:number;orders:number}>|null;recordedExpenses:Record<string,number>|null};
const labels:Record<string,string>={invalid_money:'Invalid or missing currency / amount',adjustment_review:'Refund, discount, tip or void requires review',payment_review:'Unconfirmed or inconsistent payments',cost_review:'Missing, zero or invalid stored product costs'};
function money(n:number,c:string){return Number.isSafeInteger(n)&&Object.prototype.hasOwnProperty.call(CURRENCIES,c)?formatMoney(n/10**CURRENCIES[c].decimals,c):'Unavailable';}
function ProfitEvidence(){
 const {token,user,shop,isDemoMode}=useAuth();
 const [date,setDate]=useState(''),[refresh,setRefresh]=useState(0),[loading,setLoading]=useState(false),[error,setError]=useState(false),[snapshot,setSnapshot]=useState<{key:string;data:Snapshot}|null>(null);
 const allowed=!!token&&!!shop?.id&&user?.role==='admin'&&shop.status==='active'&&!isDemoMode,key=JSON.stringify([shop?.id,user?.sub,date,refresh]);
 useEffect(()=>{
  setSnapshot(null);setError(false);if(!allowed){setLoading(false);return;}
  const c=new AbortController();setLoading(true);
  void fetch(config.apiUrl+'/financial/profit-evidence'+(date?'?date='+encodeURIComponent(date):''),{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:c.signal})
   .then(async r=>{if(!r.ok)throw new Error();const x=await r.json();if(x?.scope!=='shop'||!Number.isSafeInteger(x.saleRecords)||!Number.isSafeInteger(x.eligible)||!x.issues||typeof x.date!=='string')throw new Error();return x as Snapshot;})
   .then(data=>{if(!c.signal.aborted)setSnapshot({key,data});}).catch(()=>{if(!c.signal.aborted)setError(true);}).finally(()=>{if(!c.signal.aborted)setLoading(false);});
  return()=>c.abort();
 },[allowed,token,key,date]);
 const data=allowed&&snapshot?.key===key?snapshot.data:null;
 return <main className="min-w-0 bg-background py-6"><div className="container max-w-4xl space-y-4">
 <Link href="/admin" className="text-sm font-semibold text-primary">Back to command centre</Link>
 <header><h1 className="flex items-center gap-2 text-2xl font-bold"><BarChart3 aria-hidden="true" className="h-6 w-6 text-primary"/> Profitability review</h1><p className="text-sm text-muted-foreground">Shop-wide completed POS order cohort and operating expense records.</p></header>
 <POSHomeNotice title="Scope of this review">Gross estimate is based on completed sale orders created on the selected day, using recorded tax and historical item costs. It excludes standalone invoices, incomplete orders, supplier settlement and other adjustments. This is not a full business profit statement or an accounting-period report.</POSHomeNotice>
 <div className="flex flex-wrap items-end gap-2"><label className="text-sm font-medium">Business date<Input type="date" className="mt-1" value={date||data?.date||''} max={data?.today} onChange={e=>setDate(e.target.value)}/></label><Button variant="outline" disabled={!allowed||loading} onClick={()=>setRefresh(x=>x+1)}><RefreshCw aria-hidden="true" className="h-4 w-4 mr-2"/>Refresh</Button></div>
 {!allowed?<POSHomeNotice title="Unavailable">An active shop administrator account is required.</POSHomeNotice>:loading?<p role="status">Checking recorded sales and costs…</p>:error||!data?<POSHomeNotice title="Performance records unavailable" tone="warning">Refresh to retry. Unavailable is not zero.</POSHomeNotice>:<>
 <p className="text-xs text-muted-foreground">{data.date} · {data.timezone} · All branches</p>
 <section className="rounded-2xl border border-border bg-card p-4 space-y-3"><h2 className="font-bold">Sales evidence coverage</h2><p className="text-lg font-semibold">{data.eligible} of {data.saleRecords}{data.saleLimited?'+':''} reviewed orders eligible</p>
 {Object.entries(data.issues).filter(([,n])=>n>0).map(([k,n])=><p key={k} className="text-sm text-muted-foreground">{labels[k]??k}: {n}</p>)}
 {data.saleLimited&&<p className="text-sm text-muted-foreground">Query limit reached. Gross estimate withheld.</p>}
 {data.overflow&&<p className="text-sm text-muted-foreground">Amount exceeds supported precision.</p>}
 </section>
 <section className="rounded-2xl border border-border bg-card p-4 space-y-3"><h2 className="font-bold">POS cohort gross estimate</h2>
 {data.cohortGross===null?<POSHomeNotice title="Gross estimate unavailable" tone="warning">One or more included sales require review. Missing cost is not zero profit cost.</POSHomeNotice>:Object.keys(data.cohortGross).length===0?<p className="text-sm text-muted-foreground">No included sale records.</p>:Object.entries(data.cohortGross).map(([c,g])=><div key={c} className="rounded-lg border border-border p-3 space-y-2"><p className="text-xs text-muted-foreground">{c} · {g.orders} orders</p><div className="grid grid-cols-2 gap-2 text-sm"><div><p className="text-xs text-muted-foreground">Sales excluding recorded tax</p><p className="font-semibold">{money(g.revenue,c)}</p></div><div><p className="text-xs text-muted-foreground">Recorded item costs</p><p className="font-semibold">{money(g.cost,c)}</p></div></div><div><p className="text-xs text-muted-foreground">Gross estimate before operating expenses</p><p className="text-xl font-bold">{money(g.gross,c)}</p></div></div>)}
 </section>
 <section className="rounded-2xl border border-border bg-card p-4 space-y-2"><h2 className="font-bold">Recorded operating expenses</h2><p className="text-xs text-muted-foreground">Dated when recorded; corrected entries excluded. Not automatically deducted from this order cohort.</p>
 {data.recordedExpenses===null?<p className="text-sm text-muted-foreground">Expense subtotal unavailable.</p>:Object.keys(data.recordedExpenses).length===0?<p className="text-sm text-muted-foreground">No included expense records.</p>:Object.entries(data.recordedExpenses).map(([c,n])=><p key={c} className="font-semibold">{money(n,c)}</p>)}
 </section>
 <p className="text-sm text-muted-foreground">Operating and net profit remain unavailable until expense recognition, refunds, stock cost and other revenue are reconciled.</p><div className="flex flex-wrap gap-4 text-sm font-semibold text-primary"><Link href="/admin/products">Review product costs</Link><Link href="/admin/expenses">Expenses</Link><Link href="/admin/cashbook">Cashbook</Link></div>
 </>}
 </div></main>;
}
export default function ProfitEvidencePage(){return <AuthGuard requiredRole="admin"><ProfitEvidence/></AuthGuard>;}
