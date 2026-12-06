'use client';
import { useEffect,useRef,useState } from 'react';
import Link from 'next/link';
import { Button,Input } from '@smartduka/ui';
import { AuthGuard } from '@/components/auth-guard';
import { useAuth } from '@/lib/auth-context';
import { config } from '@/lib/config';
import { POSHomeNotice } from '@/components/pos-home-ui';
type Snapshot={productId:string;name:string;systemQuantity:number;observedUpdatedAt:string};
type Draft=Snapshot&{requestId:string;physicalCount:number};
const oid=/^[a-f0-9]{24}$/i;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const valid=(x:any):x is Snapshot=>!!x&&typeof x.productId==='string'&&oid.test(x.productId)&&typeof x.name==='string'&&Number.isSafeInteger(x.systemQuantity)&&x.systemQuantity>=0&&typeof x.observedUpdatedAt==='string'&&Number.isFinite(Date.parse(x.observedUpdatedAt));
const draftValid=(x:any):x is Draft=>!!x&&typeof x.requestId==='string'&&uuid.test(x.requestId)&&Number.isSafeInteger(x.physicalCount)&&x.physicalCount>=0&&valid(x);
function Form({token,shopId,actor}:{token:string;shopId:string;actor:string}){
 const key='smartduka:stocktake:'+shopId+':'+actor;
 const [id,setId]=useState(''),[snap,setSnap]=useState<Snapshot|null>(null),[qty,setQty]=useState(''),[draft,setDraft]=useState<Draft|null>(null),[ready,setReady]=useState(false),[blocked,setBlocked]=useState(false),[confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const lock=useRef(false),live=useRef(true);
 useEffect(()=>{live.current=true;const initial=new URLSearchParams(window.location.search).get('productId');if(initial&&oid.test(initial))setId(initial);try{const raw=localStorage.getItem(key);if(raw){const d=JSON.parse(raw);if(!draftValid(d))throw new Error();setDraft(d);}}catch{setBlocked(true);setMessage('Saved count unavailable. Review reconciliation history before recording again.');}finally{setReady(true);}return()=>{live.current=false;};},[key]);
 async function load(){
  if(lock.current||draft||!oid.test(id.trim()))return;lock.current=true;setBusy(true);setSnap(null);setQty('');setConfirm(false);setMessage('');
  try{const r=await fetch(config.apiUrl+'/inventory/reconciliation/snapshot/'+encodeURIComponent(id.trim()),{headers:{Authorization:'Bearer '+token},cache:'no-store'});if(!r.ok)throw new Error();const x=await r.json();if(!valid(x)||x.productId.toLowerCase()!==id.trim().toLowerCase())throw new Error();if(live.current)setSnap(x);}
  catch{if(live.current)setMessage('Snapshot unavailable. Verify product ID and stock scope.');}
  finally{lock.current=false;if(live.current)setBusy(false);}
 }
 async function submit(){
  if(lock.current||!ready||blocked)return;
  let d=draft;
  if(!d){if(!snap||!confirm||!/^\d{1,15}$/.test(qty)||!Number.isSafeInteger(Number(qty)))return;d={...snap,physicalCount:Number(qty),requestId:crypto.randomUUID()};try{localStorage.setItem(key,JSON.stringify(d));setDraft(d);}catch{setMessage('Unable to retain retry identity; count not submitted.');return;}}
  lock.current=true;setBusy(true);setMessage('');
  try{const {name,...body}=d;const r=await fetch(config.apiUrl+'/inventory/reconciliation',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});if(!r.ok)throw new Error();const x=await r.json();
   if(x?.requestId!==d.requestId||x.productId!==d.productId||x.reconcililedBy!==actor||x.systemQuantity!==d.systemQuantity||x.physicalCount!==d.physicalCount||x.observedUpdatedAt!==d.observedUpdatedAt||x.variance!==d.physicalCount-d.systemQuantity)throw new Error();
   localStorage.removeItem(key);if(live.current){setDraft(null);setSnap(null);setConfirm(false);setQty('');setMessage('Physical count and stock adjustment confirmed. Obtain a new snapshot for another count.');}
  }catch{if(live.current)setMessage('Count not confirmed. Retry the exact saved request; if the snapshot is stale, review reconciliation history and contact support before clearing it.');}
  finally{lock.current=false;if(live.current)setBusy(false);}
 }
 return <section className="rounded-2xl border border-border bg-card p-4 space-y-3">
 {message&&<POSHomeNotice title="Stocktake status">{message}</POSHomeNotice>}
 {!ready||blocked?null:draft?<><p className="font-semibold">Saved count awaiting confirmation</p><p className="text-sm">{draft.name}: system {draft.systemQuantity}, physical {draft.physicalCount}</p><Button disabled={busy} onClick={submit}>{busy?'Checking…':'Retry saved count'}</Button></>:<>
 <label className="block text-sm font-medium">Product record ID<Input className="mt-1" value={id} disabled={busy} onChange={e=>{setId(e.target.value);setSnap(null);setConfirm(false);setQty('');}} placeholder="24-character product ID"/></label><Button variant="outline" disabled={busy||!oid.test(id.trim())} onClick={load}>Load stock snapshot</Button>
 {snap&&<><p className="font-semibold">{snap.name} · Recorded stock {snap.systemQuantity}</p><label className="block text-sm font-medium">Physical quantity (whole pieces)<Input className="mt-1" inputMode="numeric" value={qty} disabled={busy} onChange={e=>setQty(e.target.value)}/></label><label className="flex gap-2 text-sm"><input type="checkbox" checked={confirm} disabled={busy} onChange={e=>setConfirm(e.target.checked)}/>I checked the physical shared stock against this snapshot.</label><Button disabled={busy||!confirm||!/^\d{1,15}$/.test(qty)} onClick={submit}>Record confirmed physical count</Button></>}
 </>}
 </section>;
}
function Stocktake(){
 const {token,shop,user,isDemoMode}=useAuth();const allowed=!!token&&!!shop?.id&&!!user?.sub&&user.role==='admin'&&shop.status==='active'&&!isDemoMode;
 return <main className="bg-background py-6"><div className="container max-w-2xl space-y-4"><Link href="/admin/inventory-risk" className="text-sm font-semibold text-primary">Back to inventory risk review</Link><h1 className="text-2xl font-bold">Physical stocktake</h1><POSHomeNotice title="Shared whole-piece stock only">Open a product's detail page and choose Physical stocktake, or enter its record ID here. Count against the loaded snapshot; a changed snapshot must not overwrite newer stock. This records a correction, not a disposal or a financial loss. A saved unconfirmed request is retained on this device for exact retry.</POSHomeNotice>{allowed&&token&&shop?.id&&user?.sub?<Form key={shop.id+':'+user.sub} token={token} shopId={shop.id} actor={user.sub}/>:<POSHomeNotice title="Unavailable">Active shop administrator required.</POSHomeNotice>}<Link href="/admin/products" className="text-sm font-semibold text-primary">Open products</Link></div></main>;
}
export default function StocktakePage(){return <AuthGuard requiredRole="admin"><Stocktake/></AuthGuard>;}
