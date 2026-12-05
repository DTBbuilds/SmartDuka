'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@smartduka/ui';
import { useAuth } from '@/lib/auth-context';
import { AuthGuard } from '@/components/auth-guard';
import { POSHomeNotice } from '@/components/pos-home-ui';
import { config } from '@/lib/config';
import { ReceiptText, RefreshCw } from 'lucide-react';

type Row = { id:string; purchaseNumber:string; supplierName:string|null; branchId:string|null; status:string; receivingInProgress:boolean; recordedCost:number|null; currency:null; settlementStatus:'unknown'; invoiceNumber:string|null; expectedDeliveryDate:string|null; receivedDate:string|null };
type Snapshot = { scope:'shop'; asOf:string; pending:Row[]; received:Row[]; pendingTruncated:boolean; receivedTruncated:boolean };

function PurchaseRows({ rows, received, truncated }: { rows:Row[]; received:boolean; truncated:boolean }) {
  return <section className="rounded-2xl border border-border bg-card p-4 space-y-3">
    <div><h2 className="font-bold">{received?'Received purchases':'Pending purchases'}</h2>
      <p className="mt-1 text-xs text-muted-foreground">{received?'Stock receipt is recorded; supplier settlement is not verified.':'Orders awaiting completion of the receiving workflow.'}</p></div>
    {truncated && <POSHomeNotice title="Limited results" tone="warning">Showing the latest 200 records. This is not a complete purchase ledger.</POSHomeNotice>}
    {rows.length===0?<p className="text-sm text-muted-foreground">No matching purchases found.</p>:<ul className="divide-y divide-border">{rows.map(r=><li key={r.id} className="space-y-2 py-3">
      <div className="flex flex-wrap justify-between gap-2"><div className="min-w-0 break-words"><p className="font-semibold">{r.supplierName??'Supplier unavailable'}</p><p className="text-xs text-muted-foreground">{r.purchaseNumber} · {r.receivingInProgress?'Receiving in progress':r.status}</p></div><div><p className="text-xs text-muted-foreground">Recorded purchase cost</p><p className="font-semibold">{typeof r.recordedCost==='number'&&Number.isFinite(r.recordedCost)?r.recordedCost.toLocaleString(undefined,{maximumFractionDigits:6}):'—'}</p><p className="text-xs text-muted-foreground">Currency unverified</p></div></div>
      <p className="text-sm text-muted-foreground">Supplier payment: not recorded by this purchase workflow</p>
      {r.invoiceNumber&&<p className="text-xs break-words text-muted-foreground">Invoice reference: {r.invoiceNumber}</p>}
      {r.expectedDeliveryDate&&<p className="text-xs text-muted-foreground">Expected delivery: {r.expectedDeliveryDate.slice(0,10)}</p>}
      {r.receivedDate&&<p className="text-xs text-muted-foreground">Recorded receipt date: {r.receivedDate.slice(0,10)}</p>}
      <p className="text-xs text-muted-foreground">{r.branchId?'Branch-linked purchase':'No branch recorded'}</p>
    </li>)}</ul>}
  </section>;
}
function SupplierPurchases() {
  const {token,shop,isDemoMode}=useAuth();
  const [snapshot,setSnapshot]=useState<{shopId:string;token:string;data:Snapshot}|null>(null);
  const [loading,setLoading]=useState(false),[error,setError]=useState(false),[refresh,setRefresh]=useState(0);
  const allowed=!!token&&!!shop?.id&&shop.status==='active'&&!isDemoMode;
  useEffect(()=>{
    setSnapshot(null);setError(false);
    if(!allowed||!shop?.id||!token){setLoading(false);return;}
    const id=shop.id, authToken=token, controller=new AbortController();
    setLoading(true);
    void fetch(config.apiUrl+'/financial/supplier-purchases',{headers:{Authorization:'Bearer '+authToken},cache:'no-store',signal:controller.signal})
      .then(async response=>{if(!response.ok)throw new Error();const x=await response.json();if(x?.scope!=='shop'||!Array.isArray(x.pending)||!Array.isArray(x.received))throw new Error();return x as Snapshot;})
      .then(data=>{if(!controller.signal.aborted)setSnapshot({shopId:id,token:authToken,data});})
      .catch(()=>{if(!controller.signal.aborted)setError(true);})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[allowed,shop?.id,token,refresh]);
  const data=allowed&&snapshot?.shopId===shop?.id&&snapshot?.token===token?snapshot?.data:null;
  return <main className="min-w-0 bg-background py-6"><div className="container max-w-4xl space-y-4">
    <Link href="/admin" className="text-sm font-semibold text-primary">Back to command centre</Link>
    <header className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="flex items-center gap-2 text-2xl font-bold"><ReceiptText aria-hidden="true" className="h-6 w-6 text-primary"/> Supplier purchase review</h1><p className="mt-1 text-sm text-muted-foreground">Shop-wide purchase and receipt records.</p></div><Button variant="outline" disabled={!allowed||loading} onClick={()=>setRefresh(v=>v+1)}><RefreshCw aria-hidden="true" className="mr-2 h-4 w-4"/>Refresh</Button></header>
    <POSHomeNotice title="Review only">Purchase costs are not verified balances owed to suppliers. Currency and settlement evidence are not available from these records. No payments, expenses or inventory are changed here.</POSHomeNotice>
    {!allowed?<POSHomeNotice title="Unavailable">An active shop admin account is required.</POSHomeNotice>:loading?<p role="status">Checking purchase records…</p>:error||!data?<POSHomeNotice title="Purchase records unavailable" tone="warning">Refresh to retry. Unavailable is not zero.</POSHomeNotice>:<>
      <PurchaseRows rows={data.pending} received={false} truncated={data.pendingTruncated}/>
      <PurchaseRows rows={data.received} received truncated={data.receivedTruncated}/>
      <Link href="/purchases" className="inline-block text-sm font-semibold text-primary">Open purchase history</Link>
    </>}
  </div></main>;
}
export default function SupplierPurchasesPage(){return <AuthGuard requiredRole="admin"><SupplierPurchases/></AuthGuard>;}
