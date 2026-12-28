'use client';
import {useEffect,useRef,useState} from 'react';
import {Button,Card,CardContent,CardHeader,CardTitle,Input} from '@smartduka/ui';
import {config} from '@/lib/config';

export function PochiSettings({shopId,token}:{shopId:string;token:string}){
 const [phone,setPhone]=useState(''),[saved,setSaved]=useState(''),[ready,setReady]=useState(false),[saving,setSaving]=useState(false),[message,setMessage]=useState(''),[retry,setRetry]=useState(0);
 const current=useRef<AbortController|null>(null);
 const endpoint=config.apiUrl+'/shop-settings/'+encodeURIComponent(shopId);
 const valid=/^(?:\+254[17]\d{8})?$/.test(phone.trim());
 useEffect(()=>{
  const ctrl=new AbortController();current.current=ctrl;setReady(false);setSaving(false);setPhone('');setSaved('');setMessage('');
  fetch(endpoint,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(10000)]),cache:'no-store'})
   .then(async r=>{if(!r.ok)throw Error();const d=await r.json();const value=d.pochiBusinessPhone??'';if(typeof value!=='string'||!/^(?:\+254[17]\d{8})?$/.test(value))throw Error();if(!ctrl.signal.aborted){setPhone(value);setSaved(value);setReady(true);}})
   .catch(()=>{if(!ctrl.signal.aborted)setMessage('Could not load Pochi configuration. Try again.');});
  return()=>ctrl.abort();
 },[endpoint,token,retry]);
 const save=async(e:React.FormEvent)=>{
  e.preventDefault();if(!ready||saving||!valid||!current.current)return;
  const ctrl=current.current,value=phone.trim();setSaving(true);setMessage('');
  try{const r=await fetch(endpoint,{method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({pochiBusinessPhone:value}),signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(10000)])});
   if(!r.ok)throw Error();const d=await r.json();if(d.pochiBusinessPhone!==value)throw Error();
   if(!ctrl.signal.aborted){setSaved(value);setPhone(value);setMessage(value?'Destination saved. Checkout recording is not enabled yet.':'Pochi destination removed.');}
  }catch{if(!ctrl.signal.aborted)setMessage('Unable to confirm save. Reload settings before making another change.');}
  finally{if(!ctrl.signal.aborted)setSaving(false);}
 };
 return <Card><CardHeader><CardTitle>Pochi la Biashara</CardTitle></CardHeader><CardContent>
  <form className="space-y-4" onSubmit={save}>
   <p className="text-sm text-muted-foreground">Merchant-declared business wallet destination. Saving does not verify wallet ownership or enable payments. This is not STK Push.</p>
   <div className="rounded-lg border border-border p-3 text-sm"><p className="font-medium">{ready?(saved?'Destination configured — unverified':'Not configured'):'Checking configuration'}</p><p className="text-muted-foreground">Checkout unavailable during this rollout.</p></div>
   <label htmlFor="pochi-destination" className="block text-sm font-semibold">Business mobile number (international format)</label>
   <Input id="pochi-destination" inputMode="tel" autoComplete="off" value={phone} maxLength={13} onChange={e=>setPhone(e.target.value)} disabled={!ready||saving} placeholder="+2547XXXXXXXX"/>
   <p className="text-xs text-muted-foreground">Only record a destination controlled by the authorised business. Leave blank to remove it. Never enter a PIN or password.</p>
   {!valid&&<p role="alert" className="text-sm text-destructive">Use a Kenyan mobile number in +254 format.</p>}
   <Button type="submit" disabled={!ready||saving||!valid||phone.trim()===saved}>{saving?'Saving…':'Save configuration'}</Button>
   <p role="status" className="text-sm">{message}</p>
   {!ready&&message&&<Button type="button" variant="outline" onClick={()=>setRetry(n=>n+1)}>Retry</Button>}
  </form>
 </CardContent></Card>;
}
