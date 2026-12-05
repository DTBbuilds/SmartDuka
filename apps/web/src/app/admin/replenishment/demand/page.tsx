'use client';
import { useEffect,useState } from 'react';
import Link from 'next/link';
import { Button,Input } from '@smartduka/ui';
import { BarChart3,RefreshCw } from 'lucide-react';
import { AuthGuard } from '@/components/auth-guard';
import { POSHomeNotice } from '@/components/pos-home-ui';
import { useAuth } from '@/lib/auth-context';
import { config } from '@/lib/config';
type Row={id:string;name:string;unit:string;observedUnits:number|null;saleDays:number|null;saleOrders:number|null;averageDaily:number|null;stock:number|null;daysOfStock:number|null;leadTimeDays:number|null;leadTimeRisk:boolean;flags:string[]};
type Snapshot={scope:'shop-observed-sales';from:string;through:string;days:number;timezone:string;catalogScanned:number;catalogLimited:boolean;ordersScanned:number;ordersLimited:boolean;complete:boolean;invalidOrders:number;excludedOrders:number;resultsLimited:boolean;rows:Row[]};
const reasons:Record<string,string>={stock_scope:'Separate branch or variant stock needs review',stock_unknown:'Recorded stock unavailable',incomplete_sales:'Sales history incomplete',adjusted_sales:'Adjusted or inconsistent sale records',short_history:'Full product history not established',sparse_sales:'Fewer than five recorded selling days'};
const number=(x:number|null)=>typeof x==='number'&&Number.isFinite(x)?x.toLocaleString(undefined,{maximumFractionDigits:2}):'Unavailable';
function Demand(){
 const {token,shop,user,isDemoMode}=useAuth();
 const [refresh,setRefresh]=useState(0),[loading,setLoading]=useState(false),[error,setError]=useState(false),[filter,setFilter]=useState(''),[mode,setMode]=useState('all'),[snapshot,setSnapshot]=useState<{key:string;data:Snapshot}|null>(null);
 const allowed=!!token&&!!shop?.id&&user?.role==='admin'&&shop.status==='active'&&!isDemoMode,key=JSON.stringify([shop?.id,user?.sub,refresh]);
 useEffect(()=>{
  setSnapshot(null);setError(false);if(!allowed){setLoading(false);return;}
  const c=new AbortController();setLoading(true);
  void fetch(config.apiUrl+'/reorder/demand-evidence',{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:c.signal}).then(async r=>{if(!r.ok)throw new Error();const x=await r.json();if(x?.scope!=='shop-observed-sales'||!Array.isArray(x.rows)||x.days!==30)throw new Error();return x as Snapshot;}).then(data=>{if(!c.signal.aborted)setSnapshot({key,data});}).catch(()=>{if(!c.signal.aborted)setError(true);}).finally(()=>{if(!c.signal.aborted)setLoading(false);});
  return()=>c.abort();
 },[allowed,token,key]);
 const data=allowed&&snapshot?.key===key?snapshot.data:null;
 const rows=data?.rows.filter(r=>r.name.toLowerCase().includes(filter.trim().toLowerCase())&&(mode==='all'||(mode==='risk'&&r.leadTimeRisk)||(mode==='none'&&r.observedUnits===0)||(mode==='review'&&r.flags.length>0)))??[];
 return <main className="min-w-0 bg-background py-6"><div className="container max-w-4xl space-y-4">
 <div className="flex flex-wrap gap-4 text-sm font-semibold text-primary"><Link href="/admin/replenishment">Back to restock review</Link><Link href="/admin/replenishment/plan">Purchase planning</Link></div>
 <header className="flex flex-wrap justify-between gap-3"><div><h1 className="flex items-center gap-2 text-2xl font-bold"><BarChart3 aria-hidden="true" className="h-6 w-6 text-primary"/> Sales movement</h1><p className="text-sm text-muted-foreground">Observed sales over the last 30 completed business days.</p></div><Button variant="outline" disabled={!allowed||loading} onClick={()=>setRefresh(x=>x+1)}><RefreshCw aria-hidden="true" className="mr-2 h-4 w-4"/>Refresh</Button></header>
 <POSHomeNotice title="Observed sales, not a forecast">Recorded sales may understate demand during stockouts or unrecorded trading. Stock coverage is current shared stock divided by the observed daily rate, not a guaranteed stockout date. No purchase orders are created.</POSHomeNotice>
 {!allowed?<POSHomeNotice title="Unavailable">An active shop administrator account is required.</POSHomeNotice>:loading?<p role="status">Reviewing sales records…</p>:error||!data?<POSHomeNotice title="Sales movement unavailable" tone="warning">Refresh to retry. Unavailable is not zero.</POSHomeNotice>:<>
 <p className="text-xs text-muted-foreground">{data.from} to {data.through} · {data.timezone} · {data.ordersScanned} reviewed sale records · {data.catalogScanned} products</p>
 {(data.catalogLimited||data.ordersLimited||data.resultsLimited)&&<POSHomeNotice title="Limited results" tone="warning">Bounded queries and up to 200 products shown. Filters apply only to the returned records. This is not a complete ranking.</POSHomeNotice>}
 {!data.complete&&<POSHomeNotice title="Incomplete sales evidence" tone="warning">Observed quantities and coverage are withheld.</POSHomeNotice>}
 {data.excludedOrders>0&&<p className="text-sm text-muted-foreground">{data.excludedOrders} adjusted or unpaid completed sales excluded; affected products require review.</p>}
 <div className="flex flex-wrap gap-2"><Input aria-label="Search reviewed products" placeholder="Search products" value={filter} onChange={e=>setFilter(e.target.value)}/><select aria-label="Filter movement records" className="min-h-11 rounded-md border border-input bg-background px-3 text-sm" value={mode} onChange={e=>setMode(e.target.value)}><option value="all">All reviewed products</option><option value="risk">Below supplier lead time</option><option value="none">No included sales</option><option value="review">Needs review</option></select></div>
 <section className="rounded-2xl border border-border bg-card p-4 space-y-3"><h2 className="font-bold">Product movement</h2>{rows.length===0?<p className="text-sm text-muted-foreground">No matching returned records.</p>:<ul className="divide-y divide-border">{rows.map(r=><li key={r.id} className="py-4 space-y-2"><div className="flex justify-between gap-3"><div><p className="font-semibold break-words">{r.name}</p><p className="text-xs text-muted-foreground">{r.leadTimeRisk?'Coverage below configured lead time':r.observedUnits===0?'No included sales':'Recorded movement'}</p></div><div className="text-right"><p className="text-xs text-muted-foreground">Estimated coverage</p><p className="font-bold">{r.daysOfStock===null?'Unavailable':number(r.daysOfStock)+' days'}</p></div></div><div className="grid grid-cols-2 gap-2 text-sm"><div><p className="text-xs text-muted-foreground">Recorded sale quantity</p>{number(r.observedUnits)}</div><div><p className="text-xs text-muted-foreground">Average quantity / day</p>{number(r.averageDaily)}</div><div><p className="text-xs text-muted-foreground">Current shared stock</p>{number(r.stock)}</div><div><p className="text-xs text-muted-foreground">Supplier lead time (days)</p>{number(r.leadTimeDays)}</div></div><p className="text-xs text-muted-foreground">{number(r.saleDays)} selling days · {number(r.saleOrders)} included orders</p>{r.flags.length>0&&<p className="text-xs text-muted-foreground">{r.flags.map(f=>reasons[f]??f).join('; ')}</p>}<Link className="text-sm font-semibold text-primary" href={'/inventory/'+encodeURIComponent(r.id)+'/edit'}>Review product</Link></li>)}</ul>}</section>
 </>}
 </div></main>;
}
export default function DemandPage(){return <AuthGuard requiredRole="admin"><Demand/></AuthGuard>;}
