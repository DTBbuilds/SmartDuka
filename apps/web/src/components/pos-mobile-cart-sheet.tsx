'use client';

import React, { useState } from 'react';
import { Button, Input, Badge } from '@smartduka/ui';
import { ShoppingCart, Trash2, User, X, Minus, Plus, ChevronUp, ChevronDown, Gift, Package } from 'lucide-react';
import { CustomerSelect } from './pos/customer-select';
import { CustomerWithLoyalty } from '@/hooks/use-customers';

// POS-CURRENCY-CHECKOUT-P0: the shop-currency formatter is injected by
// the POS page; the legacy hardcoded-Ksh default remains for callers that
// do not pass one.
const defaultFormatCurrency = (value: number) =>
  `Ksh ${value.toLocaleString('en-KE', { minimumFractionDigits: 0 })}`;

interface CartItem {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  discount?: number;
  image?: string;
}

interface POSMobileCartSheetProps {
  isOpen: boolean;
  onClose: () => void;
  cartItems: CartItem[];
  subtotal: number;
  totalDiscount: number;
  tax: number;
  total: number;
  customerName: string;
  isCheckingOut: boolean;
  onCustomerNameChange: (name: string) => void;
  onRemoveItem: (productId: string) => void;
  onUpdateQuantity: (productId: string, quantity: number) => void;
  onCheckout: () => boolean;
  checkoutStatus?: React.ReactNode;
  stockReview?: React.ReactNode;
  checkoutError?: string | null;
  checkoutBlocked?: boolean;
  onClearCart: () => void;
  /** Map of productId -> available stock for validation */
  productStocks?: Record<string, number>;
  selectedCustomer?: CustomerWithLoyalty | null;
  loyaltyPointsToRedeem?: number;
  onCustomerOpenChange?: (open: boolean) => void;
  onSelectCustomer?: (customer: CustomerWithLoyalty | null) => void;
  onPointsRedemption?: (points: number) => void;
  formatCurrency?: (value: number) => string;
}

