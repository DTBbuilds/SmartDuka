'use client';

import Link from 'next/link';
import { CheckCircle2, Circle, ArrowRight, RefreshCw } from 'lucide-react';
import { Button } from '@smartduka/ui';
import { FIRST_PRODUCT_PATH } from '@/lib/first-product-setup';
import { setupSteps, setupComplete, type SetupJourney } from '@/lib/setup-journey';

export function BusinessSetupJourney({ journey, loading, error, retry, branchReady, online }: {
  journey: SetupJourney | null; loading: boolean; error: boolean; retry: () => void; branchReady: boolean; online: boolean;
}) {
  if (journey && setupComplete(journey) && !error && online) return null;
  const steps = journey ? setupSteps(journey) : [];
  const complete = steps.filter(s => s.done === true).length;
  const current = steps.find(s => s.done !== true);
  const href = !journey?.approved || !online ? undefined :
    current?.id === 'product' ? FIRST_PRODUCT_PATH :
    current?.id === 'sale' && branchReady ? '/pos' :
    current?.id === 'close' ? '/admin/reconciliation' : undefined;
  return (
    <section aria-labelledby="business-setup-title" className="rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="business-setup-title" className="text-base font-bold">Your business setup</h2>
          <p className="mt-1 text-sm text-muted-foreground">Shop-wide progress from your saved business records.</p>
        </div>
        {journey && !error && online && <span className="text-sm font-semibold text-primary">{complete} of {steps.length} confirmed</span>}
      </div>
      {loading ? <p role="status" className="mt-3 text-sm text-muted-foreground">Checking setup progress…</p> :
        error || !journey || !online ? <div className="mt-3 space-y-2">
          <p role="status" className="text-sm text-muted-foreground">Setup progress unavailable. Reconnect or retry to check your records.</p>
          <Button variant="outline" type="button" onClick={retry} disabled={!online}><RefreshCw className="mr-2 h-4 w-4" />Retry</Button>
        </div> : <>
          <div role="progressbar" aria-label="Confirmed setup steps" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={complete} className="mt-4 h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary" style={{ width: (complete / steps.length * 100) + '%' }} />
          </div>
          <ol className="mt-4 space-y-3">
            {steps.map(s => <li key={s.id} className="flex items-center gap-3 text-sm">
              {s.done === true ? <CheckCircle2 aria-hidden="true" className="h-5 w-5 shrink-0 text-primary" /> : <Circle aria-hidden="true" className="h-5 w-5 shrink-0 text-muted-foreground" />}
              <span className="flex-1 font-medium">{s.label}</span>
              <span className="text-xs text-muted-foreground">{s.done === true ? 'Confirmed' : s.done === null ? 'Not available' : 'To do'}</span>
            </li>)}
          </ol>
          {!journey.approved && <p className="mt-4 text-sm text-muted-foreground">Workspace access is not yet active. Contact support if you need assistance.</p>}
          {journey.approved && current?.id === 'sale' && !branchReady && <p className="mt-4 text-sm text-muted-foreground">Select your operating branch and check available stock before selling.</p>}
          {href && <Link href={href} className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">{current?.id === 'product' ? 'Add product' : current?.id === 'sale' ? 'Open POS' : 'Review reconciliation'}<ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>}
        </>}
    </section>
  );
}
