'use client';

import React, { useState } from 'react';
import { Button, Input, Badge, Separator } from '@smartduka/ui';
import { ShoppingCart, Trash2, User, Gift, Package } from 'lucide-react';
import { CustomerSelect } from './pos/customer-select';
import { CustomerWithLoyalty } from '@/hooks/use-customers';

// POS-CURRENCY-CHECKOUT-P0: the shop-currency formatter is injected by the
// POS page; the legacy hardcoded-Ksh default remains for any caller that
// does not pass one.
const defaultFormatCurrency = (value: number) =>
  `Ksh ${value.toLocaleString('en-KE', { minimumFractionDigits: 0 })}`;

interface CartItem {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  discount?: number;
  categoryId?: string;
  image?: string;
}

interface POSCartCompactProps {
  cartItems: CartItem[];
  subtotal: number;
  totalDiscount: number;
  tax: number;
  total: number;
  customerName: string;
  isCheckingOut: boolean;
  settingsIssue?: string;
  onRetrySettings?: () => void;
  canResumePayment?: boolean;
  checkoutMessage: string | null;
  checkoutError: string | null;
  shopSettings?: {
    tax?: {
      enabled: boolean;
      rate: number;
      name: string;
    };
  };
  selectedCustomer?: CustomerWithLoyalty | null;
  loyaltyPointsToRedeem?: number;
  onCustomerNameChange: (name: string) => void;
  onSelectCustomer?: (customer: CustomerWithLoyalty | null) => void;
  onPointsRedemption?: (points: number) => void;
  onRemoveItem: (productId: string) => void;
  onCheckout: () => void;
  formatCurrency?: (value: number) => string;
}

