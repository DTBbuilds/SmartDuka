'use client';
import { FormEvent, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/lib/auth-context';
import { config } from '@/lib/config';
import { AuthGuard } from '@/components/auth-guard';
import { CURRENCIES, formatMoney } from '@/lib/currency';
import { Button, Input } from '@smartduka/ui';
import { POSHomeNotice } from '@/components/pos-home-ui';
import { Wallet } from 'lucide-react';

type Entry={_id:string;currency:string;minorAmount:number;description:string;category:string;method:string;status:'recorded'|'voided';recordedAt:string;voidReason?:string};
type Journal={date:string;today:string;timezone:string;currency:string;hasMore:boolean;entries:Entry[]};
type Draft={requestId:string;currency:string;amount:string;description:string;category:string;method:string};
const field='mt-1 w-full min-h-11 rounded-md border border-input bg-background px-3 text-sm';
const categories=['rent','utilities','transport','supplies','services','other'];
const methods=['cash','bank','card','mobile_money','other'];
function Expenses(){
 const {token,shop,isDemoMode}=useAuth();
 const [journal,setJournal]=useState<Journal|null>(null),[date,setDate]=useState(''),[reload,setReload]=useState(0);
 const [loading,setLoading]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState('');
 const [amount,setAmount]=useState(''),[description,setDescription]=useState(''),[category,setCategory]=useState('utilities'),[method,setMethod]=useState('cash');
 const [pending,setPending]=useState<Draft|null>(null),[busy,setBusy]=useState(false),[correction,setCorrection]=useState<{id:string;reason:string}|null>(null);
 const lock=useRef(false);
 const storageKey='smartduka:expense-draft:'+shop?.id;
 const allowed=!!token&&!!shop?.id&&shop.status==='active'&&!isDemoMode;
 useEffect(()=>{
   setPending(null);setJournal(null);setCorrection(null);setDate('');setError('');setMessage('');
   if(allowed){try{const saved=sessionStorage.getItem(storageKey);if(saved)setPending(JSON.parse(saved));}catch{setError('Saved submission could not be restored. Review the journal before recording again.');}}
 },[storageKey,allowed]);
 useEffect(()=>{
   setJournal(null);setError('');
   if(!allowed){setLoading(false);return;}
   const c=new AbortController();setLoading(true);
   void fetch(config.apiUrl+'/financial/expenses'+(date?'?date='+encodeURIComponent(date):''),{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:c.signal})
   .then(async r=>{if(!r.ok)throw new Error();const x=await r.json();if(!x||!Array.isArray(x.entries)||typeof x.date!=='string'||typeof x.today!=='string')throw new Error();return x as Journal;})
   .then(x=>{if(!c.signal.aborted)setJournal(x);}).catch(()=>{if(!c.signal.aborted)setError('Journal unavailable. Refresh before recording.');}).finally(()=>{if(!c.signal.aborted)setLoading(false);});
   return()=>c.abort();
 },[allowed,token,storageKey,date,reload]);
 const money=(e:Entry)=>Object.prototype.hasOwnProperty.call(CURRENCIES,e.currency)&&Number.isSafeInteger(e.minorAmount)?formatMoney(e.minorAmount/10**CURRENCIES[e.currency].decimals,e.currency):'Unavailable';
 async function submit(event:FormEvent){
   event.preventDefault();if(lock.current||!allowed||(!pending&&(!journal||!journal.currency)))return;
   const draft=pending??{requestId:crypto.randomUUID(),currency:journal!.currency,amount:amount.trim(),description:description.trim(),category,method};
   const currencyConfig=Object.prototype.hasOwnProperty.call(CURRENCIES,draft.currency)?CURRENCIES[draft.currency]:undefined;
   const fraction=draft.amount.split('.')[1]??'';
   if(!currencyConfig||!/^\d{1,12}(?:\.\d{1,3})?$/.test(draft.amount)||Number(draft.amount)<=0||fraction.length>currencyConfig.decimals||!draft.description.trim()||draft.description.length>160){setError('Enter a positive amount with the correct currency precision and a description.');return;}
   lock.current=true;setBusy(true);setError('');setMessage('');
   try{
     sessionStorage.setItem(storageKey,JSON.stringify(draft));setPending(draft);
     const r=await fetch(config.apiUrl+'/financial/expenses',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(draft)});
     if(!r.ok)throw new Error();
     const saved=await r.json();if(!saved?._id||saved.requestId!==draft.requestId)throw new Error();
     sessionStorage.removeItem(storageKey);setPending(null);setAmount('');setDescription('');setMessage('Expense record saved.');setDate('');setReload(v=>v+1);
   }catch{setError('Save not confirmed. Review the journal or retry the same saved submission. Do not enter it again as a new expense.');}
   finally{lock.current=false;setBusy(false);}
 }
 async function correct(){
   if(lock.current||!allowed||!correction?.reason.trim())return;
   lock.current=true;setBusy(true);setError('');
   try{
     const r=await fetch(config.apiUrl+'/financial/expenses/'+encodeURIComponent(correction.id)+'/correct',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({reason:correction.reason.trim()})});
     if(!r.ok)throw new Error();setCorrection(null);setMessage('Correction recorded. Original expense retained.');setReload(v=>v+1);
   }catch{setError('Correction not confirmed. Refresh the journal before retrying.');}
   finally{lock.current=false;setBusy(false);}
 }
 return <main className="min-w-0 bg-background py-6"><div className="container max-w-4xl space-y-5">
   <Link href="/admin" className="text-sm font-semibold text-primary">Back to command centre</Link>
   <header><h1 className="flex items-center gap-2 text-2xl font-bold"><Wallet aria-hidden="true" className="h-6 w-6 text-primary"/> Business expenses</h1><p className="mt-1 text-sm text-muted-foreground">Shop-wide journal of paid operating expenses, recorded by business day. Not a bank balance or payment service.</p></header>
   {!allowed?<POSHomeNotice title="Expense journal unavailable">An active shop admin account is required. Demo mode cannot record expenses.</POSHomeNotice>:<>
   {error&&<POSHomeNotice title="Review required" tone="error">{error}</POSHomeNotice>}
   {message&&<p role="status" className="text-sm font-medium text-primary">{message}</p>}
   <form onSubmit={submit} className="rounded-2xl border border-border bg-card p-4 space-y-3">
    <h2 className="font-bold">Record a paid operating expense</h2>
    <p className="text-sm text-muted-foreground">Only money already spent. Do not record inventory purchases or supplier debt here. Entries are dated when recorded.</p>
    {pending?<POSHomeNotice title="Saved submission awaiting confirmation">{pending.description} · {pending.currency} {pending.amount}. Retry preserves its request identity. To replace an incorrect draft, first confirm its record status; do not create another expense blindly.</POSHomeNotice>:<>
    <div className="grid gap-3 sm:grid-cols-2"><label className="text-sm font-medium">Amount ({journal?.currency??'currency unavailable'})<Input className="mt-1" inputMode="decimal" required value={amount} onChange={e=>setAmount(e.target.value)} placeholder="0.00" maxLength={16}/></label>
    <label className="text-sm font-medium">Category<select className={field} value={category} onChange={e=>setCategory(e.target.value)}>{categories.map(v=><option key={v} value={v}>{v}</option>)}</select></label>
    <label className="text-sm font-medium">Payment method<select className={field} value={method} onChange={e=>setMethod(e.target.value)}>{methods.map(v=><option key={v} value={v}>{v.replace('_',' ')}</option>)}</select></label>
    <label className="text-sm font-medium">Description<Input className="mt-1" required value={description} onChange={e=>setDescription(e.target.value)} maxLength={160}/></label></div></>}
    <Button type="submit" disabled={busy||(!pending&&(!journal||loading))}>{busy?'Saving…':pending?'Retry same submission':'Record expense'}</Button>
   </form>
   <section className="rounded-2xl border border-border bg-card p-4 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold">Expense journal</h2><div className="flex items-center gap-2"><label className="text-xs">Recorded date <Input type="date" value={date||journal?.date||''} max={journal?.today} onChange={e=>setDate(e.target.value)} /></label><Button variant="outline" type="button" onClick={()=>setReload(v=>v+1)} disabled={busy}>Refresh</Button></div></div>
    {journal&&<p className="text-xs text-muted-foreground">{journal.date} · {journal.timezone}{journal.hasMore?' · Showing latest 200 records only':''}</p>}
    {loading?<p role="status">Loading journal…</p>:!journal?<p>Journal unavailable.</p>:journal.entries.length===0?<p className="text-sm text-muted-foreground">No expenses recorded for this day.</p>:<ul className="divide-y divide-border">{journal.entries.map(e=><li key={e._id} className="py-3 space-y-2"><div className="flex justify-between gap-3"><div><p className="font-medium break-words">{e.description}</p><p className="text-xs text-muted-foreground">{e.category} · {e.method.replace('_',' ')} · {e.status}</p>{e.voidReason&&<p className="text-xs text-muted-foreground">Correction: {e.voidReason}</p>}</div><span className={'shrink-0 font-semibold '+(e.status==='voided'?'line-through text-muted-foreground':'')}>{money(e)}</span></div>
    {e.status==='recorded'&&(correction?.id===e._id?<div className="space-y-2"><p className="text-xs text-muted-foreground">Correct a mistaken entry only. This does not refund money.</p><Input aria-label="Correction reason" maxLength={160} value={correction.reason} onChange={event=>setCorrection({id:e._id,reason:event.target.value})}/><Button type="button" variant="outline" disabled={busy||!correction.reason.trim()} onClick={correct}>Confirm correction</Button> <Button type="button" variant="outline" disabled={busy} onClick={()=>setCorrection(null)}>Cancel</Button></div>:<Button type="button" variant="outline" disabled={busy} onClick={()=>setCorrection({id:e._id,reason:''})}>Correct entry</Button>)}</li>)}</ul>}
   </section>
   <p className="text-xs text-muted-foreground">This journal does not alter POS cash reconciliation, inventory, supplier accounts or profit reports.</p>
   </>}
 </div></main>;
}
export default function ExpensesPage(){return <AuthGuard requiredRole="admin"><Expenses/></AuthGuard>;}
