'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { BookOpen, ArrowRight, ChevronLeft, Package, ShoppingCart, ClipboardCheck, BarChart3, Smartphone } from 'lucide-react';
import { Button } from '@smartduka/ui';
import { FIRST_PRODUCT_PATH } from '@/lib/first-product-setup';
import { guideStorageKey, recommendedGuideStep } from '@/lib/workspace-guide';
import type { SetupJourney } from '@/lib/setup-journey';

const standardLessons = [
  { title: 'Build your product catalogue', icon: Package, body: 'Start with the products you actually sell. Enter the product name, selling price and actual stock. Add a barcode, cost or category when available.', detail: 'Have a spreadsheet already? Download the CSV template, fill in your own products, upload and review the preview before importing.', href: FIRST_PRODUCT_PATH, action: 'Add or import products' },
  { title: 'Make your first sale', icon: ShoppingCart, body: 'Open the POS, select the correct branch and add an available product to your cart. Check the quantities and total before checkout.', detail: 'Choose a payment method that is available for your shop. Only confirm payment you actually receive.', href: '/pos', action: 'Open POS' },
  { title: 'Close your business day', icon: ClipboardCheck, body: 'Review recorded sales and payments, count the cash actually held and check any differences before reconciliation.', detail: 'Never create a sale or adjustment just to complete this tutorial.', href: '/admin/reconciliation', action: 'Review reconciliation' },
  { title: 'Understand your business', icon: BarChart3, body: 'Use the dashboard and reports to review sales, stock and expenses. Keep your catalogue and costs up to date.', detail: 'Return to this guide whenever you need help. Your real setup progress is shown separately on the business setup checklist.', href: '/admin/analytics/sales', action: 'Explore sales reports' },
];

const paymentsLesson = {
  title: 'Set up payments',
  icon: Smartphone,
  body: 'Choose how customers will pay before your first sale. You can set up mobile money later and still take cash.',
  detail: 'Use only a Till or Paybill your shop controls. SmartDuka does not issue merchant accounts.',
  href: '/settings?tab=mpesa',
  action: 'Set up M-Pesa',
};
const mobileMoneyLessons = [standardLessons[0], paymentsLesson, ...standardLessons.slice(1)];

