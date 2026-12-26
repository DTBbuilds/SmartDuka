'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Package, RefreshCw } from 'lucide-react';
import { config } from '@/lib/config';
import { dashboardStock, STOCK_PREVIEW_LIMIT, type DashboardStock } from '@/lib/dashboard-stock';
import { readDashboardJson } from '@/lib/dashboard-reads';
import { POSHomeNotice } from './pos-home-ui';

export function DashboardStockAlerts({ shopId, token, branchId, branchName, online, ready, reload, retry }: {
  shopId: string;
  token: string;
  branchId?: string;
  branchName?: string;
  online: boolean;
  ready: boolean;
  reload: number;
  retry: () => void;
}) {
  const scope = JSON.stringify([shopId, branchId, reload]);
  const [result, setResult] = useState<{ scope: string; data: DashboardStock | null } | null>(null);
  useEffect(() => {
    if (!ready || !online) { setResult(null); return; }
    const controller = new AbortController();
    const query = new URLSearchParams({ status: 'active', limit: String(STOCK_PREVIEW_LIMIT) });
    if (branchId) query.set('branchId', branchId);
    void readDashboardJson(config.apiUrl + '/inventory/products?' + query, controller.signal, token)
      .then(value => dashboardStock(value, !!branchId))
      .then(data => { if (!controller.signal.aborted) setResult({ scope, data }); })
      .catch(() => { if (!controller.signal.aborted) setResult({ scope, data: null }); });
    return () => controller.abort();
  }, [branchId, online, ready, scope, token]);

  const current = online && ready && result?.scope === scope ? result : null;
  const data = current?.data;
  const list = data ? [...data.out, ...data.low].slice(0, 8) : [];
  const stockHref = branchId ? '/admin/branch-inventory' : '/admin/products';

  return (
    <section aria-labelledby="dashboard-stock-alerts" className="rounded-2xl border border-border bg-card p-4 sm:p-6">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="dashboard-stock-alerts" className="flex items-center gap-2 text-base font-bold"><Package className="h-5 w-5 text-primary" aria-hidden="true" /> Stock alerts</h2>
          <p className="mt-1 text-sm text-muted-foreground">{branchId ? branchName ?? 'Selected branch' : 'Shared stock'} · Active products</p>
        </div>
        <button type="button" onClick={retry} disabled={!ready || !online || !current} className="inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm font-medium disabled:opacity-50">
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Refresh stock
        </button>
      </div>
      {!online || !ready ? (
        <POSHomeNotice title="Stock alerts unavailable" tone="warning">Reconnect or confirm the operating branch to review current stock.</POSHomeNotice>
      ) : !current ? <p role="status" className="text-sm text-muted-foreground">Checking current stock…</p>
      : !data ? <POSHomeNotice title="Stock alerts couldn’t load" tone="warning">Refresh stock to try again. This does not mean stock is clear.</POSHomeNotice>
      : <>
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg bg-destructive/10 p-3"><p className="text-sm font-medium">Out of stock</p><p className="text-xl font-bold">{data.checked === 0 && data.excluded ? '—' : data.out.length}</p></div>
          <div className="rounded-lg bg-amber-500/10 p-3"><p className="text-sm font-medium">Low stock</p><p className="text-xl font-bold">{data.checked === 0 && data.excluded ? '—' : data.low.length}</p></div>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{data.checked} product records checked. {data.limited ? 'Only the latest 200 active products were scanned. ' : ''}{data.excluded ? `${data.excluded} records need a separate branch, variant or quantity review. ` : ''}Counts apply only to checked records.</p>
        {list.length > 0 ? <ul className="mt-3 divide-y">
          {list.map(item => <li key={item.id} className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span className="min-w-0 break-words font-medium">{item.name}</span>
            <span className="text-muted-foreground">{item.stock === 0 ? 'Out of stock' : `${item.stock} left · threshold ${item.threshold}`}</span>
          </li>)}
        </ul> : <p className="mt-3 text-sm text-muted-foreground">{data.checked ? 'No stock warnings in the records checked.' : 'No comparable stock records to check.'}</p>}
      </>}
      <Link href={stockHref} className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold text-primary underline-offset-2 hover:underline">Review inventory</Link>
    </section>
  );
}