export function POSMobileCartSheet({
  isOpen,
  onClose,
  cartItems,
  subtotal,
  totalDiscount,
  tax,
  total,
  customerName,
  isCheckingOut,
  onCustomerNameChange,
  onRemoveItem,
  onUpdateQuantity,
  onCheckout,
  checkoutStatus,
  stockReview,
  checkoutError,
  checkoutBlocked,
  onClearCart,
  productStocks = {},
  selectedCustomer,
  loyaltyPointsToRedeem = 0,
  onSelectCustomer,
  onCustomerOpenChange,
  onPointsRedemption,
  formatCurrency: formatCurrencyProp,
}: POSMobileCartSheetProps) {
  const formatCurrency = formatCurrencyProp ?? defaultFormatCurrency;

  const [showCustomerInput, setShowCustomerInput] = useState(false);
  const itemCount = cartItems.reduce((sum, item) => sum + item.quantity, 0);

  if (!isOpen) return null;

  return (
    <>
      {/* Backdrop */}
      <div 
        className="fixed inset-0 bg-black/50 z-50 lg:hidden"
        onClick={onClose}
      />

      {/* Sheet */}
      <div role="dialog" aria-label="Review cart" className="fixed inset-x-0 bottom-0 z-50 lg:hidden bg-background rounded-t-3xl shadow-2xl max-h-[87dvh] flex flex-col overflow-hidden animate-in slide-in-from-bottom duration-300">
        {/* Handle */}
        <div className="flex justify-center py-2">
          <div className="w-12 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-4 pb-3 border-b">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center">
              <ShoppingCart className="h-5 w-5 text-primary" />
            </div>
            <div>
              <h2 className="font-semibold text-lg">Cart</h2>
              <p className="text-sm text-muted-foreground">{itemCount} items</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {cartItems.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onClearCart}
                className="text-destructive hover:text-destructive"
              >
                Clear
              </Button>
            )}
            <Button variant="ghost" size="icon" aria-label="Close cart" onClick={onClose}>
              <X className="h-5 w-5" />
            </Button>
          </div>
        </div>

        {/* Cart Items */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 sm:px-4">
          {stockReview}
          {checkoutError && <p role="alert" className="mb-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm font-medium text-foreground">{checkoutError}</p>}
          {cartItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
              <ShoppingCart className="h-12 w-12 mb-3 opacity-30" />
              <p className="text-sm">Your cart is empty</p>
              <p className="text-xs mt-1">Tap products to add them</p>
            </div>
          ) : (
            <div className="space-y-2 pt-2">
              {cartItems.map((item) => {
                const maxStock = productStocks[item.productId] ?? Infinity;
                const canAdd = item.quantity < maxStock;
                const lineTotal = (item.unitPrice - (item.discount ?? 0)) * item.quantity;
                return (
                  <div key={item.productId} data-pos-cart-line className="grid min-w-0 grid-cols-[2.25rem_minmax(0,1fr)] gap-x-2.5 gap-y-2 rounded-xl border bg-card p-2.5">
                    <span className="grid size-9 place-items-center overflow-hidden rounded-lg bg-muted">
                      {item.image ? <img src={item.image} alt="" className="size-full object-cover" loading="lazy" />
                        : <Package aria-hidden="true" className="size-4 text-muted-foreground" />}
                    </span>
                    <div className="min-w-0">
                      <h4 className="break-words text-sm font-semibold leading-tight">{item.name}</h4>
                      <p className="mt-0.5 text-xs text-muted-foreground">{formatCurrency(item.unitPrice)} each</p>
                    </div>
                    <div className="col-span-2 flex min-w-0 flex-wrap items-center justify-between gap-2 border-t pt-2">
                      <div className="flex shrink-0 items-center rounded-lg border bg-muted/40">
                        <button type="button" aria-label={item.quantity === 1 ? `Remove ${item.name}` : `Decrease ${item.name}`}
                          onClick={() => item.quantity === 1 ? onRemoveItem(item.productId) : onUpdateQuantity(item.productId, item.quantity - 1)}
                          className="grid size-11 place-items-center rounded-l-lg text-foreground hover:bg-muted">
                          {item.quantity === 1 ? <Trash2 aria-hidden="true" className="size-4" /> : <Minus aria-hidden="true" className="size-4" />}
                        </button>
                        <span data-pos-cart-quantity className="min-w-7 px-1 text-center text-sm font-bold tabular-nums">{item.quantity}</span>
                        <button type="button" aria-label={`Increase ${item.name}`} disabled={!canAdd}
                          onClick={() => onUpdateQuantity(item.productId, item.quantity + 1)}
                          className="grid size-11 place-items-center rounded-r-lg text-foreground hover:bg-muted disabled:opacity-35">
                          <Plus aria-hidden="true" className="size-4" />
                        </button>
                      </div>
                      <p className="min-w-0 text-right text-sm font-bold tabular-nums [overflow-wrap:anywhere]">{formatCurrency(lineTotal)}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Customer Selection with Loyalty */}
        {cartItems.length > 0 && onSelectCustomer && (
          <div className="px-4 py-3 border-t">
            <CustomerSelect
              selectedCustomer={selectedCustomer || null}
              onSelectCustomer={onSelectCustomer}
              onOpenChange={onCustomerOpenChange}
              pointsToRedeem={loyaltyPointsToRedeem}
              onPointsRedemption={onPointsRedemption}
              cartTotal={total}
              className="w-full"
            />
          </div>
        )}

        {/* Loyalty Discount Display */}
        {loyaltyPointsToRedeem > 0 && (
          <div className="px-4 py-2 bg-emerald-50 dark:bg-emerald-950/30 border-t">
            <div className="flex items-center justify-between text-sm">
              <span className="text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                <Gift className="h-3.5 w-3.5" />
                Loyalty Discount
              </span>
              <span className="font-medium text-emerald-600">-{formatCurrency(loyaltyPointsToRedeem)}</span>
            </div>
          </div>
        )}

        {/* Fallback Customer Name Input - only when no CustomerSelect handler */}
        {cartItems.length > 0 && !onSelectCustomer && showCustomerInput && (
          <div className="px-4 py-3 border-t">
            <div className="flex items-center gap-2">
              <User className="h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Customer name (optional)"
                value={customerName}
                onChange={(e) => onCustomerNameChange(e.target.value)}
                className="flex-1"
              />
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowCustomerInput(false)}
              >
                Done
              </Button>
            </div>
          </div>
        )}

        {/* Footer - Totals & Checkout */}
        {cartItems.length > 0 && (
          <div className="border-t px-4 py-4 space-y-3 bg-slate-50 dark:bg-slate-900/50">
            {/* Customer toggle - only when no CustomerSelect handler */}
            {!onSelectCustomer && !showCustomerInput && (
              <button
                onClick={() => setShowCustomerInput(true)}
                className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-white dark:bg-slate-800 border text-sm"
              >
                <span className="flex items-center gap-2 text-muted-foreground">
                  <User className="h-4 w-4" />
                  {customerName || 'Add customer name'}
                </span>
                <ChevronDown className="h-4 w-4 text-muted-foreground" />
              </button>
            )}

            {/* Totals */}
            <div className="space-y-1.5 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Subtotal</span>
                <span>{formatCurrency(subtotal)}</span>
              </div>
              {totalDiscount > 0 && (
                <div className="flex justify-between text-green-600">
                  <span>Discount</span>
                  <span>-{formatCurrency(totalDiscount)}</span>
                </div>
              )}
              {tax > 0 && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Tax</span>
                  <span>{formatCurrency(tax)}</span>
                </div>
              )}
              {loyaltyPointsToRedeem > 0 && (
                <div className="flex justify-between text-emerald-600">
                  <span>Loyalty Discount</span>
                  <span>-{formatCurrency(loyaltyPointsToRedeem)}</span>
                </div>
              )}
              <div className="flex justify-between font-bold text-lg pt-2 border-t">
                <span>Total</span>
                <span className="text-primary">{checkoutBlocked ? "Pending" : formatCurrency(Math.max(0, total - loyaltyPointsToRedeem))}</span>
              </div>
            </div>

            {checkoutStatus}
            {/* Checkout Button */}
            <Button
              onClick={() => {
                if (onCheckout()) onClose();
              }}
              disabled={isCheckingOut || checkoutBlocked || cartItems.length === 0}
              className="min-h-12 w-full whitespace-normal text-base font-semibold gap-2"
              size="lg"
            >
              <ShoppingCart className="h-5 w-5" />
              {isCheckingOut ? 'Processing...' : checkoutBlocked ? 'Checkout paused' : `Pay ${formatCurrency(Math.max(0, total - loyaltyPointsToRedeem))}`}
            </Button>
          </div>
        )}
      </div>
    </>
  );
}
