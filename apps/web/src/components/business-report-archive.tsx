'use client';
import {useEffect,useState} from 'react';
import Link from 'next/link';
import {useAuth} from '@/lib/auth-context';
import {config} from '@/lib/config';
import {formatMoney,CURRENCIES} from '@/lib/currency';
import {FileText,ChevronRight,RefreshCw,CalendarDays} from 'lucide-react';
type Row={id:string;frequency:string;periodKey:string;periodLabel?:string;generatedAt?:string;currency?:string;billedRevenue?:number;grossProfit:number|null;orders?:number;status:string;highPriority:number|null};
type Page={scope:'shop-digests';items:Row[];nextCursor:string|null};
const valid=(p:unknown):p is Page=>!!p&&typeof p==='object'&&(p as Page).scope==='shop-digests'&&Array.isArray((p as Page).items)&&(p as Page).items.every(r=>typeof r.id==='string'&&/^[a-f0-9]{24}$/i.test(r.id))&&((p as Page).nextCursor===null||(typeof (p as Page).nextCursor==='string'&&/^[a-f0-9]{24}$/i.test((p as Page).nextCursor as string)));
export function BusinessReportArchive(){
 const {token,user,shop,isDemoMode}=useAuth();
 const allowed=!!token&&user?.role==='admin'&&!!user.shopId&&user.shopId===shop?.id&&shop.status==='active'&&!isDemoMode;
 const [frequency,setFrequency]=useState('all'),[before,setBefore]=useState<string|null>(null),[back,setBack]=useState<(string|null)[]>([]),[refresh,setRefresh]=useState(0);
 const key=JSON.stringify([user?.shopId,frequency,before,refresh]);
 const [result,setResult]=useState<{key:string;page:Page}|null>(null),[error,setError]=useState<string|null>(null);
 useEffect(()=>{setBefore(null);setBack([]);setResult(null);setError(null);},[user?.shopId]);
 useEffect(()=>{
  if(!allowed)return;
  const ctrl=new AbortController(),params=new URLSearchParams();
  if(frequency!=='all')params.set('frequency',frequency);if(before)params.set('before',before);
  fetch(config.apiUrl+'/reports/archive?'+params.toString(),{headers:{Authorization:'Bearer '+token},signal:ctrl.signal,cache:'no-store'})
   .then(async r=>{if(!r.ok)throw Error();const p:unknown=await r.json();if(!valid(p))throw Error();return p;})
   .then(page=>{if(!ctrl.signal.aborted){setResult({key,page});setError(null);}})
   .catch(()=>{if(!ctrl.signal.aborted)setError(key);});
  return()=>ctrl.abort();
 },[allowed,token,key,frequency,before]);
 const p=allowed&&result?.key===key?result.page:null;
 const money=(n:number|null|undefined,c:string|undefined)=>typeof n==='number'&&Number.isFinite(n)&&c&&Object.prototype.hasOwnProperty.call(CURRENCIES,c)?formatMoney(n,c):'Unavailable';
 return <section className="space-y-4">
  <div className="rounded-2xl border border-border bg-card p-5 sm:p-6"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-primary">SmartDuka Hyper Engine</p><h2 className="text-xl font-bold mt-1">Your business report archive</h2><p className="mt-2 max-w-xl text-sm text-muted-foreground">Open saved reports, review business performance and download a PDF. Reports appear after provider acceptance; this is not proof of inbox delivery.</p></div><Link href="/settings?tab=reports" className="rounded-lg border border-border px-3 py-2 text-sm font-semibold">Email preferences</Link></div></div>
  <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex flex-wrap gap-1" aria-label="Filter by frequency">{['all','daily','weekly','monthly'].map(f=><button key={f} type="button" aria-pressed={frequency===f} onClick={()=>{setFrequency(f);setBefore(null);setBack([]);}} className={'min-h-10 rounded-lg px-3 text-sm font-medium capitalize '+(frequency===f?'bg-primary text-primary-foreground':'border border-border bg-card')}>{f}</button>)}</div><button type="button" onClick={()=>setRefresh(v=>v+1)} className="flex min-h-10 items-center gap-2 rounded-lg border border-border px-3 text-sm"><RefreshCw className="h-4 w-4"/>Refresh</button></div>
  {!allowed?<p className="rounded-xl border p-4 text-sm">Sign in to an active shop as an administrator to view saved reports.</p>:error===key?<p role="alert" className="rounded-xl border p-4 text-sm">Reports could not be loaded. Use Refresh to try again.</p>:!p?<p role="status" className="rounded-xl border p-4 text-sm">Loading your reports…</p>:p.items.length===0?<div className="rounded-2xl border border-dashed p-8 text-center"><CalendarDays className="mx-auto h-8 w-8 text-muted-foreground"/><h3 className="mt-3 font-semibold">No saved reports yet</h3><p className="mt-1 text-sm text-muted-foreground">Reports with saved snapshots will appear here when scheduled delivery is accepted. Older reports without snapshots are not listed.</p><Link href="/settings?tab=reports" className="mt-4 inline-block text-sm font-semibold text-primary">Review report preferences</Link></div>:<div className="grid gap-3 sm:grid-cols-2">{p.items.map(r=><Link key={r.id} href={'/admin/reports/digest/'+r.id} className="block min-w-0 rounded-2xl border border-border bg-card p-4 hover:border-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"><div className="flex items-start gap-3"><FileText className="mt-1 h-5 w-5 shrink-0 text-primary"/><div className="min-w-0 flex-1"><p className="text-xs font-semibold uppercase text-muted-foreground">{r.frequency} report</p><h3 className="font-bold break-words">{r.periodLabel||r.periodKey}</h3><p className="text-xs text-muted-foreground">{r.status==='delivered'?'Delivery confirmed':'Provider accepted'}</p></div><ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground"/></div><div className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-3"><div><p className="text-xs text-muted-foreground">Billed sales</p><p className="font-semibold break-words">{money(r.billedRevenue,r.currency)}</p></div><div><p className="text-xs text-muted-foreground">Gross profit</p><p className="font-semibold break-words">{money(r.grossProfit,r.currency)}</p></div></div><p className="mt-3 text-xs text-muted-foreground">{typeof r.orders==='number'?r.orders+' recorded orders':'Order count unavailable'} · {r.highPriority===null?'Priority count unavailable':r.highPriority+' high-priority reviews'}</p></Link>)}</div>}
  {p&&<div className="flex justify-between gap-2"><button type="button" disabled={!back.length} className="rounded-lg border px-4 py-2 text-sm disabled:opacity-40" onClick={()=>{setBefore(back[back.length-1]??null);setBack(b=>b.slice(0,-1));}}>Previous</button><button type="button" disabled={!p.nextCursor} className="rounded-lg border px-4 py-2 text-sm disabled:opacity-40" onClick={()=>{setBack(b=>[...b,before]);setBefore(p.nextCursor);}}>Older reports</button></div>}
 </section>;
}
