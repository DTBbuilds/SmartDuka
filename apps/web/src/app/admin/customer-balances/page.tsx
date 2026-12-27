'use client';
import { useCallback,useEffect,useState } from 'react';
import Link from 'next/link';
import { Button } from '@smartduka/ui';
import { useAuth } from '@/lib/auth-context';
import { AuthGuard } from '@/components/auth-guard';
import { POSHomeNotice } from '@/components/pos-home-ui';
import { config } from '@/lib/config';
import { CURRENCIES,formatMoney } from '@/lib/currency';
import { ReceiptText,RefreshCw } from 'lucide-react';
import { DeniEntry } from '@/components/deni-entry';
import { CustomerCashRepayment } from '@/components/customer-cash-repayment';

type Row={canRecordCash:boolean;id:string;number:string;customer:string;currency:string|null;total:number|null;recordedPaid:number|null;balance:number|null;recordedDue:number|null;status:string;paymentStatus:string;dueDate:string|null;flags:string[];history:{amount:number|null;method:string;status:string;date:string|null}[];historyTruncated:boolean};
type Snapshot={asOf:string;scope:'shop';invoices:Row[];orders:Row[];invoiceTruncated:boolean;orderTruncated:boolean;linkedInvoiceCount:number};
const reasons:Record<string,string>={currency_missing:'Currency not recorded',invoice_currency_review:'Invoice currency needs verification',invoice_currency_provenance:'Historical invoice currency has not been authenticated',invalid_payment_evidence:'Incomplete or invalid payment evidence',overpayment_review:'Recorded payments exceed total',invoice_balance_mismatch:'Invoice counters do not agree with payment history',pending_order_not_credit:'Pending checkout is not a confirmed credit sale',refund_review:'Refund record requires review',order_status_review:'Payment status and balance disagree'};
const money=(v:number|null,c:string|null)=>typeof v==='number'&&Number.isFinite(v)&&c&&Object.prototype.hasOwnProperty.call(CURRENCIES,c)?formatMoney(v,c):'—';
function ReviewRows({rows,invoice,truncated,onSelect}:{rows:Row[];invoice:boolean;truncated:boolean;onSelect?:(row:Row)=>void}){
 return <section className="rounded-2xl border border-border bg-card p-4 space-y-3">
  <div><h2 className="font-bold">{invoice?'Standalone sale invoices':'POS orders requiring review'}</h2><p className="text-xs text-muted-foreground mt-1">{invoice?'Issued invoice records, excluding order-linked copies.':'Pending checkout and completed orders marked unpaid or partial. Pending payments are not customer credit.'}</p></div>
  {truncated&&<POSHomeNotice title="Limited results" tone="warning">Showing 200 records only. This is not a complete balance ledger.</POSHomeNotice>}
  {rows.length===0?<p className="text-sm text-muted-foreground">No matching records found.</p>:<ul className="divide-y divide-border">{rows.map(r=><li key={r.id} className="py-3 space-y-2">
    <div className="flex flex-wrap justify-between gap-2"><div><p className="font-semibold">{r.customer}</p><p className="text-xs text-muted-foreground">{r.number} · {r.status} · {r.paymentStatus}</p></div><div className="text-right"><p className="text-xs text-muted-foreground">Recorded balance</p><p className="font-bold">{money(r.balance,r.currency)}</p></div></div>
    <div className="grid grid-cols-2 gap-2 text-sm"><div><p className="text-xs text-muted-foreground">Recorded total</p>{money(r.total,r.currency)}</div><div><p className="text-xs text-muted-foreground">Recorded approved / completed payments</p>{money(r.recordedPaid,r.currency)}</div></div>
    {r.dueDate&&<p className="text-xs text-muted-foreground">Invoice due date: {r.dueDate.slice(0,10)}</p>}
    {r.flags.length>0&&<p className="text-sm text-muted-foreground">Review: {r.flags.map(f=>reasons[f]??f).join('; ')}</p>}
    {invoice&&r.canRecordCash===true&&onSelect&&<Button type="button" variant="outline" onClick={()=>onSelect(r)}>Record received cash</Button>}
    <details className="text-sm"><summary className="cursor-pointer min-h-11 py-2 font-medium text-primary">Payment history ({r.history.length}{r.historyTruncated?'+':''})</summary>{r.history.length===0?<p className="text-xs text-muted-foreground">No payment entries returned.</p>:<ul className="space-y-2">{r.history.map((p,i)=><li key={i} className="flex justify-between gap-2 text-xs"><span>{p.method} · {p.status}{p.date?' · '+p.date.slice(0,10):''}</span><span>{money(p.amount,r.currency)}</span></li>)}</ul>}{r.historyTruncated&&<p className="text-xs text-muted-foreground">Only the first 50 payment entries shown.</p>}</details>
   </li>)}</ul>}
 </section>;
}
function Balances(){
 const {token,shop:profile,user,isDemoMode}=useAuth();
 const ids=[profile?.id,profile && '_id' in profile ? profile._id : undefined,user?.shopId].filter(Boolean);
 const shop=profile && new Set(ids).size===1 && user?.shopId ? {...profile,id:user.shopId}:null;
 const [query,setQuery]=useState('');
 const [filter,setFilter]=useState('all');
 const [selected,setSelected]=useState<{shopId:string;row:Row}|null>(null),[notice,setNotice]=useState('');
 const [snapshot,setSnapshot]=useState<{shopId:string;data:Snapshot}|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState(false),[refresh,setRefresh]=useState(0);
 const allowed=!!token&&!!shop?.id&&shop.status==='active'&&!isDemoMode&&user?.role==='admin'&&user.shopId===shop.id;
 const refreshBalances=useCallback(()=>{setSnapshot(null);setSelected(null);setNotice('');setRefresh(v=>v+1);},[]);
 useEffect(()=>{
  setSnapshot(null);setError(false);if(!allowed||!shop?.id){setLoading(false);return;}
  const id=shop.id,c=new AbortController();setLoading(true);
  void fetch(config.apiUrl+'/financial/customer-balances',{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:c.signal}).then(async r=>{
   if(!r.ok)throw new Error();const x=await r.json();
   if(x?.scope!=='shop'||!Array.isArray(x.invoices)||!Array.isArray(x.orders)||!Number.isSafeInteger(x.linkedInvoiceCount))throw new Error();
   return x as Snapshot;
  }).then(data=>{if(!c.signal.aborted)setSnapshot({shopId:id,data});}).catch(()=>{if(!c.signal.aborted)setError(true);}).finally(()=>{if(!c.signal.aborted)setLoading(false);});
  return()=>c.abort();
 },[allowed,shop?.id,token,refresh]);
 const data=allowed&&snapshot?.shopId===shop?.id?snapshot?.data:null;
 const target=selected?.shopId===shop?.id?selected?.row??null:null;
 const current=target&&data?.invoices.find(r=>r.id===target.id);
 const actor=user?.sub;
 return <main className="min-w-0 bg-background py-6"><div className="container max-w-4xl space-y-4">
 <Link href="/admin" className="text-sm font-semibold text-primary">Back to command centre</Link>
 <header className="flex flex-wrap justify-between items-start gap-3"><div><h1 className="flex items-center gap-2 text-2xl font-bold"><ReceiptText aria-hidden="true" className="h-6 w-6 text-primary"/> Deni · Customer balances</h1><p className="text-sm text-muted-foreground mt-1">Find outstanding invoices, check due dates and record cash repayments.</p></div><Button variant="outline" disabled={!allowed||loading} onClick={()=>setRefresh(v=>v+1)}><RefreshCw aria-hidden="true" className="mr-2 h-4 w-4"/>Refresh</Button></header>
 <POSHomeNotice title="Review payment evidence">Recorded amounts are not independent proof of payment or enforceable debt. Only record cash already received against an eligible standalone invoice. Pending POS orders and historical invoices remain review-only.</POSHomeNotice>
 {notice&&<p role="status" className="text-sm font-medium text-primary">{notice}</p>}
 {allowed&&token&&shop?.id&&actor&&<CustomerCashRepayment key={shop.id+':'+actor} token={token} shopId={shop.id} actor={actor} target={current??target} eligible={current?.canRecordCash===true&&!loading&&!error} onClose={()=>setSelected(null)} onRefresh={refreshBalances} onSaved={()=>{refreshBalances();setNotice('Cash repayment recorded and confirmed.');}}/>}
 {!allowed?<POSHomeNotice title="Unavailable">An active shop admin account is required.</POSHomeNotice>:loading?<p role="status">Checking business records…</p>:error||!data?<POSHomeNotice title="Balance records unavailable" tone="warning">Refresh to retry. Unavailable is not zero.</POSHomeNotice>:<>
 <p className="text-sm text-muted-foreground">{data.linkedInvoiceCount} issued order-linked invoices excluded from standalone invoice review to prevent counting order copies twice. No combined debt total is calculated.</p>
 {token && shop && (!shop.currency || shop.currency==='KES') && actor && !target && <DeniEntry key={'deni:'+shop.id+':'+actor} token={token} shopId={shop.id} businessName={shop.name} onIssued={number=>{refreshBalances();setFilter('all');setQuery('');setNotice('Deni invoice '+number+' issued. Record cash only after receiving it.');}}/>}
 <div className="flex flex-wrap gap-2">
  <input type="search" aria-label="Search invoices by name or invoice number" className="min-w-0 flex-1 rounded-lg border bg-background px-3 py-3 text-sm" placeholder="Customer or invoice number" value={query} onChange={e=>setQuery(e.target.value)}/>
  <select aria-label="Invoice filter" className="rounded-lg border bg-background p-2 text-sm" value={filter} onChange={e=>setFilter(e.target.value)}>
   <option value="all">All invoices</option><option value="cash">Can record cash</option><option value="partial">Partly paid</option><option value="overdue">Marked overdue</option>
  </select>
 </div>
 <ReviewRows rows={data.invoices.filter(r=>(r.customer+' '+r.number).toLowerCase().includes(query.trim().toLowerCase()) &&
  (filter==='all'||(filter==='cash'?r.canRecordCash:filter==='partial'?r.paymentStatus==='partial':r.status==='overdue'||r.paymentStatus==='overdue')))} invoice truncated={data.invoiceTruncated} onSelect={actor&&shop?.id?row=>{setNotice('');setSelected({shopId:shop.id,row});}:undefined}/>
 <ReviewRows rows={data.orders} invoice={false} truncated={data.orderTruncated}/>
 <Link href="/orders" className="inline-block text-sm font-semibold text-primary">Open order history</Link>
 </>}
 </div></main>;
}
export default function CustomerBalancesPage(){return <AuthGuard requiredRole="admin"><Balances/></AuthGuard>;}
