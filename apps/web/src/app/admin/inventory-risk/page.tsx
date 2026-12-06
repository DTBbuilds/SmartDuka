'use client';
import { useEffect,useState } from 'react';
import Link from 'next/link';
import { Button } from '@smartduka/ui';
import { Package,RefreshCw } from 'lucide-react';
import { AuthGuard } from '@/components/auth-guard';
import { POSHomeNotice } from '@/components/pos-home-ui';
import { useAuth } from '@/lib/auth-context';
import { config } from '@/lib/config';
type Entry={id:string;name:string;flags:string[]};
type Expiry=Entry&{recordedDate:string;days:number|null;batchNumber:string|null;stock:number|null;unit:string|null;state:string};
type Adjustment=Entry&{reason:string;quantityChange:number|null;date:string|null};
type Count=Entry&{system:number|null;physical:number|null;variance:number|null;date:string|null};
type Source<T>={available:boolean;limited:boolean;rows:T[]};
type Data={scope:'inventory-risk';today:string;from:string;timezone:string;expiry:Source<Expiry>;adjustments:Source<Adjustment>;counts:Source<Count>};
const labels:Record<string,string>={product_level_date_not_batch_ledger:'Product-level date only; verify each physical batch',stock_scope:'Separate branch or variant stock needs review',stock_unknown:'Recorded stock unavailable',date_semantics:'Timestamp date meaning unverified',product_unavailable:'Product identity unavailable',legacy_identity:'Legacy adjustment without mutation identity',duplicate_identity:'Repeated mutation identity in returned records',quantity_review:'Quantity requires review',variance_review:'Count and variance disagree'};
const states:Record<string,string>={past_date:'Recorded date passed',within_7:'Recorded date within 7 days',within_30:'Recorded date within 30 days',date_review:'Date needs review'};
const n=(x:number|null)=>typeof x==='number'&&Number.isFinite(x)?x.toLocaleString(undefined,{maximumFractionDigits:4}):'Unavailable';
function Flags({row}:{row:Entry}){return row.flags.length?<p className="text-xs text-muted-foreground">{row.flags.map(f=>labels[f]??f).join('; ')}</p>:null;}
function SourceNotice<T>({source}:{source:Source<T>}){return !source.available?<POSHomeNotice title="Source unavailable" tone="warning">Records could not be retrieved. Unavailable is not zero.</POSHomeNotice>:source.limited?<POSHomeNotice title="Limited results" tone="warning">Up to 200 records reviewed. Results are not exhaustive.</POSHomeNotice>:source.rows.length===0?<p className="text-sm text-muted-foreground">No matching returned records.</p>:null;}
function Risk(){
 const {token,shop,user,isDemoMode}=useAuth();
 const [reload,setReload]=useState(0),[loading,setLoading]=useState(false),[error,setError]=useState(false),[snapshot,setSnapshot]=useState<{key:string;data:Data}|null>(null);
 const allowed=!!token&&!!shop?.id&&user?.role==='admin'&&shop.status==='active'&&!isDemoMode,key=JSON.stringify([shop?.id,user?.sub,reload]);
 useEffect(()=>{
  setSnapshot(null);setError(false);if(!allowed){setLoading(false);return;}
  const c=new AbortController();setLoading(true);
  void fetch(config.apiUrl+'/inventory-risk',{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:c.signal}).then(async r=>{if(!r.ok)throw new Error();const x=await r.json();if(x?.scope!=='inventory-risk'||!['expiry','adjustments','counts'].every(k=>Array.isArray(x[k]?.rows)))throw new Error();return x as Data;}).then(data=>{if(!c.signal.aborted)setSnapshot({key,data});}).catch(()=>{if(!c.signal.aborted)setError(true);}).finally(()=>{if(!c.signal.aborted)setLoading(false);});
  return()=>c.abort();
 },[allowed,token,key]);
 const d=allowed&&snapshot?.key===key?snapshot.data:null;
 return <main className="min-w-0 bg-background py-6"><div className="container max-w-4xl space-y-4">
 <Link href="/admin/replenishment" className="text-sm font-semibold text-primary">Back to restock review</Link>
 <header className="flex flex-wrap justify-between gap-3"><div><h1 className="flex items-center gap-2 text-2xl font-bold"><Package aria-hidden="true" className="h-6 w-6 text-primary"/> Expiry and inventory loss review</h1><p className="text-sm text-muted-foreground">Recorded dates, damage and loss adjustments, stock count discrepancies.</p></div><Button variant="outline" disabled={!allowed||loading} onClick={()=>setReload(v=>v+1)}><RefreshCw aria-hidden="true" className="mr-2 h-4 w-4"/>Refresh</Button></header>
 <POSHomeNotice title="Review only">Product-level expiry dates do not establish batch quantities or product safety. Verify physical labels and inventory. Loss adjustments and count discrepancies are separate evidence, not additive losses. Legacy adjustments and count discrepancies do not establish financial loss. Use recorded write-offs for historical cost and currency evidence. No stock changes are made here.</POSHomeNotice>
 {!allowed?<POSHomeNotice title="Unavailable">An active shop administrator account is required.</POSHomeNotice>:loading?<p role="status">Checking inventory records…</p>:error||!d?<POSHomeNotice title="Inventory risk unavailable" tone="warning">Refresh to retry.</POSHomeNotice>:<>
 <p className="text-xs text-muted-foreground">Recorded date review as of {d.today} · Adjustments and counts {d.from} through today · {d.timezone}</p>
 <section className="rounded-2xl border border-border bg-card p-4 space-y-3"><h2 className="font-bold">Expiry date review</h2><SourceNotice source={d.expiry}/><ul className="divide-y divide-border">{d.expiry.rows.map(r=><li key={r.id} className="py-3 space-y-1"><div className="flex justify-between gap-3"><div><p className="font-semibold">{r.name}</p><p className="text-xs text-muted-foreground">{states[r.state]??r.state} · {r.recordedDate}</p></div><div className="text-right"><p className="text-xs text-muted-foreground">Recorded shared stock</p><p className="font-bold">{n(r.stock)} {r.stock!==null?r.unit??'':''}</p></div></div>{r.batchNumber&&<p className="text-xs text-muted-foreground">Recorded batch label: {r.batchNumber}</p>}<Flags row={r}/><Link className="text-sm font-semibold text-primary" href={'/inventory/'+encodeURIComponent(r.id)+'/edit'}>Review product</Link></li>)}</ul></section>
 <section className="rounded-2xl border border-border bg-card p-4 space-y-3"><h2 className="font-bold">Damage and loss adjustment records</h2><SourceNotice source={d.adjustments}/><ul className="divide-y divide-border">{d.adjustments.rows.map(r=><li key={r.id} className="py-3 space-y-1"><div className="flex justify-between gap-3"><div><p className="font-semibold">{r.name}</p><p className="text-xs text-muted-foreground">{r.reason} · {r.date?new Date(r.date).toLocaleDateString(undefined,{timeZone:d.timezone}):'Date unavailable'}</p></div><div className="text-right"><p className="text-xs text-muted-foreground">Recorded quantity change</p><p className="font-bold">{n(r.quantityChange)}</p></div></div><Flags row={r}/></li>)}</ul></section>
 <section className="rounded-2xl border border-border bg-card p-4 space-y-3"><h2 className="font-bold">Recorded count discrepancies</h2><SourceNotice source={d.counts}/><ul className="divide-y divide-border">{d.counts.rows.map(r=><li key={r.id} className="py-3 space-y-1"><div className="flex justify-between gap-3"><div><p className="font-semibold">{r.name}</p><p className="text-xs text-muted-foreground">System: {n(r.system)} · Physical: {n(r.physical)}</p></div><div className="text-right"><p className="text-xs text-muted-foreground">Recorded variance</p><p className="font-bold">{n(r.variance)}</p></div></div><Flags row={r}/></li>)}</ul></section>
 <div className="flex flex-wrap gap-4 text-sm font-semibold text-primary"><Link href="/admin/inventory-risk/write-offs">Record and review write-offs</Link><Link href="/admin/inventory-risk/stocktake">Record physical stock count</Link><Link href="/admin/inventory">Inventory management</Link><Link href="/admin/branch-inventory">Branch inventory</Link></div>
 </>}
 </div></main>;
}
export default function InventoryRiskPage(){return <AuthGuard requiredRole="admin"><Risk/></AuthGuard>;}
