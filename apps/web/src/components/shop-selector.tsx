'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Search, Check, Clock, Store, X } from 'lucide-react';
import { getRecentShops } from '@/lib/device-memory';

interface Shop {
  id: string;
  shopId?: string;
  name: string;
  status?: 'pending' | 'verified' | 'active' | 'suspended';
  demoMode?: boolean;
  demoExpiresAt?: string;
}
interface ShopSelectorProps {
  shops: Shop[];
  selectedShopId: string;
  onShopChange: (shopId: string) => void;
  disabled?: boolean;
  label?: string;
  placeholder?: string;
}

export function ShopSelector({shops,selectedShopId,onShopChange,disabled,label='Select Your Shop',placeholder='Choose a shop...'}:ShopSelectorProps){
 const id=useId(), trigger=useRef<HTMLButtonElement>(null);
 const [open,setOpen]=useState(false),[query,setQuery]=useState(''),[recent,setRecent]=useState<string[]>([]);
 useEffect(()=>{setRecent(getRecentShops().map(s=>s.id));},[]);
 const selected=shops.find(s=>s.id===selectedShopId);
 const eligible=(s:Shop)=>s.status!=='suspended';
 const term=query.trim().toLocaleLowerCase();
 const matches=shops.filter(s=>s.name.toLocaleLowerCase().includes(term)||(s.shopId??'').toLocaleLowerCase().includes(term)||s.id.toLowerCase().includes(term));
 const recentRows=term?[]:recent.map(id=>matches.find(s=>s.id===id)).filter((s):s is Shop=>!!s&&eligible(s)).slice(0,3);
 const allRows=matches.filter(s=>!recentRows.some(r=>r.id===s.id)).sort((a,b)=>a.name.localeCompare(b.name));
 const choose=(s:Shop)=>{if(disabled||!eligible(s))return;onShopChange(s.id);setOpen(false);setQuery('');trigger.current?.focus();};
 const initials=(name:string)=>name.trim().split(/\s+/).slice(0,2).map(s=>Array.from(s)[0]?.toUpperCase()??'').join('')||'S';
 const description=(s:Shop)=>s.status==='suspended'?'Unavailable':s.status==='pending'||s.demoMode?'Trial workspace':recent.includes(s.id)?'Recently signed in':'Shop workspace';
 const avatar=(s:Shop|undefined)=><span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-primary/15 bg-primary/10 font-bold text-primary">{s?initials(s.name):<Store className="h-5 w-5"/>}</span>;
 const rows=(items:Shop[])=>items.map(s=><button key={s.id} type="button" disabled={disabled||!eligible(s)} aria-current={s.id===selectedShopId?'true':undefined} onClick={()=>choose(s)} className={`flex min-h-16 w-full items-center gap-3 rounded-xl border px-3 py-2 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50 ${s.id===selectedShopId?'border-primary/40 bg-primary/5':'border-transparent hover:bg-muted/60'}`}>
  {avatar(s)}<span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold text-foreground">{s.name}</span><span className="block text-xs text-muted-foreground">{description(s)}</span></span>{s.id===selectedShopId&&<Check aria-hidden="true" className="h-5 w-5 shrink-0 text-primary"/>}
 </button>);
 return <div className="space-y-2" onKeyDown={e=>{if(e.key==='Escape'&&open){e.stopPropagation();setOpen(false);setQuery('');trigger.current?.focus();}}}>
  <span id={id+'-label'} className="block text-sm font-medium text-foreground">{label}</span>
  <button ref={trigger} type="button" disabled={disabled} aria-expanded={open} aria-controls={open?id+'-options':undefined} aria-labelledby={id+'-label '+id+'-value'} onClick={()=>setOpen(v=>!v)} className={`flex min-h-[72px] w-full items-center gap-3 rounded-2xl border bg-card p-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50 ${open?'border-primary ring-2 ring-primary/10':'border-border hover:border-primary/50'}`}>
   {avatar(selected)}<span id={id+'-value'} className="min-w-0 flex-1"><span className="block break-words text-base font-semibold text-foreground">{selected?.name??placeholder}</span><span className="mt-0.5 block text-xs text-muted-foreground">{selected?description(selected):'Find your shop to continue'}</span></span><ChevronDown aria-hidden="true" className={`h-5 w-5 shrink-0 text-muted-foreground transition-transform ${open?'rotate-180':''}`}/>
  </button>
  {open&&<section id={id+'-options'} aria-label="Shop choices" className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
   <div className="border-b border-border p-3"><div className="relative"><Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"/><input aria-label="Search shops" placeholder="Search shops..." value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}} disabled={disabled} className="min-h-12 w-full rounded-xl border border-border bg-background pl-10 pr-11 text-base text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"/>{query&&<button type="button" aria-label="Clear shop search" onClick={()=>setQuery('')} className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground"><X className="h-4 w-4"/></button>}</div></div>
   <div className="max-h-[min(22rem,48dvh)] space-y-2 overflow-y-auto overscroll-contain p-2">
    {recentRows.length>0&&<div><p className="flex items-center gap-1.5 px-3 pb-1 pt-1 text-xs font-semibold text-muted-foreground"><Clock className="h-3.5 w-3.5"/>Recent shops</p>{rows(recentRows)}</div>}
    {allRows.length>0&&<div><p className="px-3 pb-1 pt-1 text-xs font-semibold text-muted-foreground">{term?'Search results':'All shops'}</p>{rows(allRows)}</div>}
    {matches.length===0&&<p role="status" className="px-3 py-8 text-center text-sm text-muted-foreground">No matching shops. Check the name or ask your shop administrator.</p>}
   </div>
   <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">Choose your own shop. Your account or cashier PIN is still required.</p>
  </section>}
 </div>;
}
