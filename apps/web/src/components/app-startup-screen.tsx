'use client';

import { useEffect, useRef, useState } from 'react';
import { CartLoader } from '@/components/ui/cart-loader';
import { appInitializer, InitState } from '@/lib/app-initializer';
import { SmartDukaLogo } from '@/components/brand/smartduka-logo';

interface AppStartupScreenProps {
  onReady?: () => void;
}

/** Compatibility entry point for flows that genuinely require backend readiness.
 * The public homepage no longer waits for this check.
 */
export function AppStartupScreen({ onReady }: AppStartupScreenProps) {
  const [state, setState] = useState<InitState>(appInitializer.getState());
  const [attempt, setAttempt] = useState(0);
  const readyCallback = useRef(onReady);
  useEffect(() => { readyCallback.current = onReady; }, [onReady]);
  useEffect(() => {
    let active = true;
    const unsubscribe = appInitializer.subscribe(setState);
    void (attempt ? appInitializer.retry() : appInitializer.initialize()).then(success => {
      if (active && success) readyCallback.current?.();
    });
    return () => { active = false; unsubscribe(); };
  }, [attempt]);
  if (state.phase === 'error') {
    return <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-background p-6">
      <div className="flex w-full max-w-xs flex-col items-center gap-4 text-center">
        <SmartDukaLogo size="lg" />
        <div role="alert" className="space-y-2">
          <h1 className="text-xl font-semibold">Connection unavailable</h1>
          <p className="text-sm text-muted-foreground">We couldn't reach SmartDuka. Check your connection and try again.</p>
        </div>
        <button type="button" onClick={() => setAttempt(value => value + 1)} className="min-h-12 w-full rounded-xl bg-primary px-4 font-semibold text-primary-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">Try again</button>
      </div>
    </div>;
  }
  return <CartLoader fullScreen title={state.phase === 'connecting' ? 'Connecting to SmartDuka' : 'Opening SmartDuka'} description="Preparing your workspace." />;
}
