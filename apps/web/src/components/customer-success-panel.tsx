'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle, Button } from '@smartduka/ui';
import { config } from '@/lib/config';

type Row = {
  shopId: string;
  name: string;
  registeredAt: string;
  saleReadyProduct: boolean;
  paidSale: boolean;
  lastObservedBusinessActivity: string | null;
  stage: 'first_product' | 'first_sale' | 'selling_recent_activity' | 'selling_no_recent_activity';
};
type Snapshot = { asOf: string; activityWindowDays: number; rows?: Row[]; row?: Row; moreShops?: boolean; unavailable?: number; limit?: number };
const guidance: Record<Row['stage'], string> = {
  first_product: 'Offer product setup assistance',
  first_sale: 'Offer checkout guidance',
  selling_recent_activity: 'Business activity recorded',
  selling_no_recent_activity: 'No recent business activity recorded',
};

export function CustomerSuccessPanel({ token, shopId }: { token: string | null | undefined; shopId?: string }) {
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError(false);
    if (!token) return () => controller.abort();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    const endpoint = '/super-admin/customer-success/shops' + (shopId ? '/' + encodeURIComponent(shopId) : '');
    let active = true;
    void fetch(config.apiUrl + endpoint, { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', signal: controller.signal })
      .then(async res => {
        if (!res.ok) throw new Error('Unavailable');
        const snapshot = await res.json() as Snapshot;
        if (active) setData(snapshot);
      }).catch(() => { if (active) setError(true); })
      .finally(() => window.clearTimeout(timeout));
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); };
  }, [token, shopId, refresh]);
  const rows = data?.row ? [data.row] : data?.rows ?? [];
  return (
    <Card className="min-w-0">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <CardTitle>Customer success</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">{shopId ? 'Current setup and recent business-use evidence' : 'Newest 20 active shops · current evidence, not a historical cohort'}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setRefresh(v => v + 1)}>Refresh</Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {error ? <p role="alert" className="text-sm text-muted-foreground">Customer success information unavailable. Refresh to try again.</p> :
         !data ? <p role="status" className="text-sm text-muted-foreground">Checking setup and activity…</p> : <>
          {!shopId && <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Shops checked', rows.length],
              ['Sale-ready product', rows.filter(r => r.saleReadyProduct).length],
              ['Paid sale recorded', rows.filter(r => r.paidSale).length],
              ['Recent business use', rows.filter(r => r.lastObservedBusinessActivity).length],
            ].map(([label, value]) => <div key={label} className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="text-xl font-semibold">{value}</p></div>)}
          </div>}
          {data.unavailable ? <p className="text-sm text-muted-foreground">{data.unavailable} shop snapshots unavailable; counts exclude them.</p> : null}
          {data.moreShops && <p className="text-xs text-muted-foreground">More active shops exist. Open individual shop details for their evidence.</p>}
          {rows.length === 0 && <p className="text-sm text-muted-foreground">No available shop snapshots.</p>}
          <div className="divide-y">
            {rows.map(row => <div key={row.shopId} className="grid min-w-0 gap-2 py-3 sm:grid-cols-[1fr_1fr]">
              <div className="min-w-0">
                {shopId ? <p className="font-semibold break-words">{row.name}</p> : <Link href={'/super-admin/shops/' + row.shopId} className="font-semibold break-words text-primary hover:underline">{row.name}</Link>}
                <p className="text-sm text-muted-foreground">{guidance[row.stage]}</p>
              </div>
              <div className="space-y-1 text-sm">
                <p>Sale-ready product: {row.saleReadyProduct ? 'Yes' : 'Not observed'}</p>
                <p>Paid sale: {row.paidSale ? 'Yes' : 'Not observed'}</p>
                <p className="text-muted-foreground">Business activity: {row.lastObservedBusinessActivity ? new Date(row.lastObservedBusinessActivity).toLocaleDateString() : 'None observed in last 30 days'}</p>
              </div>
            </div>)}
          </div>
          <p className="text-xs text-muted-foreground">Based on current qualifying records and logged business actions in the last {data.activityWindowDays} days. Missing evidence does not prove inactivity or abandonment. No messages are sent. Checked {new Date(data.asOf).toLocaleString()}.</p>
        </>}
      </CardContent>
    </Card>
  );
}