export function WorkspaceGuide({ shopId, actor, journey, ready, online, branchReady, mobileMoney, mpesaPause }: {
  shopId: string; actor: string; journey: SetupJourney | null; ready: boolean; online: boolean; branchReady: boolean;
  mobileMoney: boolean; mpesaPause: 'paused' | 'limited' | 'unknown' | 'not-paused';
}) {
  const lessons = mobileMoney ? mobileMoneyLessons : standardLessons;
  const key = guideStorageKey(shopId, actor);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [seen, setSeen] = useState(false);
  const paymentChoiceKey = key + ':payment-review';
  const paymentPromptHandled = useRef(false);
  useEffect(() => {
    try { setSeen(localStorage.getItem(key) === 'seen'); }
    catch { setSeen(false); }
  }, [key]);
  // Always offer the guide; only automatically expand for a verified new catalogue.
  useEffect(() => {
    if (!ready || !journey?.approved || seen) return;
    try {
      if (localStorage.getItem(key) !== 'seen' && journey.product === false) {
        setStep(recommendedGuideStep(journey, mobileMoney)); setOpen(true);
      }
    } catch { /* storage unavailable: manual help remains available */ }
  }, [key, journey, ready, seen, mobileMoney]);

  // On returning after adding the first product, show payment setup once unless
  // the owner has already chosen to review it or continue without it.
  useEffect(() => {
    if (!mobileMoney || !ready || !journey?.approved || journey.product !== true ||
      journey.paidSale !== false || paymentPromptHandled.current) return;
    paymentPromptHandled.current = true;
    try {
      if (localStorage.getItem(paymentChoiceKey)) return;
    } catch { /* the prompt can still be dismissed for this visit */ }
    setStep(1);
    setOpen(true);
  }, [mobileMoney, ready, journey, paymentChoiceKey]);

  function acknowledge() {
    setSeen(true);
    try { localStorage.setItem(key, 'seen'); } catch { /* optional local preference */ }
  }
  const lesson = lessons[step] ?? lessons[0];
  const isPayment = lesson === paymentsLesson;
  function rememberPaymentChoice() {
    try { localStorage.setItem(paymentChoiceKey, 'reviewed'); } catch { /* optional local preference */ }
  }
  function close() { if (isPayment) rememberPaymentChoice(); acknowledge(); setOpen(false); }
  function start() {
    const recommended = recommendedGuideStep(journey, mobileMoney);
    let paymentReviewed = false;
    try { paymentReviewed = Boolean(localStorage.getItem(paymentChoiceKey)); } catch { /* optional local preference */ }
    setStep(mobileMoney && recommended === 1 && paymentReviewed ? 2 : recommended);
    setOpen(true);
  }
  function openPayments() {
    paymentPromptHandled.current = true;
    setStep(1);
    setOpen(true);
  }
  function next() {
    if (isPayment) rememberPaymentChoice();
    if (step >= lessons.length - 1) close();
    else setStep(i => i + 1);
  }
  const Icon = lesson.icon;
  const canNavigate = ready && !!journey?.approved && online && (lesson.href !== '/pos' || (journey.product === true && branchReady));
  return (
    <section aria-labelledby="workspace-guide-title" className="rounded-2xl border border-primary/25 bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 id="workspace-guide-title" className="flex items-center gap-2 font-bold"><BookOpen aria-hidden="true" className="h-5 w-5 text-primary" /> SmartDuka guide</h2>
          <p className="mt-1 text-sm text-muted-foreground">{seen ? 'Step-by-step help whenever you need it.' : 'New: guided product setup and a simpler way to learn your workspace.'}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {mobileMoney && ready && journey?.approved && (!open || !isPayment) &&
            <Button variant="outline" type="button" onClick={openPayments} className="min-h-11">Set up payments</Button>}
          <Button variant="outline" type="button" onClick={open ? close : start} className="min-h-11">{open ? 'Close guide' : 'Open guide'}</Button>
        </div>
      </div>
      {open && <div className="mt-4 space-y-4 rounded-xl border bg-background p-4">
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground"><span>Lesson {step + 1} of {lessons.length}</span><button type="button" onClick={close} className="min-h-10 underline">Skip for now</button></div>
        <div className={mobileMoney ? "grid grid-cols-5 gap-1" : "grid grid-cols-4 gap-1"} aria-hidden="true">{lessons.map((item, i) => <div key={item.title} className={'h-1.5 rounded-full ' + (i <= step ? 'bg-primary' : 'bg-muted')} />)}</div>
        <div aria-live="polite" className="space-y-2">
          <Icon aria-hidden="true" className="h-7 w-7 text-primary" />
          <h3 className="font-semibold text-lg">{lesson.title}</h3>
          <p className="text-sm">{lesson.body}</p>
          <p className="text-sm text-muted-foreground">{lesson.detail}</p>
        </div>
        {isPayment && <div className="grid gap-3 sm:grid-cols-2">
          <div className="min-w-0 space-y-2 rounded-xl border bg-card p-4">
            <h4 className="font-semibold">M-Pesa STK Push</h4>
            <p className="text-sm text-muted-foreground">Connect your Safaricom Daraja credentials. Verifying the credentials doesn’t confirm checkout or settlement.</p>
            <p className="text-sm font-medium">{mpesaPause === 'paused' ? 'Live STK is paused.' :
              mpesaPause === 'limited' ? 'Live STK is limited to participating shops.' :
              mpesaPause === 'unknown' ? 'Live STK status is unavailable. Don’t assume it’s enabled.' :
              'Check your register before offering live STK.'}</p>
            {canNavigate && <Link href={paymentsLesson.href} onClick={() => { rememberPaymentChoice(); acknowledge(); }} className="inline-flex min-h-11 items-center rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground">Set up M-Pesa</Link>}
            <a href="https://developer.safaricom.co.ke/" target="_blank" rel="noreferrer" className="flex min-h-11 w-fit items-center text-sm font-medium text-primary underline underline-offset-2">Get Daraja credentials</a>
          </div>
          <div className="min-w-0 space-y-2 rounded-xl border bg-card p-4">
            <h4 className="font-semibold">Airtel Money Till</h4>
            <p className="text-sm text-muted-foreground">Add your shop’s Airtel Till. At checkout, confirm the money reached your Airtel account, then record the payment reference. No API keys needed.</p>
            {canNavigate && <Link href="/settings?tab=airtel" onClick={() => { rememberPaymentChoice(); acknowledge(); }} className="inline-flex min-h-11 items-center rounded-lg border px-3 text-sm font-semibold hover:bg-accent">Set up Airtel Money</Link>}
          </div>
        </div>}
        {canNavigate && !isPayment ? <Link href={lesson.href} onClick={acknowledge} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">{lesson.action}<ArrowRight aria-hidden="true" className="h-4 w-4" /></Link> :
          !canNavigate && <p className="text-xs text-muted-foreground">Actions become available when your shop and setup records are ready. You can still read the guide.</p>}
        <div className="flex flex-wrap justify-between gap-2">
          <Button type="button" variant="outline" disabled={step === 0} onClick={() => setStep(i => i - 1)}><ChevronLeft className="h-4 w-4" />Back</Button>
          <Button type="button" variant="outline" onClick={next}>{isPayment ? 'Set up later' : step === lessons.length - 1 ? 'Finish guide' : 'Next lesson'}</Button>
        </div>
      </div>}
    </section>
  );
}
