'use client';
import Link from 'next/link';
import { ArrowRight, RefreshCw, ClipboardCheck, AlertCircle } from 'lucide-react';
import { dailyActions, type OwnerActions } from '@/lib/owner-actions';
import { POSHomeNotice } from '@/components/pos-home-ui';

export function OwnerActionCentre({data,loading,error,online,branchName,retry}:{data:OwnerActions|null;loading:boolean;error:boolean;online:boolean;branchName:string;retry:()=>void}){
 const actions=data?dailyActions(data):[];
 return <section aria-labelledby="owner-action-centre" className="rounded-2xl border border-border bg-card p-4 sm:p-6">
   <div className="flex items-start justify-between gap-3">
     <div><h2 id="owner-action-centre" className="flex items-center gap-2 text-base font-bold"><ClipboardCheck aria-hidden="true" className="h-5 w-5 text-primary"/> Daily actions</h2><p className="mt-1 text-sm text-muted-foreground">Review business records that may need your attention.</p></div>
     <button type="button" onClick={retry} disabled={!online||loading} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium hover:bg-accent/40 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"><RefreshCw aria-hidden="true" className="h-4 w-4"/> Refresh</button>
   </div>
   {loading?<p role="status" className="mt-4 text-sm text-muted-foreground">Checking business records…</p>:error||!data||!online?<div className="mt-3"><POSHomeNotice title="Action signals unavailable" tone="warning">Reconnect or refresh to review current records. Unavailable does not mean clear.</POSHomeNotice></div>:<>
   <p className="mt-3 text-xs text-muted-foreground">{data.date} · {data.timezone} · {branchName} orders. Stock and cash signals are shop-wide.</p>
   {actions.length===0?<p role="status" className="mt-4 text-sm text-muted-foreground">No review items flagged by these checks. Continue your usual business checks.</p>:<ul className="mt-3 divide-y divide-border">
     {actions.map(action=><li key={action.id}><Link href={action.href} className="flex min-h-[64px] items-start gap-3 rounded-lg py-3 hover:bg-accent/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
       <span className="rounded-lg bg-primary/10 p-2 text-primary"><AlertCircle aria-hidden="true" className="h-5 w-5"/></span>
       <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{action.title}</span><span className="mt-1 block text-xs text-muted-foreground">{action.description}</span><span className="mt-1 block text-xs text-muted-foreground">{action.scope==='shop'?'Shop-wide':branchName}</span></span>
       <span className="flex shrink-0 items-center gap-2 text-sm font-medium">{action.count===null?'Unknown':action.id==='close'?'Review':action.count}<ArrowRight aria-hidden="true" className="h-4 w-4 text-muted-foreground"/></span>
     </Link></li>)}
   </ul>}
   <p className="mt-3 text-xs text-muted-foreground">Open the relevant records to review. No payments, stock movements or cash closure are performed automatically.</p>
   </>}
 </section>;
}
