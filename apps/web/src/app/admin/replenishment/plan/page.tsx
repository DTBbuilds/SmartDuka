'use client';
import { useEffect,useState } from 'react';
import Link from 'next/link';
import { Button,Input } from '@smartduka/ui';
import { ClipboardList,RefreshCw } from 'lucide-react';
import { AuthGuard } from '@/components/auth-guard';
import { POSHomeNotice } from '@/components/pos-home-ui';
import { useAuth } from '@/lib/auth-context';
import { config } from '@/lib/config';
type Row={id:string;name:string;stock:number|null;observedUnits:number|null;averageDaily:number|null;daysOfStock:number|null;leadTimeDays:number|null;supplierName:string|null;pendingCount:number|null;configuredQuantity:number|null;leadDemand:number|null;target:number|null;quantity:number|null;flags:string[]};
type Plan={scope:'shared-purchase-scenario';from:string;through:string;coverDays:number;complete:boolean;reviewed:number;resultsLimited:boolean;rows:Row[]};
const reasons:Record<string,string>={incomplete_scope:'Catalog or sales/purchase evidence incomplete',snapshot_review:'Stock snapshots differ; refresh',whole_piece_only:'Only whole-piece stock is supported',sales_review:'Insufficient or uncertain sales history',lead_time_review:'Valid supplier lead time required',supplier_review:'Active preferred supplier not verified',pending_unknown:'Pending purchase records unavailable',pending_purchase:'Review existing pending purchase first',stock_purchase_review:'Stock scope or receiving requires review',precision_review:'Quantity exceeds supported precision'};
const n=(x:number|null)=>typeof x==='number'&&Number.isFinite(x)?x.toLocaleString(undefined,{maximumFractionDigits:2}):'Unavailable';
function PurchasePlan(){
 const {token,shop,user,isDemoMode}=useAuth();
 const [cover,setCover]=useState('7'),[reload,setReload]=useState(0),[search,setSearch]=useState(''),[onlyNeeds,setOnlyNeeds]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState(false),[snapshot,setSnapshot]=useState<{key:string;data:Plan}|null>(null);
 const allowed=!!token&&!!shop?.id&&user?.role==='admin'&&shop.status==='active'&&!isDemoMode,key=JSON.stringify([shop?.id,user?.sub,cover,reload]);
 useEffect(()=>{
  setSnapshot(null);setError(false);if(!allowed){setLoading(false);return;}
  const c=new AbortController();setLoading(true);
  void fetch(config.apiUrl+'/reorder/purchase-plan?coverDays='+encodeURIComponent(cover),{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:c.signal}).then(async r=>{if(!r.ok)throw new Error();const x=await r.json();if(x?.scope!=='shared-purchase-scenario'||x.coverDays!==Number(cover)||!Array.isArray(x.rows))throw new Error();return x as Plan;}).then(data=>{if(!c.signal.aborted)setSnapshot({key,data});}).catch(()=>{if(!c.signal.aborted)setError(true);}).finally(()=>{if(!c.signal.aborted)setLoading(false);});
  return()=>c.abort();
 },[allowed,token,key,cover]);
 const data=allowed&&snapshot?.key===key?snapshot.data:null;
 const rows=data?.rows.filter(r=>r.name.toLowerCase().includes(search.trim().toLowerCase())&&(!onlyNeeds||(r.quantity??0)>0))??[];
 return <main className="min-w-0 bg-background py-6"><div className="container max-w-4xl space-y-4">
 <Link href="/admin/replenishment" className="text-sm font-semibold text-primary">Back to restock review</Link>
 <header className="flex flex-wrap justify-between gap-3"><div><h1 className="flex items-center gap-2 text-2xl font-bold"><ClipboardList aria-hidden="true" className="h-6 w-6 text-primary"/> Purchase planning</h1><p className="text-sm text-muted-foreground">Review whole-piece replenishment scenarios using observed sales.</p></div><Button variant="outline" disabled={!allowed||loading} onClick={()=>setReload(v=>v+1)}><RefreshCw aria-hidden="true" className="mr-2 h-4 w-4"/>Refresh</Button></header>
 <POSHomeNotice title="Scenario only">Target stock = observed daily sales × (supplier lead time + selected extra coverage days), rounded up. Subtract recorded stock, never below zero. This is not a forecast or an order. Pending purchases block the calculation; delivery dates, pack sizes, pricing and capacity require manual verification. Separate branch/variant stock is excluded.</POSHomeNotice>
 <label className="block text-sm font-medium">Extra coverage after lead time<select className="mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-3" value={cover} onChange={e=>setCover(e.target.value)}><option value="0">Lead time only</option><option value="7">7 extra days (default scenario)</option><option value="14">14 extra days</option></select></label>
 {!allowed?<POSHomeNotice title="Unavailable">An active shop administrator account is required.</POSHomeNotice>:loading?<p role="status">Checking purchase evidence…</p>:error||!data?<POSHomeNotice title="Purchase planning unavailable" tone="warning">Refresh to retry. No quantity is inferred.</POSHomeNotice>:<>
 <p className="text-xs text-muted-foreground">{data.from} to {data.through} · {data.reviewed} products reviewed · Separate reads are not a transaction snapshot; check current stock before ordering.</p>
 {!data.complete&&<POSHomeNotice title="Incomplete evidence" tone="warning">Scenario quantities withheld.</POSHomeNotice>}
 {data.resultsLimited&&<POSHomeNotice title="Limited results" tone="warning">Showing up to 200 reviewed products. Filters apply only to these records.</POSHomeNotice>}
 <div className="flex flex-wrap gap-3"><Input aria-label="Search products" placeholder="Search products" value={search} onChange={e=>setSearch(e.target.value)}/><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyNeeds} onChange={e=>setOnlyNeeds(e.target.checked)}/>Positive scenario quantities only</label></div>
 <section className="rounded-2xl border border-border bg-card p-4 space-y-3"><h2 className="font-bold">Review purchase quantities</h2>{rows.length===0?<p className="text-sm text-muted-foreground">No matching returned records.</p>:<ul className="divide-y divide-border">{rows.map(r=><li key={r.id} className="py-4 space-y-2"><div className="flex justify-between gap-3"><div><p className="font-semibold break-words">{r.name}</p><p className="text-xs text-muted-foreground">{r.supplierName??'Supplier not verified'}</p></div><div className="text-right"><p className="text-xs text-muted-foreground">Scenario quantity</p><p className="font-bold text-primary">{n(r.quantity)}</p></div></div><div className="grid grid-cols-2 gap-2 text-sm"><div><p className="text-xs text-muted-foreground">Recorded stock</p>{n(r.stock)}</div><div><p className="text-xs text-muted-foreground">Observed daily sales</p>{n(r.averageDaily)}</div><div><p className="text-xs text-muted-foreground">Lead time (days)</p>{n(r.leadTimeDays)}</div><div><p className="text-xs text-muted-foreground">Lead-time demand scenario</p>{n(r.leadDemand)}</div><div><p className="text-xs text-muted-foreground">Target stock scenario</p>{n(r.target)}</div><div><p className="text-xs text-muted-foreground">Existing configured reorder quantity</p>{n(r.configuredQuantity)}</div><div><p className="text-xs text-muted-foreground">Pending purchase orders</p>{n(r.pendingCount)}</div></div>{r.flags.length>0&&<p className="text-xs text-muted-foreground">{r.flags.map(f=>reasons[f]??f).join('; ')}</p>}<div className="flex flex-wrap gap-3 text-sm text-primary font-semibold"><Link href={'/inventory/'+encodeURIComponent(r.id)+'/edit'}>Review product</Link>{(r.pendingCount??0)>0?<Link href="/admin/supplier-purchases">Review pending purchases</Link>:(r.quantity??0)>0?<Link href="/purchases/new">Open existing purchase form</Link>:null}</div></li>)}</ul>}</section>
 </>}
 </div></main>;
}
export default function PurchasePlanPage(){return <AuthGuard requiredRole="admin"><PurchasePlan/></AuthGuard>;}
