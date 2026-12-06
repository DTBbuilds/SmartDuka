'use client';
import { useEffect,useState } from 'react';
import Link from 'next/link';
import { Button } from '@smartduka/ui';
import { Package,RefreshCw } from 'lucide-react';
import { AuthGuard } from '@/components/auth-guard';
import { POSHomeNotice } from '@/components/pos-home-ui';
import { useAuth } from '@/lib/auth-context';
import { config } from '@/lib/config';
type Row={id:string;name:string;stock:number|null;unit:string;threshold:number|null;point:number|null;configuredQuantity:number|null;leadTimeDays:number|null;supplierName:string|null;pendingCount:number|null;state:string;flags:string[];canReviewOrder:boolean};
type Snapshot={scope:'shared-review';catalogScanned:number;catalogLimited:boolean;resultsLimited:boolean;pendingAvailable:boolean;hasSeparateBranches:boolean;rows:Row[]};
const states:Record<string,string>={out_of_stock:'Out of stock',reorder_point:'Reorder point reached',low_stock:'Low stock',review:'Review required'};
const reasons:Record<string,string>={scope_review:'Branch or variant stock requires separate review',stock_review:'Recorded stock unavailable',threshold_review:'Threshold not configured',purchase_unknown:'Pending purchase evidence unavailable',receiving_in_progress:'Stock receipt in progress',pending_purchase:'Pending purchase already exists',purchase_scope_review:'Branch purchase scope needs review',supplier_review:'Active preferred supplier not verified',quantity_review:'Reorder quantity not configured'};
function RestockReview(){
 const {token,shop,user,isDemoMode}=useAuth();
 const [reload,setReload]=useState(0),[loading,setLoading]=useState(false),[error,setError]=useState(false),[snapshot,setSnapshot]=useState<{key:string;data:Snapshot}|null>(null);
 const allowed=!!token&&!!shop?.id&&user?.role==='admin'&&shop.status==='active'&&!isDemoMode,key=JSON.stringify([shop?.id,user?.sub,reload]);
 useEffect(()=>{
  setSnapshot(null);setError(false);if(!allowed){setLoading(false);return;}
  const c=new AbortController();setLoading(true);
  void fetch(config.apiUrl+'/reorder/review',{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:c.signal}).then(async r=>{if(!r.ok)throw new Error();const x=await r.json();if(x?.scope!=='shared-review'||!Array.isArray(x.rows)||!Number.isSafeInteger(x.catalogScanned))throw new Error();return x as Snapshot;}).then(data=>{if(!c.signal.aborted)setSnapshot({key,data});}).catch(()=>{if(!c.signal.aborted)setError(true);}).finally(()=>{if(!c.signal.aborted)setLoading(false);});
  return()=>c.abort();
 },[allowed,token,key]);
 const data=allowed&&snapshot?.key===key?snapshot.data:null;
 return <main className="min-w-0 bg-background py-6"><div className="container max-w-4xl space-y-4">
 <Link href="/admin" className="text-sm font-semibold text-primary">Back to command centre</Link>
 <header className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="flex items-center gap-2 text-2xl font-bold"><Package aria-hidden="true" className="h-6 w-6 text-primary"/> Restock review</h1><p className="text-sm text-muted-foreground">Review recorded stock and existing purchase orders.</p></div><Button variant="outline" disabled={!allowed||loading} onClick={()=>setReload(v=>v+1)}><RefreshCw aria-hidden="true" className="h-4 w-4 mr-2"/>Refresh</Button></header>
 <POSHomeNotice title="Review before ordering">This view uses shared stock and configured quantities only. It does not forecast demand, reserve inventory or create orders automatically. Check stock and existing purchases before ordering.</POSHomeNotice>
 {!allowed?<POSHomeNotice title="Unavailable">An active shop administrator account is required.</POSHomeNotice>:loading?<p role="status">Checking stock and purchases…</p>:error||!data?<POSHomeNotice title="Restock records unavailable" tone="warning">Refresh to retry. Unavailable is not zero.</POSHomeNotice>:<>
 <p className="text-sm text-muted-foreground">{data.catalogScanned}{data.catalogLimited?'+':''} active non-service products reviewed</p>
 {data.catalogLimited||data.resultsLimited?<POSHomeNotice title="Limited results" tone="warning">Only the reviewed catalog and up to 200 flagged products are shown. Do not treat this as a complete inventory report.</POSHomeNotice>:null}
 {data.hasSeparateBranches&&<POSHomeNotice title="Separate branch stock" tone="warning">Global stock cannot establish branch availability. Review branch inventory before restocking.</POSHomeNotice>}
 {!data.pendingAvailable&&<POSHomeNotice title="Purchase evidence unavailable" tone="warning">No order readiness is shown until pending purchase records are available.</POSHomeNotice>}
 <section className="rounded-2xl border border-border bg-card p-4 space-y-3"><h2 className="font-bold">Products to review</h2>{data.rows.length===0?<p className="text-sm text-muted-foreground">No flags in the reviewed records.</p>:<ul className="divide-y divide-border">{data.rows.map(r=><li key={r.id} className="py-4 space-y-2"><div className="flex justify-between gap-3"><div><p className="font-semibold break-words">{r.name}</p><p className="text-xs text-muted-foreground">{states[r.state]??r.state}</p></div><div className="text-right"><p className="text-xs text-muted-foreground">Recorded stock</p><p className="font-bold">{r.stock===null?'Unavailable':r.stock+' '+r.unit}</p></div></div><div className="grid grid-cols-2 gap-2 text-sm"><div><p className="text-xs text-muted-foreground">Reorder point / low threshold</p>{r.point??'—'} / {r.threshold??'—'}</div><div><p className="text-xs text-muted-foreground">Configured reorder quantity</p>{r.configuredQuantity??'Not set'}</div><div><p className="text-xs text-muted-foreground">Preferred supplier</p>{r.supplierName??'Not verified'}</div><div><p className="text-xs text-muted-foreground">Pending purchases</p>{r.pendingCount??'Unknown'}</div></div>
 {r.flags.length>0&&<p className="text-xs text-muted-foreground">{r.flags.map(f=>reasons[f]??f).join('; ')}</p>}
 <div className="flex flex-wrap gap-3 text-sm text-primary font-semibold"><Link href={'/inventory/'+encodeURIComponent(r.id)+'/edit'}>Review product</Link>{r.canReviewOrder&&<Link href="/purchases/new">Review new purchase order</Link>}{(r.pendingCount??0)>0&&<Link href="/admin/supplier-purchases">Review existing purchases</Link>}</div>
 </li>)}</ul>}</section>
 <div className="flex flex-wrap gap-4 text-sm font-semibold text-primary"><Link href="/admin/replenishment/plan">Purchase planning</Link><Link href="/admin/inventory-risk">Expiry and inventory loss review</Link><Link href="/admin/replenishment/demand">Sales movement and stock coverage</Link><Link href="/admin/branch-inventory">Branch inventory</Link><Link href="/admin/products">Products</Link><Link href="/admin/supplier-purchases">Supplier purchases</Link></div>
 </>}
 </div></main>;
}
export default function ReplenishmentPage(){return <AuthGuard requiredRole="admin"><RestockReview/></AuthGuard>;}
