'use client';

import { useRef, useState } from 'react';
import { Button, Input } from '@smartduka/ui';
import { getCsrfToken } from '@/lib/secure-session';
import { config } from '@/lib/config';
import { formatMoney } from '@/lib/currency';

type Draft = {
  _id: string; shopId: string; invoiceNumber: string; customerName: string;
  customerPhone: string; dueDate: string; total: number; items: {name:string}[];
};

const marker = 'SmartDuka Deni v1';

function eligible(x: any, shopId: string): x is Draft {
  return x?.shopId === shopId && /^[a-f0-9]{24}$/i.test(x._id) &&
    x.notes === marker && x.type === 'sale' && !x.orderId && x.status === 'draft' &&
    x.currency === 'KES' && x.currencySource === 'shop_at_creation' &&
    x.paymentStatus === 'unpaid' && x.amountPaid === 0 && x.amountDue === x.total &&
    Number.isFinite(x.total) && x.total > 0 && typeof x.customerName === 'string' &&
    typeof x.customerPhone === 'string' && typeof x.dueDate === 'string' &&
    x.items?.length === 1 && typeof x.items[0]?.name === 'string';
}

export function DeniEntry({token,shopId,businessName,onIssued}:{
  token:string;shopId:string;businessName:string;onIssued:(number:string)=>void;
}) {
  const [drafts,setDrafts] = useState<Draft[]>([]);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const [review,setReview] = useState(false);
  const lock = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Africa/Nairobi'}).format(new Date());

  async function request(path:string, body?:object) {
    const csrf = getCsrfToken();
    const response = await fetch(config.apiUrl + '/sales/invoices' + path,{
      method:body ? 'POST' : 'GET', cache:'no-store', signal:AbortSignal.timeout(20000),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(csrf?{'X-CSRF-Token':csrf}:{})},
      body:body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) throw new Error();
    return response.json();
  }

  async function run(action:'create'|'recover'|'issue', draft?:Draft) {
    if (lock.current) return;
    lock.current=true;
    setBusy(true);
    setMessage('');
    try {
      if (action==='recover') {
        const rows = await request('?type=sale&status=draft&limit=100');
        if (!Array.isArray(rows)) throw new Error();
        const found = rows.filter(x=>eligible(x,shopId));
        setDrafts(found);
        setReview(found.length>0);
        setMessage('Found '+found.length+' Deni drafts in the latest 100 sale drafts. Check issued balances before creating another.');
      } else if (action==='create' && form.current && !review) {
        const data = new FormData(form.current);
        const read = (name:string)=>String(data.get(name)??'').trim();
        const name=read('customer'), phone=read('phone').replace(/[ -]/g,''), item=read('item');
        const price=read('amount'), due=read('due');
        if (!businessName || !name || !item || !/^(?:0|\+?254)[17]\d{8}$/.test(phone) ||
            !/^\d{1,9}(?:\.\d{1,2})?$/.test(price) || Number(price)<=0 || due<today) {
          setMessage('Check the customer, Kenyan mobile number, description, positive KES amount and due date.');
          return;
        }
        const check = await fetch(config.apiUrl+'/shops/my-shop',{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(12000)});
        if (!check.ok) throw new Error();
        const live = await check.json();
        if ((live._id??live.id)!==shopId || live.currency!=='KES' || live.status!=='active') {
          setMessage('New Deni records require an active shop using KES. Check your shop settings.');
          return;
        }
        setReview(true);
        const result=await request('',{type:'sale',businessName,customerName:name,customerPhone:phone,
          notes:marker,dueDate:due+'T12:00:00.000Z',items:[{name:item,quantity:1,unitPrice:Number(price)}]});
        if (!eligible(result,shopId) || result.total!==Number(price)) throw new Error();
        setDrafts([result]);
        setMessage('Check the draft below. The balance appears only after you confirm.');
      } else if (action==='issue' && draft && eligible(draft,shopId)) {
        const saved=await request('/'+draft._id+'/send',{});
        if (saved?._id!==draft._id || saved.shopId!==shopId || saved.total!==draft.total ||
            saved.currency!=='KES' || !['sent','viewed','overdue'].includes(saved.status)) throw new Error();
        onIssued(draft.invoiceNumber);
      }
    } catch {
      setMessage('Could not confirm the result. Refresh balances and check recent drafts before trying again.');
    } finally {
      lock.current=false;
      setBusy(false);
    }
  }

  return <details className="rounded-xl border bg-card p-4">
    <summary className="cursor-pointer font-semibold text-primary">New Deni record or recent drafts</summary>
    <p className="my-3 text-sm">For credit already given outside POS. This creates a standalone sale invoice. It doesn’t change stock, collect money or submit to KRA. Never re-enter a sale already recorded in SmartDuka.</p>
    <form ref={form} onSubmit={e=>{e.preventDefault();void run('create');}}>
      <fieldset disabled={busy||review} className="grid gap-3 text-sm sm:grid-cols-2">
        <label>Customer name<Input required name="customer" maxLength={80}/></label>
        <label>Mobile number<Input required type="tel" name="phone" placeholder="07… or 01…"/></label>
        <label className="sm:col-span-2">Goods or reference<Input required name="item" maxLength={140}/></label>
        <label>Amount owed (KES)<Input required name="amount" inputMode="decimal" placeholder="300.00"/></label>
        <label>Due date<Input required name="due" type="date" min={today}/></label>
        <Button type="submit">Save draft for review</Button>
      </fieldset>
    </form>
    <Button className="mt-3" type="button" variant="outline" disabled={busy} onClick={()=>void run('recover')}>Check recent drafts</Button>
    <p role="status" className="mt-2 text-sm">{busy?'Checking invoice records…':message}</p>
    {drafts.map(d=><article key={d._id} className="mt-3 space-y-2 rounded-lg border p-3 text-sm break-words">
      <strong>{d.customerName} · {d.customerPhone}</strong>
      <p>{d.invoiceNumber} · {d.items[0].name}</p>
      <p>{formatMoney(d.total,'KES')} due {d.dueDate.slice(0,10)}</p>
      <Button type="button" disabled={busy} onClick={()=>void run('issue',d)}>Confirm Deni invoice</Button>
    </article>)}
    {review && !busy && <button type="button" className="mt-3 min-h-11 underline" onClick={()=>{setReview(false);setDrafts([]);setMessage('Saved drafts remain unissued.');form.current?.reset();}}>Leave drafts unissued</button>}
  </details>;
}
