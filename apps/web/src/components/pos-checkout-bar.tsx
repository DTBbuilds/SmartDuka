'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@smartduka/ui';
import { Pause, X, Percent, Plus, ShoppingCart, Receipt, QrCode, Trash2, Tag, ScanLine, History } from 'lucide-react';
import { cn } from '@smartduka/ui';

interface POSCheckoutBarProps {
  cartItemsCount: number;
  cartTotal?: number;
  shortcutsEnabled?: boolean;
  checkoutBlocked?: boolean;
  isCheckingOut: boolean;
  receiptsCount?: number;
  onHoldSale: () => void;
  onClearCart: () => void;
  onApplyDiscount: () => void;
  onAddManualItem: () => void;
  onOpenScanner: () => void;
  onCheckout: () => void;
  onOpenReceiptsHistory: () => void;
  formatCurrency?: (amount: number) => string;
}

export function POSCheckoutBar({
  cartItemsCount,
  cartTotal = 0,
  checkoutBlocked,
  shortcutsEnabled = true,
  isCheckingOut,
  receiptsCount = 0,
  onHoldSale,
  onClearCart,
  onApplyDiscount,
  onAddManualItem,
  onOpenScanner,
  onCheckout,
  onOpenReceiptsHistory,
  formatCurrency = (v) => `KSh ${v.toLocaleString()}`,
}: POSCheckoutBarProps) {
  const toolbar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    function handleFunctionKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey || event.isComposing) return;
      const key = event.key && event.key !== 'Unidentified' ? event.key : event.code;
      if (!/^F[234578]$/.test(key)) return;
      const root = toolbar.current;
      if (!root || !root.getClientRects().length) return;
      const button = root.querySelector<HTMLButtonElement>(`button[aria-keyshortcuts="${key}"]`);
      if (!button) return;
      // Reserve plain F-keys on desktop, including F5 while a sale is in progress.
      event.preventDefault();
      if (!shortcutsEnabled || isCheckingOut || event.repeat || button.disabled) return;
      if (document.querySelector('[role="dialog"]:not([data-state="closed"]), [role="alertdialog"], dialog[open]')) return;
      button.click();
    }
    window.addEventListener('keydown', handleFunctionKey, true);
    return () => window.removeEventListener('keydown', handleFunctionKey, true);
  }, [shortcutsEnabled, isCheckingOut]);

  const [pressedButton, setPressedButton] = useState<string | null>(null);

  const handleButtonPress = (buttonId: string, callback: () => void) => {
    setPressedButton(buttonId);
    setTimeout(() => setPressedButton(null), 150);
    callback();
  };

  return (
    <>
      {/* Desktop: reserve the actual toolbar height, including wrapped shortcuts */}
      <div ref={toolbar} role="group" aria-label="Sale actions" className="hidden lg:block shrink-0 mt-auto border-t border-border bg-background">
        <div className="max-w-full px-4 py-2.5 flex flex-wrap gap-2 items-center justify-between">
          {/* Left side - Action buttons */}
          <div className="flex gap-1.5 flex-wrap">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => handleButtonPress('hold', onHoldSale)}
              disabled={cartItemsCount === 0}
              className={cn(
                "gap-1.5 h-9 transition-all duration-150 active:scale-95",
                pressedButton === 'hold' && "scale-95 bg-yellow-100"
              )}
              aria-keyshortcuts="F3"
              title="Hold current sale (F3)"
              aria-label="Hold current sale"
            >
              <Pause className="h-3.5 w-3.5" />
              <span>Hold</span>
              <kbd className="hidden xl:inline-block ml-1 px-1.5 py-0.5 text-[10px] bg-background rounded border">F3</kbd>
            </Button>

            <Button
              variant="secondary"
              size="sm"
              onClick={() => handleButtonPress('clear', onClearCart)}
              disabled={cartItemsCount === 0}
              className={cn(
                "gap-1.5 h-9 transition-all duration-150 active:scale-95 hover:bg-red-50 hover:text-red-600 hover:border-red-200",
                pressedButton === 'clear' && "scale-95 bg-red-100"
              )}
              aria-keyshortcuts="F4"
              title="Clear cart (F4)"
              aria-label="Clear cart"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear</span>
              <kbd className="hidden xl:inline-block ml-1 px-1.5 py-0.5 text-[10px] bg-background rounded border">F4</kbd>
            </Button>

            <Button
              variant="secondary"
              size="sm"
              onClick={() => handleButtonPress('discount', onApplyDiscount)}
              disabled={cartItemsCount === 0}
              className={cn(
                "gap-1.5 h-9 transition-all duration-150 active:scale-95 hover:bg-green-50 hover:text-green-600 hover:border-green-200",
                pressedButton === 'discount' && "scale-95 bg-green-100"
              )}
              aria-keyshortcuts="F7"
              title="Apply discount (F7)"
              aria-label="Apply discount"
            >
              <Tag className="h-3.5 w-3.5" />
              <span>Discount</span>
              <kbd className="hidden xl:inline-block ml-1 px-1.5 py-0.5 text-[10px] bg-background rounded border">F7</kbd>
            </Button>

            <Button
              variant="secondary"
              size="sm"
              onClick={() => handleButtonPress('scanner', onOpenScanner)}
              className={cn(
                "gap-1.5 h-9 transition-all duration-150 active:scale-95 hover:bg-blue-50 hover:text-blue-600 hover:border-blue-200",
                pressedButton === 'scanner' && "scale-95 bg-blue-100"
              )}
              aria-keyshortcuts="F5"
              title="Open barcode scanner (F5)"
              aria-label="Open barcode scanner"
            >
              <ScanLine className="h-3.5 w-3.5" />
              <span>Scan</span>
              <kbd className="hidden xl:inline-block ml-1 px-1.5 py-0.5 text-[10px] bg-background rounded border">F5</kbd>
            </Button>
          </div>

          {/* Right side - Main action buttons */}
          <div className="ml-auto flex flex-wrap justify-end gap-3 items-center">
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleButtonPress('receipts', onOpenReceiptsHistory)}
              className={cn(
                "gap-1.5 h-9 relative transition-all duration-150 active:scale-95",
                pressedButton === 'receipts' && "scale-95"
              )}
              aria-keyshortcuts="F8"
              title="View receipts history (F8)"
              aria-label={`View receipts history, ${receiptsCount} receipts`}
            >
              <History className="h-3.5 w-3.5" />
              <span>History</span>
              <kbd className="hidden xl:inline-block ml-1 px-1.5 py-0.5 text-[10px] bg-background rounded border">F8</kbd>
              {receiptsCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 h-5 w-5 flex items-center justify-center text-[10px] font-bold bg-primary text-primary-foreground rounded-full animate-in zoom-in">
                  {receiptsCount > 99 ? '99+' : receiptsCount}
                </span>
              )}
            </Button>

            <Button
              size="lg"
              onClick={() => handleButtonPress('checkout', onCheckout)}
              disabled={isCheckingOut || checkoutBlocked || cartItemsCount === 0}
              className={cn(
                "gap-2 px-4 xl:px-6 h-11 transition-all duration-200 active:scale-95 shadow-sm hover:shadow-md",
                pressedButton === 'checkout' && "scale-95"
              )}
              aria-keyshortcuts="F2"
              title="Complete checkout (F2)"
              aria-label={checkoutBlocked ? "Checkout paused" : `Checkout ${cartItemsCount} items for ${formatCurrency(cartTotal)}`}
            >
              <ShoppingCart className="h-4 w-4" />
              <span>{isCheckingOut ? 'Processing...' : checkoutBlocked ? 'Checkout paused' : 'Checkout'}</span>
              {cartItemsCount > 0 && !isCheckingOut && !checkoutBlocked && (
                <span className="font-bold">{formatCurrency(cartTotal)}</span>
              )}
              <kbd className="hidden xl:inline-block ml-2 px-1.5 py-0.5 text-xs bg-primary-foreground/20 rounded">F2</kbd>
            </Button>
          </div>
        </div>
      </div>

      {/* Mobile: fixed checkout summary only. Scanner and receipts live in the
          sticky POS header, so they no longer cover the product grid. */}
      {cartItemsCount > 0 && (
        <div className="lg:hidden fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 px-3 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] shadow-lg backdrop-blur">
          <button
            type="button"
            onClick={() => handleButtonPress('mobile-checkout', onCheckout)}
            disabled={isCheckingOut}
            aria-label={checkoutBlocked ? "Review cart" : `Review cart: ${cartItemsCount} items totaling ${formatCurrency(cartTotal)}`}
            className="grid min-h-[56px] w-full grid-cols-[1fr_auto] items-center gap-2 rounded-xl bg-primary px-3 py-2 text-left text-primary-foreground shadow-sm disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <span className="flex min-w-0 items-center gap-2 text-sm font-bold">
              <ShoppingCart aria-hidden="true" className="h-5 w-5 shrink-0" />
              <span className="min-w-0 leading-tight">
                {isCheckingOut ? 'Processing…' : 'Review cart'}
                {!isCheckingOut && <span className="block text-[11px] font-medium opacity-90">{cartItemsCount} item{cartItemsCount === 1 ? '' : 's'}</span>}
              </span>
            </span>
            <span className="max-w-[44vw] text-right text-sm font-bold tabular-nums [overflow-wrap:anywhere]">{checkoutBlocked ? "Total pending" : formatCurrency(cartTotal)}</span>
          </button>
        </div>
      )}
    </>
  );
}
