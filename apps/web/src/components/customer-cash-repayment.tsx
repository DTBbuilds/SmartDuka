'use client';
import { useEffect,useRef,useState,FormEvent } from 'react';
import { Button,Input } from '@smartduka/ui';
import { config } from '@/lib/config';
import { getCsrfToken } from '@/lib/secure-session';
import { POSHomeNotice } from '@/components/pos-home-ui';
import { formatMoney } from '@/lib/currency';
import { CashRepaymentDraft,makeCashDraft,readCashDraft,confirmedCashDraft } from '@/lib/invoice-repayment';

type Target={id:string;number:string;customer:string;currency:string|null;balance:number|null};
export function CustomerCashRepayment({token,shopId,actor,target,eligible,onClose,onSaved,onRefresh}:{token:string;shopId:string;actor:string;target:Target|null;eligible:boolean;onClose:()=>void;onSaved:()=>void;onRefresh:()=>void}){
 const key='smartduka:invoice-cash-draft:'+shopId+':'+actor;
 const [ready,setReady]=useState(false),[draft,setDraft]=useState<CashRepaymentDraft|null>(null),[amount,setAmount]=useState(''),[confirm,setConfirm]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false),[blocked,setBlocked]=useState(false);
 const lock=useRef(false),live=useRef(true);
 const generation=key+':generation',confirmedGeneration=useRef<string|null>(null);
 const readPending=()=>{
  const shared=localStorage.getItem(key),legacy=sessionStorage.getItem(key);
  const a=shared?readCashDraft(shared):null,b=legacy?readCashDraft(legacy):null;
  if(a&&b&&JSON.stringify(a)!==JSON.stringify(b))throw new Error('Conflicting saved repayments');
  return a??b;
 };
 useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 useEffect(()=>{
  const restore=()=>{
   try{setDraft(readPending());}
   catch{setBlocked(true);setError('Saved repayment could not be recovered. Review the recorded invoice with support before attempting another payment.');}
   finally{setReady(true);}
  };
  restore();
  const changed=(event:StorageEvent)=>{
   if(event.storageArea!==localStorage||!(event.key===null||event.key===key||event.key===generation))return;
   confirmedGeneration.current=null;setConfirm(false);setAmount('');restore();onRefresh();
  };
  window.addEventListener('storage',changed);
  return()=>window.removeEventListener('storage',changed);
 },[key,generation,onRefresh]);
 useEffect(()=>{setAmount('');setConfirm(false);confirmedGeneration.current=null;},[target?.id]);
 function changeConfirmation(checked:boolean){
  try{confirmedGeneration.current=checked?(localStorage.getItem(generation)??''):null;setConfirm(checked);}
  catch{setBlocked(true);setError('Unable to safely retain repayment confirmation.');}
 }
 async function submit(e:FormEvent){
  e.preventDefault();if(lock.current||!ready||blocked)return;
  if(!navigator.locks?.request){setError('This browser cannot safely coordinate repayment recording. Use an updated browser.');return;}
  lock.current=true;setBusy(true);setError('');
  try{
   await navigator.locks.request(key,{ifAvailable:true},async held=>{
    if(!held){if(live.current)setError('Another tab is recording a repayment. Review the saved submission before retrying.');return;}
    if(!live.current)return;
    let pending=readPending();
    if(pending){
     if(!draft||JSON.stringify(draft)!==JSON.stringify(pending)){setDraft(pending);setConfirm(false);return;}
    }else{
     if(draft||confirmedGeneration.current===null||confirmedGeneration.current!==(localStorage.getItem(generation)??'')){
      setDraft(null);setConfirm(false);setAmount('');onRefresh();return;
     }
     if(!eligible||!target||!target.currency||target.balance===null||!confirm)return;
     pending=makeCashDraft(target.id,crypto.randomUUID(),target.currency,amount.trim(),target.balance);
    }
    // Publish a fresh generation before the request. Other tabs must review
    // their current balance, even if the saved draft is cleared before they run.
    localStorage.setItem(generation,crypto.randomUUID());
    localStorage.setItem(key,JSON.stringify(pending));setDraft(pending);
    const {invoiceId,...body}=pending;
    const csrf=getCsrfToken();
    const r=await fetch(config.apiUrl+'/sales/invoices/'+encodeURIComponent(invoiceId)+'/payment',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(csrf?{'X-CSRF-Token':csrf}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
    if(!r.ok||!confirmedCashDraft(await r.json(),pending,actor,shopId))throw new Error('Recording not confirmed');
    // Clear legacy session witness first so a storage failure leaves the
    // shared witness available for exact replay.
    sessionStorage.removeItem(key);localStorage.removeItem(key);
    if(live.current){setDraft(null);setAmount('');setConfirm(false);confirmedGeneration.current=null;onSaved();}
   });
  }catch{if(live.current)setError('Recording not confirmed. Review the invoice or retry this exact saved submission. Do not enter the same cash as a new repayment.');}
  finally{lock.current=false;if(live.current)setBusy(false);}
 }
 if(!ready||(!target&&!draft&&!blocked))return null;
 return <section className="rounded-2xl border border-border bg-card p-4 space-y-3" aria-labelledby="cash-repayment-title">
 <h2 id="cash-repayment-title" className="font-bold">Record cash already received</h2>
 {error&&<POSHomeNotice title="Repayment review" tone="warning">{error}</POSHomeNotice>}
 {blocked?<p className="text-sm text-muted-foreground">Recording is blocked until the saved submission is reviewed.</p>:<form onSubmit={submit} className="space-y-3">
 {draft?<POSHomeNotice title="Saved repayment awaiting confirmation">Invoice ID {draft.invoiceId} · {formatMoney(draft.amount,draft.currency)}. Retry uses the original request identity, even if the invoice has been paid.</POSHomeNotice>:target&&<>
 <p className="text-sm">{target.number} · {target.customer} · Recorded balance {target.currency&&target.balance!==null?formatMoney(target.balance,target.currency):'unavailable'}</p>
 {!eligible&&<p className="text-sm text-muted-foreground">This invoice is no longer eligible. Refresh the records.</p>}
 <label className="block text-sm font-medium">Cash received ({target.currency})<Input className="mt-1" inputMode="decimal" value={amount} maxLength={16} required disabled={busy||!eligible} onChange={e=>setAmount(e.target.value)}/></label>
 <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirm} disabled={busy||!eligible} onChange={e=>changeConfirmation(e.target.checked)}/><span>I have received this cash and checked it has not already been recorded.</span></label>
 </>}
 <p className="text-xs text-muted-foreground">This records an existing receipt only. It does not charge the customer or create another sale.</p>
 <div className="flex flex-wrap gap-2"><Button type="submit" disabled={busy||(!draft&&(!eligible||!confirm))}>{busy?'Recording…':draft?'Retry saved repayment':'Record received cash'}</Button>{!draft&&<Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>}</div>
 </form>}
 </section>;
}
