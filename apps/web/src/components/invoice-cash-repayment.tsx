'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {Button,Input} from '@smartduka/ui';
import {POSHomeNotice} from '@/components/pos-home-ui';
import {config} from '@/lib/config';
import {formatMoney} from '@/lib/currency';
import {getCsrfToken} from '@/lib/secure-session';
import {makeRepayment,restoreRepayment,confirmedRepayment,type RepayableInvoice,type RepaymentDraft} from '@/lib/invoice-repayment';

export function InvoiceCashRepayment({rows,shopId,actor,token,onSaved}:{rows:RepayableInvoice[];shopId:string;actor:string;token:string;onSaved:()=>void}){
 const key='smartduka:invoice-repayment:v1:'+shopId+':'+actor;
 const [pending,setPending]=useState<RepaymentDraft|null>(null),[ready,setReady]=useState(false);
 const [selected,setSelected]=useState(''),[amount,setAmount]=useState(''),[confirmed,setConfirmed]=useState(false);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 const locked=useRef(false);
 const generation=useRef<string|null>(null);
 const generationKey=key+':generation';
 const eligible=rows.filter(r=>r.repaymentEligible===true&&r.currency&&typeof r.balance==='number'&&r.balance>0);
 const row=eligible.find(r=>r.id===selected);
 useEffect(()=>{
   function restore(){
     try{
       const saved=localStorage.getItem(key);
       generation.current=localStorage.getItem(generationKey);
       setPending(saved?restoreRepayment(saved):null);
       setReady(typeof navigator.locks?.request==='function'&&typeof crypto.randomUUID==='function');
     }catch{setReady(false);setError('Saved repayment could not be restored. Review invoice history before recording again.');}
   }
   restore();
   function changed(event:StorageEvent){
     if(event.key!==key&&event.key!==generationKey&&event.key!==null)return;
     setSelected('');setAmount('');setConfirmed(false);
     restore();onSaved();
   }
   window.addEventListener('storage',changed);
   return()=>window.removeEventListener('storage',changed);
 },[key,generationKey,onSaved]);
 async function submit(event:FormEvent){
   event.preventDefault();
   if(!ready||locked.current||(!pending&&(!row||!confirmed)))return;
   locked.current=true;setBusy(true);setError('');setMessage('');
   try{
     await navigator.locks.request(key,{ifAvailable:true},async lock=>{
       if(!lock)throw new Error('Another tab is processing a repayment. Check its result before retrying.');
       const saved=localStorage.getItem(key);
       let draft:RepaymentDraft;
       if(saved){
         draft=restoreRepayment(saved);
         setPending(draft);
         if(!pending||JSON.stringify(draft)!==JSON.stringify(pending))throw new Error('A saved repayment was found. Review and retry that same submission.');
       }else{
         if(pending)throw new Error('Saved request changed in another tab. Refresh and review invoice history.');
         if(!row||!confirmed)return;
         if(localStorage.getItem(generationKey)!==generation.current){
           generation.current=localStorage.getItem(generationKey);
           setSelected('');setAmount('');setConfirmed(false);onSaved();
           throw new Error('Another tab changed the repayment record. Review the refreshed balance and confirm again.');
         }
         draft=makeRepayment(row,amount,crypto.randomUUID());
         // Invalidate confirmations in other tabs even after the pending draft is removed.
         localStorage.setItem(generationKey,draft.requestId);
         generation.current=draft.requestId;
         localStorage.setItem(key,JSON.stringify(draft));
         setPending(draft);
       }
       try{
         const csrf=getCsrfToken();
         const response=await fetch(config.apiUrl+'/sales/invoices/'+encodeURIComponent(draft.invoiceId)+'/payment',{
           method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(csrf?{'X-CSRF-Token':csrf}:{})},
           body:JSON.stringify({requestId:draft.requestId,currency:draft.currency,amount:draft.amount,method:'cash'}),
         });
         if(!response.ok||!confirmedRepayment(await response.json(),draft,shopId,actor))throw new Error();
         localStorage.removeItem(key);setPending(null);setAmount('');setSelected('');setConfirmed(false);
         setMessage('Cash repayment recorded: '+formatMoney(draft.amount,draft.currency)+'. Invoice balances are being refreshed.');
         onSaved();
       }catch{setError('Recording not confirmed. Review invoice history or retry this exact saved request. Do not record the cash again as a new payment.');}
     });
   }catch(e){setError(e instanceof Error?e.message:'Repayment unavailable. No new request should be entered until the previous record is checked.');}
   finally{locked.current=false;setBusy(false);}
 }
 return <section className="rounded-2xl border border-border bg-card p-4 space-y-3">
  <h2 className="font-bold">Record customer cash repayment</h2>
  <p className="text-sm text-muted-foreground">Only record cash already received against an eligible standalone invoice. This does not charge the customer or create a new sale.</p>
  {message&&<p role="status" className="text-sm font-medium text-primary">{message}</p>}
  {error&&<POSHomeNotice title="Review required" tone="warning">{error}</POSHomeNotice>}
  {!ready?<p className="text-sm text-muted-foreground">Recording unavailable until secure local request recovery is available.</p>:<form onSubmit={submit} className="space-y-3">
    {pending?<POSHomeNotice title="Saved repayment awaiting confirmation" tone="warning">{formatMoney(pending.amount,pending.currency)} · Invoice ID {pending.invoiceId}. Retry uses the same request identity, even if the invoice is no longer listed. Do not create another repayment for the same cash.</POSHomeNotice>:<>
      <label className="block text-sm font-medium">Invoice
        <select required disabled={busy} value={selected} onChange={e=>{setSelected(e.target.value);setAmount('');setConfirmed(false);}} className="mt-1 w-full min-h-11 rounded-md border border-input bg-background px-3 text-sm">
         <option value="">Choose an eligible invoice</option>
         {eligible.map(r=><option key={r.id} value={r.id}>{r.number} · {r.customer} · {formatMoney(r.balance!,r.currency!)} due</option>)}
        </select>
      </label>
      <label className="block text-sm font-medium">Cash amount ({row?.currency??'select invoice'})<Input className="mt-1" inputMode="decimal" maxLength={16} required disabled={!row||busy} value={amount} onChange={e=>{setAmount(e.target.value);setConfirmed(false);}} /></label>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" required checked={confirmed} disabled={!row||busy} onChange={e=>setConfirmed(e.target.checked)} className="mt-1"/>I confirm this cash has already been received for the selected invoice.</label>
    </>}
    <Button type="submit" disabled={busy||(!pending&&(!row||!amount.trim()||!confirmed))}>{busy?'Recording…':pending?'Retry same repayment':'Record cash repayment'}</Button>
  </form>}
 </section>;
}
