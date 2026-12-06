'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { SmartDukaLogo, SmartDukaWordmark } from '@/components/brand/smartduka-logo';

interface CartLoaderProps {
  title?: string;
  description?: string;
  fullScreen?: boolean;
  transparent?: boolean;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

/** One brand mark and one independent, indeterminate activity indicator.
 * No invented percentages, color-changing marks or stacked splash animations.
 */
export function CartLoader({
  title,
  description,
  fullScreen = false,
  transparent = false,
  size = 'md',
  className,
}: CartLoaderProps) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!fullScreen) return;
    const timer = window.setTimeout(() => setSlow(true), 6000);
    return () => window.clearTimeout(timer);
  }, [fullScreen]);
  const message = title || 'Loading SmartDuka';
  const ring = (
    <span
      data-smartduka-spinner
      aria-hidden="true"
      className={cn(
        'inline-block shrink-0 rounded-full border-2 border-primary/20 border-t-primary motion-safe:animate-spin',
        fullScreen ? 'h-7 w-7' : size === 'sm' ? 'h-5 w-5' : size === 'lg' ? 'h-10 w-10 border-[3px]' : 'h-7 w-7',
      )}
    />
  );
  if (fullScreen) {
    return (
      <div
        data-smartduka-loader="screen"
        role="status"
        aria-live="polite"
        className={cn('fixed inset-0 z-50 grid place-items-center overflow-y-auto p-6',
          transparent ? 'bg-background/90' : 'bg-background',
          className)}
      >
        <div className="flex w-full max-w-xs flex-col items-center text-center">
          <SmartDukaLogo markOnly size="xl" />
          <div className="mt-5 text-2xl sm:text-3xl"><SmartDukaWordmark /></div>
          <p className="mt-2 text-sm text-muted-foreground">Point of sale &amp; inventory</p>
          <div className="mt-9 flex flex-col items-center gap-3">
            {ring}
            <p className="text-sm font-semibold text-foreground">{message}</p>
            <p className="min-h-[2.5rem] max-w-[18rem] text-sm leading-relaxed text-muted-foreground">
              {slow ? 'This is taking a little longer than usual. Thank you for your patience.' : description || 'Getting things ready.'}
            </p>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div data-smartduka-loader="inline" role="status" aria-live="polite" aria-label={message}
      className={cn('flex flex-col items-center justify-center gap-3 py-8', className)}>
      {ring}
      {title && <p className="text-sm font-medium text-foreground">{title}</p>}
      {description && <p className="text-xs text-muted-foreground">{description}</p>}
    </div>
  );
}