export function POSCartCompact({
  cartItems,
  subtotal,
  totalDiscount,
  tax,
  total,
  customerName,
  isCheckingOut,
  settingsIssue,
  onRetrySettings,
  canResumePayment = false,
  checkoutMessage,
  checkoutError,
  shopSettings,
  selectedCustomer,
  loyaltyPointsToRedeem = 0,
  onCustomerNameChange,
  onSelectCustomer,
  onPointsRedemption,
  onRemoveItem,
  onCheckout,
  formatCurrency: formatCurrencyProp,
}: POSCartCompactProps) {
  const formatCurrency = formatCurrencyProp ?? defaultFormatCurrency;
  const taxRate = shopSettings?.tax?.enabled ? shopSettings.tax.rate : 0;
  const taxName = shopSettings?.tax?.name || 'VAT';
  const [showCustomerInfo, setShowCustomerInfo] = useState(false);
  
  // Calculate final total with loyalty discount
  const finalTotal = total - loyaltyPointsToRedeem;

  return (
    <div className="w-full flex flex-col overflow-hidden flex-shrink-0">
      {/* Cart Summary Header - Compact */}
      <div className="flex-shrink-0 bg-background border-b p-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <ShoppingCart className="h-4 w-4 flex-shrink-0" />
            <div className="min-w-0">
              <p className="text-sm font-semibold">Cart</p>
              <p className="text-xs text-muted-foreground">
                {cartItems.reduce((sum, item) => sum + item.quantity, 0)} items
              </p>
            </div>
          </div>
          <Badge variant="outline" className="gap-1 text-xs flex-shrink-0">
            {formatCurrency(subtotal)}
          </Badge>
        </div>
      </div>

      {/* Messages - Compact */}
      {(checkoutMessage || checkoutError) && (
        <div className="flex-shrink-0 px-2 py-1 space-y-1">
          {checkoutMessage && (
            <div className="rounded-md border border-green-500/40 bg-green-500/10 p-1 text-xs text-green-700 dark:text-green-300">
              {checkoutMessage}
            </div>
          )}
          {checkoutError && (
            <div className="rounded-md border border-red-500/40 bg-red-500/10 p-1 text-xs text-red-600 dark:text-red-400">
              {checkoutError}
            </div>
          )}
        </div>
      )}

      {/* Cart Items - Fixed Height, Scrollable */}
      {cartItems.length > 0 && (
        <div className="flex-shrink-0 h-[120px] overflow-y-auto border-b px-2 py-1">
          <div className="space-y-0.5">
            {cartItems.map((item) => (
              <div
                key={item.productId}
                className="flex items-center justify-between text-xs p-1 hover:bg-slate-50 dark:hover:bg-slate-900 rounded group gap-2"
              >
                {item.image ? (
                  <img src={item.image} alt={item.name} className="w-7 h-7 rounded object-cover flex-shrink-0 bg-muted" loading="lazy" />
                ) : (
                  <div className="w-7 h-7 rounded bg-muted flex items-center justify-center flex-shrink-0">
                    <Package className="h-3 w-3 text-muted-foreground" />
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <p className="truncate font-medium">{item.name}</p>
                  <p className="text-muted-foreground">{item.quantity}x @ {formatCurrency(item.unitPrice)}</p>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0 ml-2">
                  <span className="font-semibold whitespace-nowrap">
                    {formatCurrency(item.unitPrice * item.quantity)}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onRemoveItem(item.productId)}
                    className="h-5 w-5 p-0 opacity-0 group-hover:opacity-100 transition-opacity"
                    title="Remove"
                    aria-label={`Remove ${item.name}`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Empty State */}
      {cartItems.length === 0 && (
        <div className="flex-shrink-0 h-[80px] flex items-center justify-center border-b text-muted-foreground">
          <p className="text-xs">No items in cart</p>
        </div>
      )}

      {/* Totals - Compact */}
      {cartItems.length > 0 && (
        <div className="flex-shrink-0 border-b px-2 py-1.5 space-y-0">
          <div className="flex justify-between text-xs">
            <span className="text-muted-foreground">Subtotal</span>
            <span className="font-medium">{formatCurrency(subtotal)}</span>
          </div>

          {totalDiscount > 0 && (
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">Discount</span>
              <span className="font-medium text-red-600">-{formatCurrency(totalDiscount)}</span>
            </div>
          )}

          {shopSettings?.tax?.enabled && (
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">{taxName} ({(taxRate * 100).toFixed(1)}%)</span>
              <span className="font-medium">{formatCurrency(tax)}</span>
            </div>
          )}

          <Separator className="my-0.5" />
          <div className="flex justify-between text-xs font-bold bg-primary/5 p-1 rounded">
            <span>Total Due</span>
            <span className="text-primary text-sm">{settingsIssue ? "Pending verification" : formatCurrency(total)}</span>
          </div>
        </div>
      )}

      {/* Customer Selection with Loyalty - Only when items exist */}
      {cartItems.length > 0 && onSelectCustomer && (
        <div className="flex-shrink-0 px-2 py-2 border-b">
          <CustomerSelect
            selectedCustomer={selectedCustomer || null}
            onSelectCustomer={onSelectCustomer}
            onPointsRedemption={onPointsRedemption}
            cartTotal={total}
            className="w-full"
          />
        </div>
      )}

      {/* Loyalty Discount Display */}
      {loyaltyPointsToRedeem > 0 && (
        <div className="flex-shrink-0 px-2 py-1 bg-emerald-50 dark:bg-emerald-950/30 border-b">
          <div className="flex items-center justify-between text-xs">
            <span className="text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
              <Gift className="h-3 w-3" />
              Loyalty Discount
            </span>
            <span className="font-medium text-emerald-600">-{formatCurrency(loyaltyPointsToRedeem)}</span>
          </div>
        </div>
      )}

      {/* Fallback Customer Info - Only if no customer select handler */}
      {cartItems.length > 0 && !onSelectCustomer && (
        <div className="flex-shrink-0 px-2 py-1 border-b">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowCustomerInfo(!showCustomerInfo)}
            className="w-full h-7 text-xs"
          >
            <User className="h-3 w-3 mr-1" />
            {customerName ? `Customer: ${customerName}` : 'Add Customer Info'}
          </Button>

          {/* Customer Info Input - Conditional */}
          {showCustomerInfo && (
            <div className="mt-1 space-y-1">
              <Input
                placeholder="Customer name"
                value={customerName}
                onChange={(e) => onCustomerNameChange(e.target.value)}
                className="text-xs h-7"
              />
            </div>
          )}
        </div>
      )}

      {/* Checkout Button - Always at bottom */}
      {cartItems.length > 0 && (
        <div className="flex-shrink-0 px-2 py-2 space-y-2">
          {settingsIssue && (
            <div role={onRetrySettings ? 'alert' : 'status'} className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-foreground space-y-2">
              <p className="font-semibold">{onRetrySettings ? 'Checkout temporarily unavailable' : 'Preparing checkout'}</p>
              <p className="text-xs">{settingsIssue}</p>
              <p className="text-xs text-muted-foreground">Your cart stays here. Do not collect a new payment until checkout is ready.</p>
              {onRetrySettings && <Button type="button" variant="outline" size="sm" onClick={onRetrySettings}>Retry settings</Button>}
            </div>
          )}
          <Button
            className="w-full h-10 text-sm font-semibold"
            disabled={isCheckingOut || (!!settingsIssue && !canResumePayment)}
            onClick={onCheckout}
            aria-label="Complete checkout"
          >
            {isCheckingOut ? 'Processing…' : canResumePayment ? 'Resume payment record' : settingsIssue ? 'Checkout unavailable' : `Checkout • ${formatCurrency(finalTotal)}`}
          </Button>
        </div>
      )}
    </div>
  );
}
