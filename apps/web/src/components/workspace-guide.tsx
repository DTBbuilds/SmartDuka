'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BookOpen, ArrowRight, ChevronLeft, Package, ShoppingCart, ClipboardCheck, ChartNoAxesColumn } from 'lucide-react';
import { Button } from '@smartduka/ui';
import { FIRST_PRODUCT_PATH } from '@/lib/first-product-setup';
import { guideStorageKey, recommendedGuideStep } from '@/lib/workspace-guide';
import type { SetupJourney } from '@/lib/setup-journey';

const lessons = [
  { title: 'Build your product catalogue', icon: Package, body: 'Start with the products you actually sell. Enter the product name, selling price and actual stock. Add a barcode, cost or category when available.', detail: 'Have a spreadsheet already? Download the CSV template, fill in your own products, upload and review the preview before importing.', href: FIRST_PRODUCT_PATH, action: 'Add or import products' },
  { title: 'Make your first sale', icon: ShoppingCart, body: 'Open the POS, select the correct branch and add an available product to your cart. Check the quantities and total before checkout.', detail: 'Choose a payment method that is available for your shop. Only confirm payment you actually receive.', href: '/pos', action: 'Open POS' },
  { title: 'Close your business day', icon: ClipboardCheck, body: 'Review recorded sales and payments, count the cash actually held and check any differences before reconciliation.', detail: 'Never create a sale or adjustment just to complete this tutorial.', href: '/admin/reconciliation', action: 'Review reconciliation' },
  { title: 'Understand your business', icon: ChartNoAxesColumn, body: 'Use the dashboard and reports to review sales, stock and expenses. Keep your catalogue and costs up to date.', detail: 'Return to this guide whenever you need help. Your real setup progress is shown separately on the business setup checklist.', href: '/admin/analytics/sales', action: 'Explore sales reports' },
];

export function WorkspaceGuide({ shopId, actor, journey, ready, online, branchReady }: { shopId: string; actor: string; journey: SetupJourney | null; ready: boolean; online: boolean; branchReady: boolean }) {
  const key = guideStorageKey(shopId, actor);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    try { setSeen(localStorage.getItem(key) === 'seen'); }
    catch { setSeen(false); }
  }, [key]);
  // Always offer the guide; only automatically expand for a verified new catalogue.
  useEffect(() => {
    if (!ready || !journey?.approved || seen) return;
    try {
      if (localStorage.getItem(key) !== 'seen' && journey.product === false) {
        setStep(recommendedGuideStep(journey)); setOpen(true);
      }
    } catch { /* storage unavailable: manual help remains available */ }
  }, [key, journey, ready, seen]);

  function acknowledge() {
    setSeen(true);
    try { localStorage.setItem(key, 'seen'); } catch { /* optional local preference */ }
  }
  function close() { acknowledge(); setOpen(false); }
  function start() { setStep(recommendedGuideStep(journey)); setOpen(true); }
  const lesson = lessons[step];
  const Icon = lesson.icon;
  const canNavigate = ready && !!journey?.approved && online && (step !== 1 || (journey.product === true && branchReady));
  return (
    <section aria-labelledby="workspace-guide-title" className="rounded-2xl border border-primary/25 bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 id="workspace-guide-title" className="flex items-center gap-2 font-bold"><BookOpen aria-hidden="true" className="h-5 w-5 text-primary" /> SmartDuka guide</h2>
          <p className="mt-1 text-sm text-muted-foreground">{seen ? 'Step-by-step help whenever you need it.' : 'New: guided product setup and a simpler way to learn your workspace.'}</p>
        </div>
        <Button variant="outline" type="button" onClick={open ? close : start} className="min-h-11">{open ? 'Close guide' : 'Open guide'}</Button>
      </div>
      {open && <div className="mt-4 space-y-4 rounded-xl border bg-background p-4">
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground"><span>Lesson {step + 1} of {lessons.length}</span><button type="button" onClick={close} className="min-h-10 underline">Skip for now</button></div>
        <div className="grid grid-cols-4 gap-1" aria-hidden="true">{lessons.map((item, i) => <div key={item.title} className={'h-1.5 rounded-full ' + (i <= step ? 'bg-primary' : 'bg-muted')} />)}</div>
        <div aria-live="polite" className="space-y-2">
          <Icon aria-hidden="true" className="h-7 w-7 text-primary" />
          <h3 className="font-semibold text-lg">{lesson.title}</h3>
          <p className="text-sm">{lesson.body}</p>
          <p className="text-sm text-muted-foreground">{lesson.detail}</p>
        </div>
        {canNavigate ? <Link href={lesson.href} onClick={acknowledge} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">{lesson.action}<ArrowRight aria-hidden="true" className="h-4 w-4" /></Link> :
          <p className="text-xs text-muted-foreground">Actions become available when your shop and setup records are ready. You can still read the guide.</p>}
        <div className="flex flex-wrap justify-between gap-2">
          <Button type="button" variant="outline" disabled={step === 0} onClick={() => setStep(i => i - 1)}><ChevronLeft className="h-4 w-4" />Back</Button>
          <Button type="button" variant="outline" onClick={() => step === lessons.length - 1 ? close() : setStep(i => i + 1)}>{step === lessons.length - 1 ? 'Finish guide' : 'Next lesson'}</Button>
        </div>
      </div>}
    </section>
  );
}
