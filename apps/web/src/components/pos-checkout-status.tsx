"use client";

import { AlertCircle, Loader2 } from 'lucide-react';
import { Button } from '@smartduka/ui';
import type { PosIssue } from '@/lib/pos-checkout-errors';

export function POSCheckoutStatus({ issue, loading, retry, signIn }: {
  issue?: PosIssue;
  loading?: boolean;
  retry?: () => void;
  signIn?: () => void;
}) {
  if (loading) {
    return <div role="status" className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
      <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
      Checking shop settings…
    </div>;
  }
  if (!issue) return null;
  return <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
    <div role="alert" className="flex items-start gap-2">
      <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      <div><p className="font-semibold">{issue.title}</p><p className="text-muted-foreground">{issue.message}</p></div>
    </div>
    {retry && <Button size="sm" variant="outline" onClick={retry}>Retry settings</Button>}
    {signIn && <Button size="sm" variant="outline" onClick={signIn}>Sign out to sign in again</Button>}
  </div>;
}
