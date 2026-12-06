'use client';
import { useEffect,useRef,useState,FormEvent } from 'react';
import { Button,Input } from '@smartduka/ui';
import { config } from '@/lib/config';
import { POSHomeNotice } from '@/components/pos-home-ui';
import { formatMoney } from '@/lib/currency';
import { CashRepaymentDraft,makeCashDraft,readCashDraft,confirmedCashDraft } from '@/lib/invoice-repayment';

type Target={id:string;number:string;customer:string;currency:string|null;balance:number|null};
export function CustomerCashRepayment({token,shopId,actor,target,eligible,onClose,onSaved}:{token:string;shopId:string;actor:string;target:Target|null;eligible:boolean;onClose:()=>void;onSaved:()=>void}){
 const key='smartduka:invoice-cash-draft:'+shopId+':'+actor;
 const [ready,setReady]=useState(false),[draft,setDraft]=useState<CashRepaymentDraft|null>(null),[amount,setAmount]=useState(''),[confirm,setConfirm]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false),[blocked,setBlocked]=useState(false);
 const lock=useRef(false),live=useRef(true);
 useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 useEffect(()=>{
  try{const raw=sessionStorage.getItem(key);if(raw)setDraft(readCashDraft(raw));}
  catch{setBlocked(true);setError('Saved repayment could not be recovered. Review the recorded invoice with support before attempting another payment.');}
  finally{setReady(true);}
 },[key]);
 useEffect(()=>{setAmount('');setConfirm(false);},[target?.id]);
 async function submit(e:FormEvent){
  e.preventDefault();if(lock.current||!ready||blocked)return;
  let pending=draft;
  try{
   if(!pending){
    if(!eligible||!target||!target.currency||target.balance===null||!confirm)return;
    pending=makeCashDraft(target.id,crypto.randomUUID(),target.currency,amount.trim(),target.balance);
    sessionStorage.setItem(key,JSON.stringify(pending));setDraft(pending);
   }
  }catch(e){setError(e instanceof Error?e.message:'Unable to save retry identity');return;}
  lock.current=true;setBusy(true);setError('');
  try{
   const {invoiceId,...body}=pending;
   const r=await fetch(config.apiUrl+'/sales/invoices/'+encodeURIComponent(invoiceId)+'/payment',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
   if(!r.ok)throw new Error();
   if(!confirmedCashDraft(await r.json(),pending,actor,shopId))throw new Error();
   sessionStorage.removeItem(key);
   if(live.current){setDraft(null);setAmount('');setConfirm(false);onSaved();}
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
 <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirm} disabled={busy||!eligible} onChange={e=>setConfirm(e.target.checked)}/><span>I have received this cash and checked it has not already been recorded.</span></label>
 </>}
 <p className="text-xs text-muted-foreground">This records an existing receipt only. It does not charge the customer or create another sale.</p>
 <div className="flex flex-wrap gap-2"><Button type="submit" disabled={busy||(!draft&&(!eligible||!confirm))}>{busy?'Recording…':draft?'Retry saved repayment':'Record received cash'}</Button>{!draft&&<Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>}</div>
 </form>}
 </section>;
}
