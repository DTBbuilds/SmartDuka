'use client';

import { useState, useCallback } from 'react';
import { Button } from '@smartduka/ui';
import { ShoppingCart, AlertCircle, Plus, Check, Package } from 'lucide-react';

export interface POSProduct {
  _id: string;
  name: string;
  price: number;
  stock?: number;
  categoryId?: string;
  barcode?: string;
  image?: string;
}

interface POSProductsListViewProps {
  products: POSProduct[];
  onAddToCart: (product: POSProduct) => void;
  isLoading?: boolean;
  error?: string;
  formatCurrency: (amount: number) => string;
  maxHeight?: string;
  /** Map of productId -> quantity in cart, for real-time stock display */
  cartQuantities?: Record<string, number>;
}

export function POSProductsListView({
  products,
  onAddToCart,
  isLoading = false,
  error,
  formatCurrency,
  maxHeight = 'max-h-[calc(100vh-400px)]',
  cartQuantities = {},
}: POSProductsListViewProps) {
  // Track recently added items for visual feedback
  const [recentlyAdded, setRecentlyAdded] = useState<Set<string>>(new Set());

  const handleAddToCart = useCallback((product: POSProduct) => {
    onAddToCart(product);
    
    // Visual feedback - show checkmark briefly
    setRecentlyAdded(prev => new Set(prev).add(product._id));
    setTimeout(() => {
      setRecentlyAdded(prev => {
        const next = new Set(prev);
        next.delete(product._id);
        return next;
      });
    }, 600);
  }, [onAddToCart]);

  if (isLoading) {
    return (
      <div className="py-8 text-center text-sm text-muted-foreground">
        <div className="animate-pulse flex flex-col items-center gap-2">
          <div className="h-8 w-8 rounded-full bg-slate-200 dark:bg-slate-700" />
          <span>Loading products…</span>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="py-8 text-center text-sm text-red-600 flex items-center justify-center gap-2">
        <AlertCircle className="h-4 w-4" />
        {error}
      </div>
    );
  }

  if (products.length === 0) {
    return (
      <div className="py-8 text-center text-sm text-muted-foreground">
        No products found
      </div>
    );
  }

  return (
    <div data-pos-product-scroll className={`${maxHeight} overflow-y-auto overflow-x-hidden overscroll-contain rounded-lg bg-slate-50 dark:bg-slate-950/50`}>
      {/* Mobile: Grid view for better tap targets */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-2 p-2 lg:p-0 lg:gap-0">
        {products.map((product) => {
          // Calculate available stock (original stock - items in cart)
          const inCart = cartQuantities[product._id] || 0;
          const originalStock = product.stock ?? 0;
          const availableStock = Math.max(0, originalStock - inCart);
          
          const isOutOfStock = availableStock === 0;
          const isLowStock = availableStock > 0 && availableStock <= 5;
          const wasJustAdded = recentlyAdded.has(product._id);

          return (
            <div key={product._id} className="min-w-0">
              {/* Give price, stock and the add control separate rows at phone widths. */}
              <button
                type="button"
                onClick={() => handleAddToCart(product)}
                disabled={isOutOfStock}
                aria-label={isOutOfStock ? `${product.name}: no more available` : `Add ${product.name}`}
                data-pos-product-card
                className={`lg:hidden group flex h-full w-full min-w-0 flex-col gap-2 rounded-xl border bg-card p-2.5 text-left shadow-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:p-3 ${wasJustAdded ? 'border-emerald-500/60' : 'border-border hover:border-primary/50'}`}
              >
                <div className="flex min-w-0 items-start gap-2">
                  <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-lg bg-muted sm:size-10">
                    {product.image ? <img src={product.image} alt="" className="size-full object-cover" loading="lazy" />
                      : <Package aria-hidden="true" className="size-4 text-muted-foreground" />}
                  </span>
                  <span className="min-w-0 break-words text-sm font-semibold leading-tight">{product.name}</span>
                </div>
                <span className="mt-auto text-sm font-bold tabular-nums text-foreground [overflow-wrap:anywhere] sm:text-base">
                  {formatCurrency(product.price)}
                </span>
                <span className={`flex flex-wrap gap-x-1.5 gap-y-0.5 text-[11px] leading-tight ${isLowStock ? 'text-amber-700 dark:text-amber-300' : 'text-muted-foreground'}`}>
                  <span>{isOutOfStock ? (inCart ? 'None left' : 'Out of stock') : `${availableStock} left`}</span>
                  {inCart > 0 && <span className="font-semibold">· {inCart} in cart</span>}
                </span>
                <span data-pos-add-control className={`flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg px-1 text-sm font-semibold ${isOutOfStock ? 'bg-muted text-muted-foreground' : wasJustAdded ? 'bg-emerald-600 text-white' : 'bg-primary text-primary-foreground group-active:brightness-90'}`}>
                  {wasJustAdded ? <Check aria-hidden="true" className="size-4 shrink-0" /> : !isOutOfStock && <Plus aria-hidden="true" className="size-4 shrink-0" />}
                  {isOutOfStock ? 'Unavailable' : wasJustAdded ? 'Added' : 'Add'}
                </span>
              </button>

              {/* Desktop List View (>= lg) */}
              <div
                className={`hidden lg:flex border-b last:border-b-0 px-3 py-2 items-center gap-3 transition-colors ${
                  isOutOfStock ? 'opacity-50' : 'hover:bg-slate-100 dark:hover:bg-slate-900/50'
                } ${wasJustAdded ? 'bg-green-50 dark:bg-green-950/30' : ''}`}
              >
                {/* Product Image */}
                {product.image ? (
                  <img
                    src={product.image}
                    alt={product.name}
                    className="w-9 h-9 rounded-md object-cover flex-shrink-0 bg-muted"
                    loading="lazy"
                  />
                ) : (
                  <div className="w-9 h-9 rounded-md bg-muted flex items-center justify-center flex-shrink-0">
                    <Package className="h-4 w-4 text-muted-foreground" />
                  </div>
                )}

                {/* Product Info */}
                <div className="flex-1 min-w-0">
                  <h4 className="font-semibold text-sm truncate">{product.name}</h4>
                  {product.barcode && (
                    <p className="text-xs text-muted-foreground truncate">{product.barcode}</p>
                  )}
                </div>

                {/* Price */}
                <div className="font-bold text-sm text-primary whitespace-nowrap">
                  {formatCurrency(product.price)}
                </div>

                {/* Stock Badge - Shows available stock */}
                <div className={`text-xs font-medium px-2 py-1 rounded-full min-w-[4rem] text-center transition-all ${
                  isOutOfStock
                    ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-400'
                    : isLowStock
                    ? 'bg-yellow-100 text-yellow-700 dark:bg-yellow-950 dark:text-yellow-400'
                    : 'bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-400'
                }`}>
                  {isOutOfStock ? 'Out' : availableStock}
                  {inCart > 0 && (
                    <span className="ml-1 text-[10px] opacity-70">({inCart})</span>
                  )}
                </div>

                {/* Add Button */}
                <Button
                  onClick={() => handleAddToCart(product)}
                  disabled={isOutOfStock}
                  size="sm"
                  variant="default"
                  className={`h-8 px-3 gap-1.5 transition-all ${
                    wasJustAdded ? 'bg-green-500 hover:bg-green-600' : ''
                  }`}
                >
                  {wasJustAdded ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      <span className="text-xs">Added</span>
                    </>
                  ) : (
                    <>
                      <Plus className="h-3.5 w-3.5" />
                      <span className="text-xs">Add</span>
                    </>
                  )}
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
