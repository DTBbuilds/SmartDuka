"use client";

import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Input,
  Separator,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from "@smartduka/ui";
import { AuthGuard } from "@/components/auth-guard";
import { formatMoney, toCents, getCurrencyConfig } from "@/lib/currency";
import { ShiftGuard } from "@/components/shift-guard";
import {
  Check,
  CreditCard,
  HandCoins,
  LogOut,
  History,
  ScanLine,
  Pause,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  ShoppingCart,
  Smartphone,
  Trash2,
  WifiOff,
  X,
} from "lucide-react";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { db, getPendingOrdersByShop, getPendingOrderCountByShop, addPendingOrder, deletePendingOrder, type PendingOrder } from "@/lib/db";
import { useAuth } from "@/lib/auth-context";
import { useBranch } from "@/lib/branch-context";
import { config } from "@/lib/config";
import { useToast } from "@/lib/use-toast";
import { ToastContainer } from "@/components/toast-container";
import { BarcodeScannerUnified } from "@/components/barcode-scanner-unified";
import { parsePOSScanPayload } from "@/lib/pos-scan-payload";
import { ReceiptModal } from "@/components/receipt-modal";
import { ReceiptPreviewModal } from "@/components/receipt-preview-modal";
import { ReceiptData } from "@/lib/receipt-generator";
import { useKeyboardShortcuts, POS_SHORTCUTS } from "@/hooks/use-keyboard-shortcuts";
import { usePOSKeyboardShortcuts } from "@/hooks/use-pos-keyboard-shortcuts";
import { useFavoriteProducts } from "@/hooks/use-favorite-products";
import { FavoriteProducts } from "@/components/favorite-products";
import { useQuantityPad } from "@/hooks/use-quantity-pad";
import { QuantityPadModal } from "@/components/quantity-pad-modal";
import { useItemDiscount } from "@/hooks/use-item-discount";
import { ItemDiscountModal } from "@/components/item-discount-modal";
import { useStockSync } from "@/hooks/use-stock-sync";
import { StockIndicator } from "@/components/stock-indicator";
import { PaymentConfirmationModal } from "@/components/payment-confirmation-modal";
import { CheckoutProgress } from "@/components/checkout-progress";
import { TransactionFeedback, type FeedbackType } from "@/components/transaction-feedback";
import { SuccessAnimation } from "@/components/success-animation";
import { ErrorState } from "@/components/error-state";
import { SkeletonLoader, CartItemSkeleton } from "@/components/skeleton-loader";
import { ShiftInfoCard } from "@/components/shift-info-card";
import { TransactionHistory, type Transaction } from "@/components/transaction-history";
import { POSCartCompact } from "@/components/pos-cart-compact";
import { POSCheckoutBar } from "@/components/pos-checkout-bar";
import { POSProductsListView } from "@/components/pos-products-list-view";
import { POSMobileCartSheet } from "@/components/pos-mobile-cart-sheet";
import { ReceiptsHistoryModal, type StoredReceipt } from "@/components/receipts-history-modal";
import { PaymentMethodModal } from "@/components/payment-method-modal";
import { MpesaPaymentFlowEnhanced } from "@/components/mpesa-payment-flow-enhanced";
import { KeyboardShortcutsHelp } from "@/components/keyboard-shortcuts-help";
import { useBarcodeScanner } from "@/hooks/use-barcode-scanner";
import { smartCache } from "@/lib/smart-cache-manager";
import { usePOSProducts } from "@/hooks/use-smart-cache";
import { validateCheckoutSession, probeSupportsQuoteIntegrity, type CheckoutQuote } from "@/lib/checkout-session";
import { CustomerSelect } from "@/components/pos/customer-select";
import { CustomerWithLoyalty } from "@/hooks/use-customers";

type Product = {
  _id: string;
  name: string;
  price: number;
  stock?: number;
  categoryId?: string;
  updatedAt?: string;
  barcode?: string;
  image?: string;
};

type Category = {
  _id: string;
  name: string;
  slug: string;
};

type CartItem = {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  discount?: number; // discount amount in Ksh
  discountType?: 'fixed' | 'percentage';
  image?: string;
};

type PendingOrderRow = {
  id?: number;
  createdAt: number;
  items: CartItem[];
  total: number;
  customerName?: string;
  notes?: string;
  // Full stored checkout payload — replayed as-is on manual retry so the
  // original idempotencyKey is preserved.
  payload?: PendingOrder["payload"];
};

const paymentOptions = [
  { id: 'airtel_money', label: 'Airtel Money', icon: Smartphone },
  { id: "mpesa", label: "M-Pesa STK", icon: Smartphone },
  { id: "send_money", label: "Send Money", icon: Smartphone },
  { id: "cash", label: "Cash", icon: HandCoins },
  { id: "card", label: "Card", icon: CreditCard },
  { id: "qr", label: "Pay by QR", icon: QrCode },
];

function POSContent() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [tab, setTab] = useState("all");
  const [categories, setCategories] = useState<Category[]>([]);
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [checkoutMessage, setCheckoutMessage] = useState<string | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [isSyncingOffline, setIsSyncingOffline] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [orderNotes, setOrderNotes] = useState("");
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerWithLoyalty | null>(null);
  const [loyaltyPointsToRedeem, setLoyaltyPointsToRedeem] = useState(0);
  const [cashierId, setCashierId] = useState("local-cashier");
  const [cashierName, setCashierName] = useState("Offline Cashier");
  const [pendingOrders, setPendingOrders] = useState<PendingOrderRow[]>([]);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [isReceiptOpen, setIsReceiptOpen] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<ReceiptData | null>(null);
  const [currentTime, setCurrentTime] = useState<string>("");
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<string | null>(null);
  const [amountTendered, setAmountTendered] = useState(0);
  const [showPaymentConfirmation, setShowPaymentConfirmation] = useState(false);
  const [checkoutStep, setCheckoutStep] = useState(0);
  const [heldSales, setHeldSales] = useState<PendingOrderRow[]>([]);
  const [showHeldSales, setShowHeldSales] = useState(false);
  const [feedbackType, setFeedbackType] = useState<FeedbackType>(null);
  const [feedbackMessage, setFeedbackMessage] = useState('');
  const [showSuccessAnimation, setShowSuccessAnimation] = useState(false);
  const [isLoadingProducts, setIsLoadingProducts] = useState(false);
  const [transactionHistory, setTransactionHistory] = useState<Transaction[]>([]);
  const [totalSalesAmount, setTotalSalesAmount] = useState(0);
  const [shiftStartTime, setShiftStartTime] = useState<Date | undefined>();
  const [currentShift, setCurrentShift] = useState<any>(null);
  const [isCheckoutMode, setIsCheckoutMode] = useState(false);
  const [showReceiptPreview, setShowReceiptPreview] = useState(false);
  const [shopSettings, setShopSettings] = useState<any>(null);
  // QUALITY-CORE1: checkout is blocked until tax settings have resolved —
  // an unresolved/null settings state must never present a pre-tax total.
  const [settingsReady, setSettingsReady] = useState(false);
  // POS-CURRENCY-CHECKOUT-P0: the canonical checkout quote, captured when the
  // cashier starts checkout and validated at every subsequent step. Cart,
  // payment modal, confirmation and submission must all agree with it.
  const [checkoutQuote, setCheckoutQuote] = useState<CheckoutQuote | null>(null);
  // POS-CURRENCY-CHECKOUT-P0: true only when the API advertises the
  // quote-integrity surface; gates the expectedTotal field so a web-first
  // deploy degrades gracefully against the old API.
  const [apiSupportsQuoteIntegrity, setApiSupportsQuoteIntegrity] = useState(false);
  const [airtelSetup, setAirtelSetup] = useState<{ shopId: string; till: string } | null>(null);
  const airtelAttempt = useRef<{ reference: string; till: string; submitted: boolean; shopId: string } | null>(null);
  const [airtelUnresolved, setAirtelUnresolved] = useState(false);
  const [businessTypeConfig, setBusinessTypeConfig] = useState<any>(null);
  const [orderType, setOrderType] = useState<string>('standard');
  const [tableNumber, setTableNumber] = useState<string>('');
  const [receiptsHistory, setReceiptsHistory] = useState<StoredReceipt[]>([]);
  const [isReceiptsHistoryOpen, setIsReceiptsHistoryOpen] = useState(false);
  const [showPaymentMethodModal, setShowPaymentMethodModal] = useState(false);
  const [showMpesaFlow, setShowMpesaFlow] = useState(false);
  const [mpesaPhoneNumber, setMpesaPhoneNumber] = useState('');
  // QUALITY-CORE1 R1: the STK push amount is the SERVER-DERIVED allocation
  // from the checkout response — never the client-quoted total.
  const [mpesaAmount, setMpesaAmount] = useState<number | null>(null);
  const [pendingOrderId, setPendingOrderId] = useState<string | null>(null);
  const [mpesaStatus, setMpesaConfigStatus] = useState<{
    shopId: string;
    isConfigured: boolean;
    isVerified: boolean;
    isEnabled: boolean;
    shortCode?: string;
    canInitiate?: boolean;
    platformPaused?: boolean;
    environment?: 'sandbox' | 'production';
    credentialStorageReady?: boolean;
    message?: string;
  } | null>(null);
  const [stripeConnectReady, setStripeConnectReady] = useState<boolean | undefined>(undefined);
  const [showMobileCart, setShowMobileCart] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  
  // Barcode scanning state - prevent race conditions
  const [isProcessingBarcode, setIsProcessingBarcode] = useState(false);
  const lastProcessedBarcodeRef = useRef<string>('');
  const lastProcessedTimeRef = useRef<number>(0);
  const BARCODE_DEBOUNCE_MS = 1500; // Prevent same barcode within 1.5 seconds

  // Checkout idempotency: one stable key per logical checkout. Generated when
  // a checkout attempt starts and reused unchanged across retries, offline
  // queueing, and reconnect replay; cleared only after the checkout resolves.
  const checkoutIdempotencyKeyRef = useRef<string | null>(null);
  const getCheckoutIdempotencyKey = useCallback(() => {
    if (!checkoutIdempotencyKeyRef.current) {
      checkoutIdempotencyKeyRef.current =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `chk-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    }
    return checkoutIdempotencyKeyRef.current;
  }, []);
  const clearCheckoutIdempotencyKey = useCallback(() => {
    checkoutIdempotencyKeyRef.current = null;
  }, []);

  const { user, shop, token, logout } = useAuth();
  const mpesaConfigStatus = shop?.id && user?.shopId === shop.id && mpesaStatus?.shopId === shop.id
    ? mpesaStatus : null;
  const mpesaSubmitting = useRef(false);
  // Browser reminders contain only order IDs. Only the authenticated server can
  // resolve the payment, including after a refresh or an interrupted prompt.
  const reviewScope = user?.sub && user.shopId && user.shopId === shop?.id
    ? ['smartduka', 'mpesa-review', user.shopId, user.sub].join(':') : '';
  const [mpesaReview, setMpesaReview] = useState<{ scope: string; ids: string[] }>({ scope: '', ids: [] });
  const reviewOrders = mpesaReview.scope === reviewScope ? mpesaReview.ids : [];
  useEffect(() => {
    const load = () => {
      let ids: string[] = [];
      try {
        const stored: unknown = reviewScope && JSON.parse(localStorage.getItem(reviewScope) || '[]');
        if (Array.isArray(stored)) ids = stored.filter(id => typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id));
      } catch { /* server orders remain available if storage is blocked */ }
      setMpesaReview({ scope: reviewScope, ids });
    };
    load();
    const sync = (event: StorageEvent) => { if (event.key === reviewScope) load(); };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [reviewScope]);

  const rememberMpesaOrder = (id: string | null, pending: boolean) => {
    if (!id || !reviewScope) return;
    const ids = reviewOrders.filter(orderId => orderId !== id);
    if (pending) ids.unshift(id);
    setMpesaReview({ scope: reviewScope, ids });
    try {
      if (ids.length) localStorage.setItem(reviewScope, JSON.stringify(ids));
      else localStorage.removeItem(reviewScope);
    } catch { /* keep the in-memory reminder */ }
  };

  const checkSavedMpesaOrder = async (id: string) => {
    if (!token || !reviewScope || !reviewOrders.includes(id)) return;
    try {
      const response = await fetch(config.apiUrl + '/sales/orders/' + encodeURIComponent(id), {
        headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error();
      const order = await response.json();
      if ((order?._id || order?.id) !== id || order.shopId !== user?.shopId) throw new Error();
      const payments = order.payments?.filter((payment: { method: string }) => payment.method === 'mpesa');
      if (payments?.length === 1 && payments[0].status === 'completed' && order.paymentStatus === 'paid') {
        rememberMpesaOrder(id, false);
        toast({ type: 'success', title: 'Payment confirmed', message: 'Order ' + (order.orderNumber || id) + ' is paid.' });
      } else if (payments?.length === 1 && payments[0].status === 'failed') {
        rememberMpesaOrder(id, false);
        toast({ type: 'info', title: 'Payment failed', message: 'Review the original order with the shop owner.' });
      } else {
        toast({ type: 'info', title: 'Payment is still pending', message: 'Check again before collecting another payment.' });
      }
    } catch {
      toast({ type: 'error', title: 'Unable to check the order', message: 'Keep it pending until payment is verified.' });
    }
  };
  const formatCurrency = useCallback((value: number) => formatMoney(value, shop?.currency), [shop?.currency]);
  const { currentBranch } = useBranch();
  const { toasts, toast, dismiss } = useToast();
  const { favorites, toggleFavorite, removeFavorite: removeFromFavorites, clearAll: clearFavorites } = useFavoriteProducts();
  const quantityPad = useQuantityPad();
  const itemDiscount = useItemDiscount();
  const stockSync = useStockSync(config.apiUrl, token);

  // State for keyboard shortcuts help
  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);
  const [selectedCartIndex, setSelectedCartIndex] = useState<number>(-1);

  // Setup keyboard shortcuts
  useKeyboardShortcuts(showMpesaFlow || isCheckingOut ? [] : [
    // Core checkout operations
    {
      ...POS_SHORTCUTS.CHECKOUT,
      callback: () => {
        if (cartItems.length > 0 && !isCheckingOut) {
          handleCheckout();
        }
      },
    },
    {
      ...POS_SHORTCUTS.CLEAR_CART,
      callback: () => {
        if (mpesaSubmitting.current || showMpesaFlow) return;
        if (showPaymentMethodModal || showPaymentConfirmation) {
          // Cancel current modal
          setShowPaymentMethodModal(false);
          setShowMpesaFlow(false);
          setShowPaymentConfirmation(false);
        } else if (cartItems.length > 0) {
          setCartItems([]);
          setCustomerName("");
          setOrderNotes("");
          setSelectedCustomer(null);
          setLoyaltyPointsToRedeem(0);
          setSelectedCartIndex(-1);
          toast({ type: 'info', title: 'Cart cleared', message: 'All items removed from cart' });
        }
      },
    },
    {
      ...POS_SHORTCUTS.SEARCH,
      callback: () => {
        searchInputRef.current?.focus();
      },
    },
    {
      ...POS_SHORTCUTS.SYNC,
      callback: () => {
        if (pendingCount > 0) {
          const syncBtn = document.querySelector('[aria-label="Sync pending orders"]') as HTMLButtonElement;
          syncBtn?.click();
        }
      },
    },
    // Payment method shortcuts
    {
      ...POS_SHORTCUTS.PAY_CASH,
      callback: () => {
        if (cartItems.length > 0 && !isCheckingOut) {
          setSelectedPaymentMethod('cash');
          setShowPaymentMethodModal(true);
        }
      },
    },
    {
      ...POS_SHORTCUTS.PAY_MPESA,
      callback: () => {
        if (cartItems.length > 0 && !isCheckingOut) {
          setSelectedPaymentMethod('mpesa');
          setShowPaymentMethodModal(true);
        }
      },
    },
    {
      ...POS_SHORTCUTS.PAY_SEND_MONEY,
      callback: () => {
        if (cartItems.length > 0 && !isCheckingOut) {
          setSelectedPaymentMethod('send_money');
          setShowPaymentMethodModal(true);
        }
      },
    },
    {
      ...POS_SHORTCUTS.PAY_CARD,
      callback: () => {
        if (cartItems.length > 0 && !isCheckingOut) {
          setSelectedPaymentMethod('card');
          setShowPaymentMethodModal(true);
        }
      },
    },
    // Scanner shortcut
    {
      ...POS_SHORTCUTS.SCANNER,
      callback: () => {
        setIsScannerOpen(true);
      },
    },
    // Receipts history
    {
      ...POS_SHORTCUTS.RECEIPTS,
      callback: () => {
        setIsReceiptsHistoryOpen(true);
      },
    },
    // New sale (same as clear)
    {
      ...POS_SHORTCUTS.NEW_SALE,
      callback: () => {
        setCartItems([]);
        setCustomerName("");
        setOrderNotes("");
        setSelectedCustomer(null);
        setLoyaltyPointsToRedeem(0);
        setSelectedCartIndex(-1);
        searchInputRef.current?.focus();
        toast({ type: 'info', title: 'New sale', message: 'Ready for new transaction' });
      },
    },
    // Print last receipt
    {
      ...POS_SHORTCUTS.PRINT_LAST,
      callback: () => {
        if (lastReceipt) {
          setShowReceiptPreview(true);
        } else {
          toast({ type: 'info', title: 'No receipt', message: 'Complete a sale first' });
        }
      },
    },
    // Show shortcuts help
    {
      key: '?',
      shiftKey: true,
      callback: () => {
        setShowShortcutsHelp(true);
      },
    },
    // Cart navigation with arrow keys
    {
      key: 'ArrowUp',
      callback: () => {
        if (cartItems.length > 0) {
          setSelectedCartIndex((prev) => Math.max(0, prev - 1));
        }
      },
    },
    {
      key: 'ArrowDown',
      callback: () => {
        if (cartItems.length > 0) {
          setSelectedCartIndex((prev) => Math.min(cartItems.length - 1, prev + 1));
        }
      },
    },
    // Quantity adjustment for selected item
    {
      key: '+',
      callback: () => {
        if (selectedCartIndex >= 0 && selectedCartIndex < cartItems.length) {
          const item = cartItems[selectedCartIndex];
          const product = products.find(p => p._id === item.productId);
          const availableStock = (product?.stock ?? 0) - item.quantity;
          if (availableStock > 0) {
            setCartItems((prev) =>
              prev.map((ci, idx) =>
                idx === selectedCartIndex ? { ...ci, quantity: ci.quantity + 1 } : ci
              )
            );
          }
        }
      },
    },
    {
      key: '-',
      callback: () => {
        if (selectedCartIndex >= 0 && selectedCartIndex < cartItems.length) {
          const item = cartItems[selectedCartIndex];
          if (item.quantity > 1) {
            setCartItems((prev) =>
              prev.map((ci, idx) =>
                idx === selectedCartIndex ? { ...ci, quantity: ci.quantity - 1 } : ci
              )
            );
          } else {
            // Remove item if quantity would be 0
            setCartItems((prev) => prev.filter((_, idx) => idx !== selectedCartIndex));
            setSelectedCartIndex((prev) => Math.max(0, prev - 1));
          }
        }
      },
    },
    {
      key: 'Delete',
      callback: () => {
        if (selectedCartIndex >= 0 && selectedCartIndex < cartItems.length) {
          setCartItems((prev) => prev.filter((_, idx) => idx !== selectedCartIndex));
          setSelectedCartIndex((prev) => Math.max(0, prev - 1));
          toast({ type: 'info', title: 'Item removed', message: 'Item removed from cart' });
        }
      },
    },
  ]);

  const requestBackgroundSync = useCallback(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.ready
      .then((registration) => {
        const syncManager = (registration as any)?.sync;
        if (syncManager && typeof syncManager.register === "function") {
          syncManager.register("sync-pending-orders").catch(() => {
            registration.active?.postMessage({ type: "TRIGGER_SYNC" });
          });
        } else {
          registration.active?.postMessage({ type: "TRIGGER_SYNC" });
        }
      })
      .catch(() => {
        // ignore inability to register background sync
      });
  }, []);

  // Set current time on client to avoid hydration mismatch
  useEffect(() => {
    setCurrentTime(new Date().toLocaleString("en-KE"));
  }, []);

  // Get shopId from user context for multi-tenant isolation (moved up for receipts persistence)
  const shopId = user?.shopId || (shop as any)?._id || shop?.id || '';

  // Initialize smart cache for offline support and fast product lookups
  useEffect(() => {
    if (token && shopId) {
      smartCache.initialize(token, shopId);
    }
    return () => {
      // Don't cleanup on unmount - cache persists across navigation
    };
  }, [token, shopId]);

  // Use smart cache for fast barcode lookups (works offline)
  const { getByBarcode: getCachedProductByBarcode, allProducts: cachedProducts } = usePOSProducts();

  // Load receipts history from localStorage on mount
  useEffect(() => {
    if (typeof window === 'undefined' || !shopId) return;
    try {
      const stored = localStorage.getItem(`receipts-history-${shopId}`);
      if (stored) {
        const parsed = JSON.parse(stored);
        // Only keep receipts from the last 7 days
        const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
        const recentReceipts = parsed.filter((r: StoredReceipt) => {
          const receiptDate = new Date(r.date).getTime();
          return receiptDate > sevenDaysAgo;
        });
        setReceiptsHistory(recentReceipts);
      }
    } catch (err) {
      console.error('Failed to load receipts history:', err);
    }
  }, [shopId]);

  // Save receipts history to localStorage when it changes
  useEffect(() => {
    if (typeof window === 'undefined' || !shopId || receiptsHistory.length === 0) return;
    try {
      // Keep only the last 50 receipts to avoid localStorage limits
      const toStore = receiptsHistory.slice(0, 50);
      localStorage.setItem(`receipts-history-${shopId}`, JSON.stringify(toStore));
    } catch (err) {
      console.error('Failed to save receipts history:', err);
    }
  }, [receiptsHistory, shopId]);

  const categoryTabs = useMemo(
    () => [
      { id: "all", label: "All" },
      ...categories.map((category) => ({ id: category._id, label: category.name })),
    ],
    [categories],
  );

  const refreshPendingCount = useCallback(async () => {
    if (typeof window === "undefined" || !shopId) return;
    try {
      // Use shop-isolated query for multi-tenancy
      const count = await getPendingOrderCountByShop(shopId);
      setPendingCount(count);
      if (count > 0) {
        const orders = await getPendingOrdersByShop(shopId);
        // Sort by createdAt descending
        orders.sort((a, b) => b.createdAt - a.createdAt);
        setPendingOrders(
          orders.map((order) => {
            const total = order.payload.items.reduce(
              (sum, item) => sum + item.unitPrice * item.quantity,
              0,
            );
            return {
              id: order.id,
              createdAt: order.createdAt,
              items: order.payload.items,
              total,
              customerName: order.payload.customerName,
              notes: order.payload.notes,
              payload: order.payload,
            };
          }),
        );
        requestBackgroundSync();
      } else {
        setPendingOrders([]);
        requestBackgroundSync();
      }
    } catch (err) {
      if (process.env.NODE_ENV !== "production") {
        console.warn("Failed to read pending orders count", err);
      }
    }
  }, [requestBackgroundSync, shopId]);

  useEffect(() => {
    if (tab !== "all" && !categories.find((category) => category._id === tab)) {
      setTab("all");
      setError(null);
    }
  }, [categories, tab]);

  useEffect(() => {
    refreshPendingCount();
  }, [refreshPendingCount]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const storedCashierId = window.localStorage.getItem("smartduka:cashierId");
    const storedCashierName = window.localStorage.getItem("smartduka:cashierName");
    if (storedCashierId) setCashierId(storedCashierId);
    if (storedCashierName) setCashierName(storedCashierName);
  }, []);

  useEffect(() => {
    if (user?.sub) {
      setCashierId(user.sub);
      setCashierName(user.name || user.email || "Authenticated Cashier");
    }
  }, [user]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem("smartduka:cashierId", cashierId);
  }, [cashierId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem("smartduka:cashierName", cashierName);
  }, [cashierName]);

  // Load current shift
  useEffect(() => {
    if (!token || !user) return;
    
    const loadCurrentShift = async () => {
      try {
        const res = await fetch(`${config.apiUrl}/shifts/current`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        
        if (res.ok) {
          const text = await res.text();
          const shift = text ? JSON.parse(text) : null;
          setCurrentShift(shift);
          if (shift) {
            setShiftStartTime(new Date(shift.startTime));
          }
        }
      } catch (error) {
        console.error('Failed to load current shift:', error);
      }
    };
    
    loadCurrentShift();
  }, [token, user]);

  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch((err) => {
      if (process.env.NODE_ENV !== "production") {
        console.warn("Service worker registration failed", err);
      }
    });

    const messageHandler = (event: MessageEvent) => {
      const data = event.data;
      if (!data || typeof data !== "object") return;
      if (data.type === "sync-result") {
        setIsSyncingOffline(false);
        refreshPendingCount();
        const { success = 0, failed = 0 } = data.payload ?? {};
        if (success > 0 && failed === 0) {
          setCheckoutMessage(`Synced ${success} pending ${success === 1 ? "order" : "orders"}.`);
        } else if (success > 0 || failed > 0) {
          setCheckoutError(`Synced ${success}, but ${failed} order(s) failed. Please retry.`);
        } else {
          setCheckoutMessage("No pending orders to sync.");
        }
      } else if (data.type === "sync-error") {
        setIsSyncingOffline(false);
        refreshPendingCount();
        setCheckoutError(data.payload?.message ?? "Failed to sync pending orders");
      }
    };

    navigator.serviceWorker.addEventListener("message", messageHandler);

    return () => {
      navigator.serviceWorker.removeEventListener("message", messageHandler);
    };
  }, [refreshPendingCount]);

  useEffect(() => {
    const controller = new AbortController();
    const run = async () => {
      try {
        const headers: HeadersInit = {};
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
        const res = await fetch(`${config.apiUrl}/inventory/categories`, { signal: controller.signal, headers });
        if (!res.ok) throw new Error(`Failed to load categories (${res.status})`);
        const text = await res.text();
        const data = text ? JSON.parse(text) : [];
        // Handle both array format and object format { categories: [...], meta: {...} }
        const categoriesArray = Array.isArray(data) ? data : (data.categories || []);
        setCategories(categoriesArray);
      } catch (e: any) {
        // Ignore abort errors (normal during cleanup)
        if (e?.name === "AbortError") return;
        if (process.env.NODE_ENV !== "production") {
          console.warn("Failed to load categories", e);
        }
      }
    };
    run();
    return () => controller.abort();
  }, [token]);

  useEffect(() => {
    const controller = new AbortController();
    const run = async () => {
      try {
        setLoading(true);
        setError(null);
        const params = new URLSearchParams();
        if (q) params.set("q", q);
        if (tab !== "all") params.set("categoryId", tab);
        // Filter products by branch - each branch sees only its own products
        if (currentBranch?._id) params.set("branchId", currentBranch._id);
        const query = params.toString();
        const url = `${config.apiUrl}/inventory/products${query ? `?${query}` : ""}`;
        const headers: HeadersInit = {};
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
        const res = await fetch(url, { signal: controller.signal, headers });
        if (!res.ok) throw new Error(`Failed to load products (${res.status})`);
        const prodText = await res.text();
        const data = prodText ? JSON.parse(prodText) : [];
        const normalized = (Array.isArray(data) ? data : []).map((product: any) => ({
          _id: product._id ?? product.id,
          name: product.name,
          price: product.price ?? 0,
          stock: product.stock,
          categoryId: product.categoryId,
          updatedAt: product.updatedAt,
          barcode: product.barcode,
          image: product.image || undefined,
        }));
        setProducts(normalized);
        // Cache products with shopId for multi-tenant isolation
        if (typeof window !== "undefined" && shopId) {
          db.products
            .bulkPut(
              normalized.map((product) => ({
                _id: product._id,
                shopId, // Multi-tenancy: isolate products by shop
                name: product.name,
                price: product.price,
                stock: product.stock,
                categoryId: product.categoryId,
                updatedAt: product.updatedAt,
                image: product.image,
              })),
            )
            .catch((err) => {
              if (process.env.NODE_ENV !== "production") {
                console.warn("Failed to cache products", err);
              }
            });
        }
      } catch (e: any) {
        if (e?.name !== "AbortError") setError(e?.message || "Failed to load products");
      } finally {
        setLoading(false);
      }
    };
    run();
    return () => controller.abort();
  }, [q, tab, currentBranch?._id]);

  // Fetch shop settings and business type config on mount
  useEffect(() => {
    let cancelled = false;
    setAirtelSetup(null);
    setSettingsReady(false);
    setShopSettings(null);
    const fetchShopSettings = async () => {
      try {
        if (!shop?.id || !token) return;
        const base = config.apiUrl;
        const [settingsRes, btConfigRes] = await Promise.all([
          fetch(`${base}/shop-settings/${shop.id}`, {
            headers: { Authorization: `Bearer ${token}` },
          }),
          fetch(`${base}/shop-settings/${shop.id}/business-type-config`, {
            headers: { Authorization: `Bearer ${token}` },
          }),
        ]);
        if (settingsRes.ok) {
          const settingsText = await settingsRes.text();
          const data = settingsText ? JSON.parse(settingsText) : {};
          if (cancelled) return;
          if (typeof data?.tax?.enabled !== 'boolean' || !Number.isFinite(data.tax.rate) || data.tax.rate < 0 || data.tax.rate > 1) throw new Error('Invalid shop tax policy');
          setShopSettings(data);
          setSettingsReady(true);
          if (/^[0-9]{5,12}$/.test(data.airtelMoneyTill || '')) {
            void fetch(`${base}/sales/manual-airtel-availability`, {
              headers: { Authorization: `Bearer ${token}` },
            }).then(async (response) => {
              const body = response.ok ? await response.json() : null;
              if (!cancelled && body?.available === true) {
                setAirtelSetup({ shopId: shop.id, till: data.airtelMoneyTill });
              }
            }).catch(() => {});
          }
        } else {
          throw new Error('Shop settings request failed: ' + settingsRes.status);
        }
        if (btConfigRes.ok) {
          const btText = await btConfigRes.text();
          const btData = btText ? JSON.parse(btText) : null;
          if (btData) {
            setBusinessTypeConfig(btData);
            // Set default order type from POS config
            if (btData.posConfig?.defaultOrderType) {
              setOrderType(btData.posConfig.defaultOrderType);
            }
          }
        }
        // POS-CURRENCY-CHECKOUT-DEPLOY1 — API CAPABILITY PROBE. Render and
        // Vercel both auto-deploy on a main push, so a combined push does not
        // guarantee API-first ordering. The quote-integrity field
        // (expectedTotal) is rejected by the OLD API's forbidNonWhitelisted
        // pipe, so it is only sent when the API affirmatively advertises the
        // capability via GET /sales/checkout-capabilities — an endpoint that
        // exists ONLY in releases accepting the field. (The earlier probe
        // used /shops/currency-policy, which already exists in the deployed
        // previous release — a false positive that would have broken every
        // checkout in a web-first deploy.) Only a 200 enables the field.
        try {
          const capRes = await fetch(`${base}/sales/checkout-capabilities`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          setApiSupportsQuoteIntegrity(probeSupportsQuoteIntegrity(capRes.status));
        } catch {
          setApiSupportsQuoteIntegrity(false);
        }
      } catch (err) {
        console.error('Failed to fetch shop settings:', err);
        if (!cancelled) { setShopSettings(null); setSettingsReady(false); }
      }
    };

    fetchShopSettings();
    return () => { cancelled = true; };
  }, [shop?.id, token]);

  // Refresh on checkout and on return from the separate setup tab.
  useEffect(() => {
    let active = true;
    let request: AbortController | undefined;
    const refresh = async () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      setMpesaConfigStatus(null);
      if (!token || !shop?.id || user?.shopId !== shop.id || shop.currency !== 'KES') return;
      const timeout = window.setTimeout(() => controller.abort(), 10000);
      try {
        const res = await fetch(`${config.apiUrl}/payments/mpesa/config/status`, {
          headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal,
        });
        if (!res.ok) throw new Error('Status unavailable');
        const data = await res.json();
        if (active && request === controller && !controller.signal.aborted) setMpesaConfigStatus(
          data?.shopId === shop.id ? {
            ...data,
            canInitiate: data.canInitiate === true && data.platformPaused === false &&
              data.environment === 'production' && data.isConfigured === true &&
              data.isVerified === true && data.isEnabled === true &&
              data.credentialStorageReady === true && data.encryptedCredentials === true,
          } : null,
        );
      } catch {
        if (active && request === controller) setMpesaConfigStatus(null);
      } finally { window.clearTimeout(timeout); }
    };
    void refresh();
    window.addEventListener('focus', refresh);
    return () => { active = false; request?.abort(); window.removeEventListener('focus', refresh); };
  }, [token, user?.shopId, shop?.id, shop?.currency, showPaymentMethodModal]);

  // Fetch Stripe Connect status on mount
  useEffect(() => {
    const fetchStripeConnectStatus = async () => {
      try {
        if (!token) return;
        const res = await fetch(`${config.apiUrl}/stripe/connect/status`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const data = await res.json();
          setStripeConnectReady(data.isCardReady === true);
        }
      } catch {
        setStripeConnectReady(false);
      }
    };
    fetchStripeConnectStatus();
  }, [token]);

  const subtotal = cartItems.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  const totalDiscount = cartItems.reduce((sum, item) => sum + (item.discount ?? 0) * (item.quantity ?? 1), 0);
  const subtotalAfterDiscount = subtotal - totalDiscount;

  // QUALITY-CORE1: mirror of the server's checkout tax authority
  // (sales.service.ts STEP 3d). The client total is a QUOTE — the server
  // recomputes it from authoritative settings and product prices — but the
  // quote must use the same rules (2-decimal rounding, exemptions, category
  // overrides, tax-inclusive extraction) so the cashier is never shown an
  // amount that differs from what the server will charge.
  const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

  const calculateTax = () => {
    const taxEnabled = !!shopSettings?.tax?.enabled;
    if (!taxEnabled) return 0;
    const baseRate = shopSettings?.tax?.rate ?? 0;
    const inclusive = shopSettings?.tax?.inclusive === true;
    const exemptProductIds = new Set<string>(
      (shopSettings?.taxExemptProducts ?? []).map(String),
    );
    const categoryTaxRates: Record<string, any> =
      shopSettings?.categoryTaxRates ?? {};

    // Group taxable lines by effective rate (product exemption → category
    // override → shop rate), mirroring the server's rate grouping.
    const rateGroups = new Map<number, number>();
    for (const item of cartItems) {
      const product = products.find((p) => p._id === item.productId);
      let rate = baseRate;
      const productId = item.productId;
      if (productId && exemptProductIds.has(productId)) {
        rate = 0;
      } else if (product?.categoryId) {
        const override = categoryTaxRates[String(product.categoryId)];
        if (override) {
          if (override.exempt) rate = 0;
          else if (typeof override.rate === 'number') rate = override.rate;
        }
      }
      const lineTotal = round2(item.unitPrice * (item.quantity ?? 1));
      rateGroups.set(rate, (rateGroups.get(rate) ?? 0) + lineTotal);
    }

    const discountedSubtotal = round2(subtotalAfterDiscount);
    if (inclusive) {
      // Shelf prices already include tax — extract, never add.
      return round2(
        [...rateGroups.entries()].reduce((sum, [rate, base]) => {
          if (rate <= 0 || subtotal <= 0) return sum;
          const share = (base / subtotal) * discountedSubtotal;
          return sum + (share - share / (1 + rate));
        }, 0),
      );
    }
    return round2(
      [...rateGroups.entries()].reduce((sum, [rate, base]) => sum + base * rate, 0),
    );
  };

  const tax = calculateTax();
  const total =
    shopSettings?.tax?.enabled && shopSettings?.tax?.inclusive === true
      ? round2(subtotalAfterDiscount)
      : round2(subtotalAfterDiscount + tax);

  // Create a map of productId -> quantity in cart for real-time stock display
  const cartQuantities = useMemo(() => {
    const quantities: Record<string, number> = {};
    cartItems.forEach(item => {
      quantities[item.productId] = item.quantity;
    });
    return quantities;
  }, [cartItems]);

  // Create a map of productId -> total stock for mobile cart validation
  const productStocks = useMemo(() => {
    const stocks: Record<string, number> = {};
    products.forEach(product => {
      if (product.stock !== undefined) {
        stocks[product._id] = product.stock;
      }
    });
    return stocks;
  }, [products]);

  const handleAddToCart = useCallback((product: Product, options?: { fromBarcode?: boolean; showFeedback?: boolean }) => {
    const { fromBarcode = false, showFeedback = true } = options || {};
    
    // Use functional update to get current cart state and avoid stale closures
    setCartItems((prev) => {
      // Check current quantity in cart
      const existingItem = prev.find((item) => item.productId === product._id);
      const currentInCart = existingItem?.quantity || 0;
      const availableStock = (product.stock ?? 0) - currentInCart;
      
      if (availableStock <= 0) {
        // Schedule toast outside of setState to avoid state update during render
        setTimeout(() => {
          toast({ type: 'error', title: 'Out of stock', message: `${product.name} has no more available stock` });
        }, 0);
        return prev; // Return unchanged
      }
      
      // Show success feedback for barcode scans
      if (fromBarcode && showFeedback) {
        setTimeout(() => {
          toast({ 
            type: 'success', 
            title: '✓ Added to cart', 
            message: `${product.name}${existingItem ? ` (${currentInCart + 1})` : ''}` 
          });
        }, 0);
      }
      
      if (existingItem) {
        return prev.map((item) =>
          item.productId === product._id
            ? { ...item, quantity: item.quantity + 1 }
            : item,
        );
      }
      return [
        ...prev,
        {
          productId: product._id,
          name: product.name,
          quantity: 1,
          unitPrice: product.price,
          image: product.image,
        },
      ];
    });
  }, [toast]);

  const handleBarcodeScanned = useCallback(async (barcode: string) => {
    const parsedCode = parsePOSScanPayload(barcode);
    if (parsedCode.kind === 'unsupported') {
      toast({ type: 'error', title: 'Unsupported code', message: parsedCode.reason });
      return;
    }
    const trimmedBarcode = parsedCode.value;
    
    const now = Date.now();
    
    // RACE CONDITION FIX 1: Debounce duplicate scans of same barcode
    if (
      trimmedBarcode === lastProcessedBarcodeRef.current &&
      now - lastProcessedTimeRef.current < BARCODE_DEBOUNCE_MS
    ) {
      console.log(`[Barcode] Debounced duplicate scan: ${trimmedBarcode}`);
      return;
    }
    
    // RACE CONDITION FIX 2: Prevent concurrent processing
    if (isProcessingBarcode) {
      console.log(`[Barcode] Already processing, queuing: ${trimmedBarcode}`);
      // Could queue here, but for simplicity we'll just ignore rapid scans
      toast({ type: 'info', title: 'Please wait', message: 'Processing previous scan...' });
      return;
    }
    
    // Update tracking refs
    lastProcessedBarcodeRef.current = trimmedBarcode;
    lastProcessedTimeRef.current = now;
    setIsProcessingBarcode(true);

    try {
      // SmartDuka's generated product QRs contain {type:'product', id, name},
      // not a barcode. Look up this ID through the shop-scoped inventory API.
      // Other QR types (payment, order, loyalty, URLs) are never sellable items.
      if (parsedCode.kind === 'product-id') {
        let product = products.find((candidate) => candidate._id === parsedCode.value);
        if (!product) {
          const response = await fetch(
            `${config.apiUrl}/inventory/products/${encodeURIComponent(parsedCode.value)}`,
            { headers: { Authorization: `Bearer ${token}` } },
          );
          if (response.status === 404) {
            toast({ type: 'error', title: 'Product QR not found', message: 'This product is not in your shop catalogue.' });
            return;
          }
          if (!response.ok) throw new Error('Unable to verify this product QR code');
          const result = await response.json() as Product;
          if (result?._id !== parsedCode.value || !Number.isFinite(result?.price)) {
            throw new Error('Invalid product response');
          }
          product = result;
        }
        handleAddToCart(product, { fromBarcode: true });
        return;
      }

      // First, try smart cache (fastest - works offline)
      const cachedProduct = getCachedProductByBarcode(trimmedBarcode);
      if (cachedProduct) {
        handleAddToCart({
          _id: cachedProduct._id,
          name: cachedProduct.name,
          price: cachedProduct.price,
          stock: cachedProduct.stock,
          barcode: cachedProduct.barcode,
        }, { fromBarcode: true });
        return;
      }

      // Second, try to find in already loaded products
      const localProduct = products.find((p) => 
        p.barcode === trimmedBarcode || 
        p.barcode === trimmedBarcode.replace(/^0+/, '') || // Try without leading zeros
        (trimmedBarcode.length === 12 && p.barcode === '0' + trimmedBarcode) // EAN-13 conversion
      );
      
      if (localProduct) {
        handleAddToCart(localProduct, { fromBarcode: true });
        return;
      }

      // If not found in cache or local, query the API for exact barcode match
      toast({ type: 'info', title: 'Searching...', message: `Barcode: ${trimmedBarcode}` });
      
      const res = await fetch(`${config.apiUrl}/inventory/products/barcode/${encodeURIComponent(trimmedBarcode)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      
      if (res.ok) {
        const barcodeText = await res.text();
        const data = barcodeText ? JSON.parse(barcodeText) : {};
        if (data.found && data.product) {
          handleAddToCart(data.product, { fromBarcode: true });
          return;
        }
      }
      
      // Product not found
      toast({ 
        type: 'error', 
        title: 'Product not found', 
        message: `Barcode: ${trimmedBarcode} - Check if product exists in inventory` 
      });
    } catch (error) {
      console.error('Barcode lookup error:', error);
      toast({ 
        type: 'error', 
        title: 'Search failed', 
        message: 'Could not search for product. Please try again.' 
      });
    } finally {
      // Small delay before allowing next scan to prevent rapid-fire issues
      setTimeout(() => {
        setIsProcessingBarcode(false);
      }, 300);
    }
  }, [products, token, handleAddToCart, toast, isProcessingBarcode, getCachedProductByBarcode]);

  // Hardware barcode scanner integration - works without opening camera modal
  // Must be after handleBarcodeScanned is defined
  const hardwareScanner = useBarcodeScanner({
    enabled: !isScannerOpen && !showPaymentMethodModal && !showMpesaFlow, // Disable when modals are open
    onBarcodeScanned: handleBarcodeScanned,
    minLength: 4,
    maxLength: 50,
    scanTimeout: 150,
    allowAlphanumeric: true,
  });

  // New checkout flow: clicking checkout opens payment method selection
  const handleCheckout = async () => {
    if (mpesaSubmitting.current || showMpesaFlow) return;
    if (airtelAttempt.current?.submitted && airtelAttempt.current.shopId === shop?.id) {
      setSelectedPaymentMethod('airtel_money');
      setShowPaymentConfirmation(true);
      return;
    }
    if (cartItems.length === 0) {
      toast({ type: 'info', title: 'Cart is empty', message: 'Add items before checkout' });
      return;
    }
    if (total <= 0) {
      toast({ type: 'error', title: 'Invalid total', message: 'The payable amount must be greater than zero.' });
      return;
    }

    // QUALITY-CORE1: never check out against an unresolved tax configuration —
    // the quoted total must reflect the same tax rules the server will apply.
    if (!settingsReady) {
      toast({
        type: 'info',
        title: 'Shop settings not ready',
        message: 'Reload this workspace or retry once shop tax settings are available.',
      });
      return;
    }

    // POS-CURRENCY-CHECKOUT-P0: freeze the canonical quote for this checkout
    // session. Every later step validates against it.
    setCheckoutQuote({
      itemCount: cartItems.reduce((sum, item) => sum + item.quantity, 0),
      total,
      currency: shop?.currency,
    });

    // Show payment method modal - user selects payment method after clicking checkout
    setShowPaymentMethodModal(true);
  };

  // P0-10D — ORDER-FIRST CARD FLOW: create the canonical pending order
  // (server-authoritative stock + pricing rules apply; the stripe payment
  // allocation is recorded as pending external settlement) BEFORE the modal
  // creates the Stripe PaymentIntent. If checkout fails this throws and the
  // Stripe API is never called — no charge without a canonical order.
  const prepareCardOrder = async (): Promise<{
    orderId: string;
    orderNumber?: string;
    amountMinor: number;
    currency: string;
  }> => {
    const payableTotal = total - loyaltyPointsToRedeem;
    const payload: any = {
      items: cartItems.map((item) => ({
        productId: item.productId,
        name: item.name,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
      })),
      taxRate: shopSettings?.tax?.enabled ? shopSettings.tax.rate : 0,
      payments: [
        {
          method: 'stripe',
          amount: payableTotal,
          status: 'pending',
        },
      ],
      status: "pending" as const,
      isOffline: false,
      notes: orderNotes || undefined,
      customerId: selectedCustomer?._id || undefined,
      customerName: selectedCustomer?.name || customerName || undefined,
      customerPhone: selectedCustomer?.phone || undefined,
      loyaltyPointsToRedeem: loyaltyPointsToRedeem > 0 ? loyaltyPointsToRedeem : undefined,
      cashierId,
      cashierName,
      shiftId: currentShift?._id,
      idempotencyKey: getCheckoutIdempotencyKey(),
      // Business-type-specific order fields
      ...(orderType !== 'standard' && { orderType }),
      ...(tableNumber && { tableNumber }),
    };

    const res = await fetch(`${config.apiUrl}/sales/checkout`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });

    const responseText = await res.text();
    let order;
    try {
      order = responseText ? JSON.parse(responseText) : {};
    } catch {
      order = {};
    }

    if (!res.ok) {
      throw new Error(order?.message ?? `Failed to create order (${res.status})`);
    }

    const orderId = order._id || order.id;
    setPendingOrderId(orderId);
    // QUALITY-CORE1 R1: the PaymentIntent amount must be the SERVER-DERIVED
    // stripe allocation from the checkout response — the client quote can
    // diverge (tax settings, loyalty, price changes) and the server rejects
    // initiation when the hint doesn't match the allocation.
    const serverAllocation = (order.payments ?? []).find(
      (p: any) => p.method === 'stripe',
    );
    const chargedAmount =
      typeof serverAllocation?.amount === 'number'
        ? serverAllocation.amount
        : payableTotal;
    return {
      orderId,
      orderNumber: order.orderNumber,
      amountMinor: toCents(chargedAmount, shop?.currency),
      currency: getCurrencyConfig(shop?.currency).stripeCurrency,
    };
  };

  // Called when user selects a payment method from the modal
  const handlePaymentMethodConfirm = async (paymentMethod: string, cashAmountTendered?: number, referenceOrPhone?: string) => {
    setSelectedPaymentMethod(paymentMethod);
    setShowPaymentMethodModal(false);
    
    if (paymentMethod === 'airtel_money') {
      if (!airtelSetup || airtelSetup.shopId !== shop?.id || !referenceOrPhone || pendingOrderId) {
        setSelectedPaymentMethod(null);
        toast({ type: 'error', title: 'Airtel sale cannot be recorded', message: 'Check the existing payment before taking another.' });
        return;
      }
      airtelAttempt.current = { reference: referenceOrPhone, till: airtelSetup.till, submitted: false, shopId: airtelSetup.shopId };
      setIsCheckoutMode(true);
      setCheckoutStep(1);
      setShowPaymentConfirmation(true);
    } else if (paymentMethod === 'send_money') {
      // For Send Money, proceed directly to checkout with the reference
      if (cashAmountTendered !== undefined) {
        setAmountTendered(cashAmountTendered);
      }
      // Store the M-Pesa reference if provided (passed as referenceOrPhone)
      if (referenceOrPhone) {
        setOrderNotes((prev) => prev ? `${prev}\nM-Pesa Ref: ${referenceOrPhone}` : `M-Pesa Ref: ${referenceOrPhone}`);
      }
      // Proceed to payment confirmation
      setIsCheckoutMode(true);
      setCheckoutStep(1);
      setShowPaymentConfirmation(true);
    } else if (paymentMethod === 'mpesa' && referenceOrPhone) {
      if (mpesaConfigStatus?.canInitiate !== true || pendingOrderId || mpesaSubmitting.current) {
        setSelectedPaymentMethod(null);
        toast({ type: 'error', title: 'M-Pesa unavailable', message: mpesaConfigStatus?.message || 'Check payment setup or any existing pending order.' });
        return;
      }
      mpesaSubmitting.current = true;
      const phoneNumber = referenceOrPhone;
      // For M-Pesa, create a pending order first, then show M-Pesa flow
      try {
        setIsCheckingOut(true);
        setFeedbackType('loading');
        setFeedbackMessage('Creating order...');
        
        const payload: any = {
          items: cartItems.map((item) => ({
            productId: item.productId,
            name: item.name,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
          })),
          taxRate: shopSettings?.tax?.enabled ? shopSettings.tax.rate : 0,
          payments: [
            {
              method: 'mpesa',
              amount: total - loyaltyPointsToRedeem, // Apply loyalty discount
              status: 'pending',
              customerPhone: phoneNumber,
            },
          ],
          status: "pending" as const,
          isOffline: false,
          notes: orderNotes || undefined,
          customerId: selectedCustomer?._id || undefined,
          customerName: selectedCustomer?.name || customerName || undefined,
          customerPhone: selectedCustomer?.phone || phoneNumber,
          loyaltyPointsToRedeem: loyaltyPointsToRedeem > 0 ? loyaltyPointsToRedeem : undefined,
          cashierId,
          cashierName,
          shiftId: currentShift?._id,
          idempotencyKey: getCheckoutIdempotencyKey(),
          // Business-type-specific order fields
          ...(orderType !== 'standard' && { orderType }),
          ...(tableNumber && { tableNumber }),
        };

        const res = await fetch(`${config.apiUrl}/sales/checkout`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
        });
        
        const responseText = await res.text();
        let order;
        try {
          order = responseText ? JSON.parse(responseText) : {};
        } catch {
          order = {};
        }
        
        if (!res.ok) {
          throw new Error(order?.message ?? `Failed to create order (${res.status})`);
        }
        // QUALITY-CORE1 R1: charge the server-derived allocation, not the
        // client quote — they differ whenever client tax settings, loyalty
        // redemption, or product prices diverged from server truth.
        const serverAllocation = (order.payments ?? []).find(
          (p: any) => p.method === 'mpesa',
        );
        const orderId = order._id || order.id;
        if (typeof orderId !== 'string' || !/^[a-f0-9]{24}$/i.test(orderId) || !reviewScope ||
            (order.shopId && order.shopId !== shop?.id) ||
            serverAllocation?.status !== 'pending' ||
            !Number.isSafeInteger(serverAllocation.amount) || serverAllocation.amount <= 0 ||
            serverAllocation.amount > 150000 || serverAllocation.amount !== total - loyaltyPointsToRedeem) {
          throw new Error('Check the saved order and payment amount before continuing. No prompt was requested.');
        }
        rememberMpesaOrder(orderId, true);
        setPendingOrderId(orderId);
        setMpesaAmount(serverAllocation.amount);
        setMpesaPhoneNumber(phoneNumber);
        setShowMpesaFlow(true);
        setIsCheckingOut(false);
        setFeedbackType(null);
      } catch (err: any) {
        setIsCheckingOut(false);
        setFeedbackType('error');
        setFeedbackMessage(err?.message || 'Failed to create order');
        toast({ type: 'error', title: 'Order failed', message: err?.message });
      } finally {
        mpesaSubmitting.current = false;
      }
    } else if (paymentMethod === 'card' || paymentMethod === 'stripe') {
      // P0-10D: the canonical pending order AND the Stripe PaymentIntent
      // already exist — prepareCardOrder ran before the card form rendered.
      // Browser success is NOT settlement truth: the server retrieves the
      // PaymentIntent (authenticated retrieval) which converges the order,
      // and the verified webhook is the durable fallback for a lost
      // response. Poll the server briefly, then show the receipt.
      const intentId = referenceOrPhone;
      if (intentId) {
        try {
          for (let attempt = 0; attempt < 5; attempt++) {
            const res = await fetch(`${config.apiUrl}/stripe/payment/${intentId}`, {
              headers: { Authorization: `Bearer ${token}` },
            });
            const data = await res.json().catch(() => ({}));
            if (data?.payment?.status === 'succeeded') break;
            await new Promise((r) => setTimeout(r, 1500));
          }
        } catch {
          // Convergence continues via the verified webhook — never block the UI.
        }
      }
      handleCardSuccess(intentId);
    } else {
      // For cash and other methods, proceed with normal flow
      if (cashAmountTendered !== undefined) {
        setAmountTendered(cashAmountTendered);
      }
      
      // Proceed to payment confirmation
      setIsCheckoutMode(true);
      setCheckoutStep(1);
      setShowPaymentConfirmation(true);
    }
  };

  // Handle M-Pesa payment success
  const handleMpesaSuccess = async (receiptNumber?: string) => {
    rememberMpesaOrder(pendingOrderId, false);
    await handleExternalPaymentSuccess('mpesa', 'M-Pesa', receiptNumber);
  };

  // P0-10D: card success — the pending order already exists (pendingOrderId
  // was set by prepareCardOrder) and Stripe provider truth has converged /
  // is converging it server-side. This only renders the local receipt.
  const handleCardSuccess = (paymentIntentId?: string) => {
    void handleExternalPaymentSuccess('card', 'Card', paymentIntentId);
  };

  // Shared success path for provider-settled payments (M-Pesa STK + Stripe card)
  const handleExternalPaymentSuccess = async (
    methodKey: 'mpesa' | 'card',
    methodLabel: 'M-Pesa' | 'Card',
    providerRef?: string,
  ) => {
    setShowMpesaFlow(false);
    setFeedbackType('success');
    setFeedbackMessage(`${methodLabel} payment received!`);
    setShowSuccessAnimation(true);

    // QUALITY-CORE1: the receipt must show the CANONICAL order (server
    // totals, server payment records) — client-quoted totals can diverge
    // from what the server charged.
    let canonicalOrder: any = null;
    try {
      if (pendingOrderId && token) {
        const res = await fetch(
          `${config.apiUrl}/sales/orders/${pendingOrderId}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (res.ok) {
          const text = await res.text();
          canonicalOrder = text ? JSON.parse(text) : null;
        }
      }
    } catch (err) {
      console.warn('Failed to fetch canonical order for receipt:', err);
    }

    const orderSubtotal = canonicalOrder?.subtotal ?? subtotal;
    const orderTax = canonicalOrder?.tax ?? tax;
    const orderTotal = canonicalOrder?.total ?? total;
    const orderNumber =
      canonicalOrder?.orderNumber || pendingOrderId || 'N/A';

    // Track transaction
    const newTransaction: Transaction = {
      id: pendingOrderId || `txn-${Date.now()}`,
      timestamp: new Date(),
      amount: orderTotal,
      itemCount: cartItems.reduce((sum, item) => sum + item.quantity, 0),
      paymentMethod: methodLabel,
      customerName: customerName || undefined,
      status: 'completed',
    };

    setTransactionHistory((prev) => [newTransaction, ...prev]);
    setTotalSalesAmount((prev) => prev + orderTotal);

    // Initialize shift start time on first transaction
    if (!shiftStartTime) {
      setShiftStartTime(new Date());
    }

    // Create receipt data with shop details
    const receiptSettings = shopSettings?.receipt || {};
    const mpesaLoyaltyBalance = selectedCustomer?.loyalty
      ? selectedCustomer.loyalty.availablePoints - loyaltyPointsToRedeem
      : undefined;
    const receipt: ReceiptData = {
      orderNumber,
      date: new Date(),
      items: cartItems,
      subtotal: orderSubtotal,
      tax: orderTax,
      taxRate: shopSettings?.tax?.enabled ? shopSettings.tax.rate : 0,
      total: orderTotal,
      customerName: selectedCustomer?.name || customerName || undefined,
      cashierName,
      paymentMethod: methodKey === 'mpesa' ? 'mpesa' : 'card',
      notes: orderNotes || undefined,
      mpesaReceiptNumber: methodKey === 'mpesa' ? providerRef : undefined,
      // Shop details from settings or defaults
      shopName: receiptSettings.shopName || shop?.name,
      shopAddress: receiptSettings.shopAddress,
      shopPhone: receiptSettings.shopPhone,
      shopEmail: receiptSettings.shopEmail,
      shopTaxPin: receiptSettings.shopTaxPin,
      footerMessage: receiptSettings.footerMessage || 'Thank you for your purchase!',
      currency: shop?.currency,
      // Loyalty points info
      loyaltyPointsRedeemed: loyaltyPointsToRedeem > 0 ? loyaltyPointsToRedeem : undefined,
      loyaltyDiscount: loyaltyPointsToRedeem > 0 ? loyaltyPointsToRedeem : undefined,
      loyaltyPointsBalance: mpesaLoyaltyBalance,
    };
    setLastReceipt(receipt);
    
    // Add to receipts history
    const storedReceipt: StoredReceipt = {
      ...receipt,
      id: `receipt-${pendingOrderId || Date.now()}`,
    };
    setReceiptsHistory((prev) => [storedReceipt, ...prev]);
    
    // Show receipt preview
    setShowReceiptPreview(true);
    
    toast({ type: 'success', title: 'Payment successful', message: providerRef ? `${methodLabel} reference: ${providerRef}` : `${methodLabel} payment confirmed` });
    
    // Reset cart quickly — receipt modal is already visible
    setTimeout(() => {
      setShowSuccessAnimation(false);
      setCartItems([]);
      setOrderNotes("");
      setCustomerName("");
      setSelectedCustomer(null);
      setLoyaltyPointsToRedeem(0);
      setSelectedPaymentMethod(null);
      setPendingOrderId(null);
      setMpesaPhoneNumber('');
      setFeedbackType(null);
      setCheckoutQuote(null);
      clearCheckoutIdempotencyKey();
    }, 800);
  };

  // The saved order and its external intent remain untouched. A cashier must
  // explicitly leave the order pending before starting a different sale.
  const leaveMpesaPending = () => {
    if (!pendingOrderId) return;
    rememberMpesaOrder(pendingOrderId, true);
    setShowMpesaFlow(false);
    setPendingOrderId(null);
    setMpesaPhoneNumber('');
    setMpesaAmount(null);
    setCartItems([]);
    setSelectedCartIndex(-1);
    setShowMobileCart(false);
    resetCheckout();
    clearCheckoutIdempotencyKey();
    toast({ type: 'info', title: 'Order left pending', message: 'Check the saved order before collecting another payment.' });
  };

  const handleMpesaCancel = () => {
    rememberMpesaOrder(pendingOrderId, false);
    setShowMpesaFlow(false);
    setPendingOrderId(null);
    setMpesaPhoneNumber('');
    setMpesaAmount(null);
    setCheckoutQuote(null);
    clearCheckoutIdempotencyKey();
    toast({ type: 'info', title: 'M-Pesa checkout closed', message: 'No payment was confirmed.' });
  };

  const handleConfirmPayment = async () => {
    const recordingAirtel = selectedPaymentMethod === 'airtel_money';
    if (isCheckingOut || (!recordingAirtel && airtelAttempt.current?.submitted && airtelAttempt.current.shopId === shop?.id)) return;
    try {
      if (!token) {
        throw new Error('Authentication token not available. Please log in again.');
      }

      // POS-CURRENCY-CHECKOUT-P0 — SUBMISSION GUARDS. Nothing is submitted,
      // queued, or cleared unless the checkout session is internally
      // consistent.
      const verdict = validateCheckoutSession({
        cartItemsCount: cartItems.length,
        cartTotal: total,
        quote: checkoutQuote,
      });
      if (!verdict.ok) {
        toast({
          type: 'error',
          title: 'Checkout refused',
          message: verdict.message,
        });
        resetCheckout();
        return;
      }

      setIsCheckingOut(true);
      setCheckoutMessage(null);
      setCheckoutError(null);
      setCheckoutStep(2);
      setFeedbackType('loading');
      setFeedbackMessage('Processing payment...');
      // Build payment with full details for analytics
      const paymentDetails: any = {
        method: selectedPaymentMethod || 'cash',
        amount: total,
      };
      
      if (recordingAirtel) {
        const attempt = airtelAttempt.current;
        if (!attempt || attempt.shopId !== shop?.id || pendingOrderId) throw new Error('Check the existing payment before taking another.');
        if (navigator.onLine === false) throw new Error('Reconnect, then record the same Airtel receipt. Do not take payment again.');
        if (loyaltyPointsToRedeem) throw new Error('Manual Airtel is not available with loyalty redemption.');
        paymentDetails.reference = attempt.reference;
        paymentDetails.manualAirtelTill = attempt.till;
        paymentDetails.cashierConfirmedReceipt = true;
        attempt.submitted = true;
      }

      // Add cash-specific details
      if (selectedPaymentMethod === 'cash') {
        paymentDetails.amountTendered = amountTendered;
        paymentDetails.change = Math.max(0, amountTendered - total);
      }
      
      // Add customer phone if available
      if (customerName) {
        paymentDetails.customerPhone = customerName; // Could be phone in some cases
      }

      // Apply loyalty discount to payment amount
      const finalTotal = total - loyaltyPointsToRedeem;
      paymentDetails.amount = finalTotal;
      
      const payload: any = {
        items: cartItems.map((item) => ({
          productId: item.productId,
          name: item.name,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
        })),
        taxRate: shopSettings?.tax?.enabled ? shopSettings.tax.rate : 0,
        // POS-CURRENCY-CHECKOUT-P0: the confirmed quote travels with the
        // submission; the server rejects the checkout if its authoritative
        // total diverges (stale cart / pricing change) — unbypassable. Sent
        // only when the API advertises the quote-integrity surface (the old
        // API's forbidNonWhitelisted pipe would reject the unknown field).
        ...(apiSupportsQuoteIntegrity || recordingAirtel ? { expectedTotal: total } : {}),
        payments: [paymentDetails],
        status: "completed" as const,
        isOffline: false,
        notes: orderNotes || undefined,
        customerId: selectedCustomer?._id || undefined,
        customerName: selectedCustomer?.name || customerName || undefined,
        customerPhone: selectedCustomer?.phone || customerName || undefined,
        loyaltyPointsToRedeem: loyaltyPointsToRedeem > 0 ? loyaltyPointsToRedeem : undefined,
        cashierId,
        cashierName,
        shiftId: currentShift?._id,
        idempotencyKey: getCheckoutIdempotencyKey(),
        // Business-type-specific order fields
        ...(orderType !== 'standard' && { orderType }),
        ...(tableNumber && { tableNumber }),
      };
      const res = await fetch(`${config.apiUrl}/sales/checkout`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      const responseText = await res.text();
      let order;
      try {
        order = responseText ? JSON.parse(responseText) : {};
      } catch {
        order = {};
      }

      if (!res.ok) {
        if (recordingAirtel) {
          const problem = new Error(order?.message || 'Airtel sale not confirmed.');
          throw Object.assign(problem, { status: res.status });
        }
        if (res.status >= 500 && typeof window !== "undefined" && shopId) {
          // Save offline with shopId for multi-tenant isolation.
          // POS-CURRENCY-CHECKOUT-P0: close the confirmation modal BEFORE
          // touching the cart — clearing the cart while the modal is open
          // rendered a 0-item / zero-total confirmation (the reported
          // desync).
          setShowPaymentConfirmation(false);
          setSelectedPaymentMethod(null);
          await addPendingOrder(shopId, {
            createdAt: Date.now(),
            payload: { ...payload, status: "pending", isOffline: true },
          });
          setCheckoutMessage("Checkout saved offline. It will sync automatically later.");
          setCartItems([]);
          setOrderNotes("");
          setCustomerName("");
          setSelectedCustomer(null);
          setLoyaltyPointsToRedeem(0);
          setCheckoutQuote(null);
          refreshPendingCount();
          return;
        }
        // 4xx (validation/quote-mismatch/stock): definitive rejection —
        // surface it, KEEP the cart so the cashier can correct it, and close
        // the confirmation modal. Never queue a definitively rejected sale
        // offline.
        setShowPaymentConfirmation(false);
        setSelectedPaymentMethod(null);
        setCheckoutQuote(null);
        const rejection: any = new Error(
          order?.message ?? `Checkout failed (${res.status})`,
        );
        rejection.status = res.status;
        throw rejection;
      }
      if (recordingAirtel) {
        if (order.paymentStatus !== 'paid' || !order.orderNumber) {
          throw new Error('SmartDuka did not confirm the saved sale.');
        }
        airtelAttempt.current = null;
        setAirtelUnresolved(false);
      }
      setCheckoutStep(3);
      setFeedbackType('success');
      setFeedbackMessage('Payment processed successfully!');
      setCheckoutMessage(`Order ${order.orderNumber ?? "created"} completed successfully.`);
      setShowSuccessAnimation(true);

      // QUALITY-CORE1: surface the server's payment verdict — a checkout the
      // server accepted as partially tendered must never be presented as a
      // fully-paid sale.
      const serverPaymentStatus = order.paymentStatus;
      if (serverPaymentStatus === 'partial') {
        const confirmed = (order.payments ?? [])
          .filter((p: any) => p.status === 'completed')
          .reduce((s: number, p: any) => s + (p.amount || 0), 0);
        toast({
          type: 'error',
          title: 'Outstanding balance',
          message: `Order ${order.orderNumber} is PARTIAL: KES ${((order.total ?? 0) - confirmed).toFixed(2)} still due.`,
        });
      }

      // Track transaction
      const paymentMethodLabel: string = paymentOptions.find(o => o.id === selectedPaymentMethod)?.label || selectedPaymentMethod || 'Cash';
      const newTransaction: Transaction = {
        id: order.orderNumber || `txn-${Date.now()}`,
        timestamp: new Date(),
        amount: order.total ?? total,
        itemCount: cartItems.reduce((sum, item) => sum + item.quantity, 0),
        paymentMethod: paymentMethodLabel,
        customerName: customerName || undefined,
        status: 'completed',
      };

      setTransactionHistory((prev) => [newTransaction, ...prev]);
      setTotalSalesAmount((prev) => prev + (order.total ?? total));

      // Initialize shift start time on first transaction
      if (!shiftStartTime) {
        setShiftStartTime(new Date());
      }

      // Create receipt data with shop details — totals come from the
      // canonical server order, not the client quote.
      const receiptSettings = shopSettings?.receipt || {};
      const loyaltyEarned = order.loyaltyPointsEarned || 0;
      const loyaltyBalance = selectedCustomer?.loyalty
        ? (selectedCustomer.loyalty.availablePoints - loyaltyPointsToRedeem + loyaltyEarned)
        : undefined;
      const receipt: ReceiptData = {
        orderNumber: order.orderNumber || "N/A",
        date: new Date(),
        items: cartItems,
        subtotal: order.subtotal ?? subtotal,
        tax: order.tax ?? tax,
        taxRate: shopSettings?.tax?.enabled ? shopSettings.tax.rate : 0,
        total: order.total ?? total,
        customerName: selectedCustomer?.name || customerName || undefined,
        cashierName,
        paymentMethod: selectedPaymentMethod || 'cash',
        notes: recordingAirtel
          ? [orderNotes, `Airtel receipt: ${order.payments?.[0]?.reference || ''}`].filter(Boolean).join(' • ')
          : orderNotes || undefined,
        amountTendered: selectedPaymentMethod === 'cash' ? amountTendered : undefined,
        change: selectedPaymentMethod === 'cash' ? Math.max(0, amountTendered - total) : undefined,
        // Shop details from settings or defaults
        shopName: receiptSettings.shopName || shop?.name,
        shopAddress: receiptSettings.shopAddress,
        shopPhone: receiptSettings.shopPhone,
        shopEmail: receiptSettings.shopEmail,
        shopTaxPin: receiptSettings.shopTaxPin,
        footerMessage: receiptSettings.footerMessage || 'Thank you for your purchase!',
        currency: shop?.currency,
        // Loyalty points info
        loyaltyPointsEarned: loyaltyEarned > 0 ? loyaltyEarned : undefined,
        loyaltyPointsRedeemed: loyaltyPointsToRedeem > 0 ? loyaltyPointsToRedeem : undefined,
        loyaltyDiscount: loyaltyPointsToRedeem > 0 ? loyaltyPointsToRedeem : undefined,
        loyaltyPointsBalance: loyaltyBalance,
      };
      setLastReceipt(receipt);
      
      // Add to receipts history
      const storedReceipt: StoredReceipt = {
        ...receipt,
        id: `receipt-${order.orderNumber || Date.now()}`,
      };
      setReceiptsHistory((prev) => [storedReceipt, ...prev]);
      
      // Show receipt preview instead of auto-printing
      setShowReceiptPreview(true);
      
      // Reset cart quickly — receipt modal is already visible
      setTimeout(() => {
        setShowSuccessAnimation(false);
        setCartItems([]);
        setOrderNotes("");
        setCustomerName("");
        setSelectedCustomer(null);
        setLoyaltyPointsToRedeem(0);
        setSelectedPaymentMethod(null);
        setAmountTendered(0);
        setCheckoutStep(0);
        setFeedbackType(null);
        setCheckoutQuote(null);
        clearCheckoutIdempotencyKey();
        refreshPendingCount();
      }, 800);
    } catch (err: any) {
      if (recordingAirtel) {
        const definitive = err?.status >= 400 && err?.status < 500 && err?.status !== 408;
        if (definitive && airtelAttempt.current) airtelAttempt.current.submitted = false;
        setAirtelUnresolved(!definitive && !!airtelAttempt.current?.submitted);
        const message = definitive
          ? err.message + ' Check Orders and the shop receipt before taking any other payment.'
          : 'Sale not confirmed. Retry recording this same receipt when online. Do not take payment again.';
        setCheckoutError(message);
        setCheckoutStep(1);
        setFeedbackType('error');
        setFeedbackMessage(message);
        toast({ type: 'error', title: 'Airtel receipt not confirmed', message });
        return;
      }
      // POS-CURRENCY-CHECKOUT-P0 — OFFLINE CLASSIFICATION. Only transport
      // failures (network drop, timeout, 5xx) may be queued offline. A
      // definitive 4xx rejection (validation, quote mismatch, insufficient
      // stock) must surface loudly and KEEP the cart — queueing it would
      // strand an unsellable payload and clearing the cart would desync the
      // still-open confirmation modal (the reported 0-item / zero-total case).
      const isDefinitiveRejection =
        err?.status >= 400 && err?.status < 500;
      if (!isDefinitiveRejection && typeof window !== "undefined" && shopId) {
        // Close the confirmation modal BEFORE touching the cart so the UI
        // never renders a 0-item confirmation.
        setShowPaymentConfirmation(false);
        setSelectedPaymentMethod(null);
        // Save offline with shopId for multi-tenant isolation.
        // The payload carries the SAME idempotency key so the offline replay
        // cannot create a second sale for this logical checkout.
        await addPendingOrder(shopId, {
          createdAt: Date.now(),
          payload: {
            items: cartItems.map((item) => ({
              productId: item.productId,
              name: item.name,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
            })),
            // QUALITY-CORE1: dto.taxRate is never trusted by the server (it
            // derives tax from shop settings) — sending a fabricated rate
            // here only misled offline replay debugging.
            payments: [
              {
                method: "cash",
                amount: total,
              },
            ],
            status: "pending",
            isOffline: true,
            notes: orderNotes || undefined,
            customerName: customerName || undefined,
            cashierId,
            cashierName,
            idempotencyKey: getCheckoutIdempotencyKey(),
          },
        });
        setCheckoutMessage("Checkout saved offline. It will sync automatically later.");
        setFeedbackType('success');
        setFeedbackMessage('Saved offline - will sync later');
        setCartItems([]);
        setOrderNotes("");
        setCustomerName("");
        setCheckoutQuote(null);
        setTimeout(() => {
          setCheckoutStep(0);
          setFeedbackType(null);
        }, 2000);
        refreshPendingCount();
      } else {
        const errorMsg = err?.message ?? "Checkout failed";
        setCheckoutError(errorMsg);
        setFeedbackType('error');
        setFeedbackMessage(errorMsg);
        setCheckoutQuote(null);
      }
    } finally {
      setIsCheckingOut(false);
    }
  };

  // Reset checkout mode and related states.
  // POS-CURRENCY-CHECKOUT-P0: cancelling the checkout session must NOT
  // destroy the cart — the cashier may cancel to fix a customer name, swap
  // payment method, or correct tender. Cart clearing is an explicit action
  // (Clear button / F4) or a post-success/post-offline-queue step.
  const resetCheckout = () => {
    if (airtelAttempt.current?.submitted && airtelAttempt.current.shopId === shop?.id) return;
    airtelAttempt.current = null;
    setAirtelUnresolved(false);
    setIsCheckoutMode(false);
    setShowPaymentConfirmation(false);
    setCheckoutStep(0);
    setSelectedPaymentMethod(null);
    setAmountTendered(0);
    setOrderNotes("");
    setCustomerName("");
    setSelectedCustomer(null);
    setLoyaltyPointsToRedeem(0);
    setFeedbackType(null);
    setShowSuccessAnimation(false);
    setCheckoutQuote(null);
  };

  const handleRemoveItem = (productId: string) => {
    setCartItems((prev) => prev.filter((item) => item.productId !== productId));
    toast({ type: 'info', title: 'Item removed', message: 'Item removed from cart' });
  };

  const handleUpdateQuantity = (productId: string, quantity: number) => {
    if (quantity <= 0) {
      handleRemoveItem(productId);
      return;
    }
    
    // Check if new quantity exceeds available stock
    const product = products.find(p => p._id === productId);
    if (product && product.stock !== undefined && quantity > product.stock) {
      toast({ 
        type: 'error', 
        title: 'Insufficient stock', 
        message: `Only ${product.stock} available` 
      });
      return;
    }
    
    setCartItems((prev) =>
      prev.map((item) =>
        item.productId === productId ? { ...item, quantity } : item
      )
    );
  };

  const handleClearCart = () => {
    if (cartItems.length === 0) return;
    
    const confirmed = window.confirm(
      `Clear ${cartItems.length} item(s) from cart? This cannot be undone.`
    );
    
    if (confirmed) {
      setCartItems([]);
      setCustomerName('');
      setOrderNotes('');
      setSelectedCustomer(null);
      setLoyaltyPointsToRedeem(0);
      setSelectedPaymentMethod(null);
      setAmountTendered(0);
      toast({ type: 'info', title: 'Cart cleared', message: 'All items removed' });
    }
  };

  const handleHoldSale = () => {
    if (cartItems.length === 0) {
      toast({ type: 'info', title: 'Cart is empty', message: 'Add items before holding sale' });
      return;
    }

    const heldSale: PendingOrderRow = {
      id: Date.now(),
      createdAt: Date.now(),
      items: cartItems,
      total: total,
      customerName: customerName || 'Walk-in',
      notes: orderNotes || undefined,
    };

    setHeldSales((prev) => [...prev, heldSale]);
    setCartItems([]);
    setCustomerName('');
    setOrderNotes('');
    setSelectedCustomer(null);
    setLoyaltyPointsToRedeem(0);
    setSelectedPaymentMethod(null);
    setAmountTendered(0);
    
    toast({ type: 'success', title: 'Sale held', message: 'Can be resumed later' });
  };

  const handleResumeSale = (saleId: number) => {
    const sale = heldSales.find((s) => s.id === saleId);
    if (!sale) return;

    if (cartItems.length > 0) {
      const confirmed = window.confirm(
        'Current cart has items. Resume will replace them. Continue?'
      );
      if (!confirmed) return;
    }

    setCartItems(sale.items);
    setCustomerName(sale.customerName || '');
    setOrderNotes(sale.notes || '');
    setHeldSales((prev) => prev.filter((s) => s.id !== saleId));
    
    toast({ type: 'success', title: 'Sale resumed', message: `${sale.items.length} items restored` });
  };

  const handleDeleteHeldSale = (saleId: number) => {
    const confirmed = window.confirm('Delete this held sale? This cannot be undone.');
    if (confirmed) {
      setHeldSales((prev) => prev.filter((s) => s.id !== saleId));
      toast({ type: 'info', title: 'Held sale deleted' });
    }
  };

  const handleSyncPending = useCallback(async () => {
    if (typeof window === "undefined") return;
    try {
      if (!token) {
        throw new Error('Authentication token not available. Please log in again.');
      }
      if (!shopId) {
        throw new Error('Shop ID not available. Please log in again.');
      }
      setIsSyncingOffline(true);
      setCheckoutError(null);
      setCheckoutMessage(null);
      
      // Use shop-isolated query for multi-tenancy
      const orders = await getPendingOrdersByShop(shopId);
      if (orders.length === 0) {
        setCheckoutMessage("No pending orders to sync.");
        setIsSyncingOffline(false);
        refreshPendingCount();
        return;
      }

      let success = 0;
      let failed = 0;

      for (const order of orders) {
        try {
          const payload = { ...order.payload, status: "completed", isOffline: false };
          const res = await fetch(`${config.apiUrl}/sales/checkout`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${token}`,
            },
            body: JSON.stringify(payload),
          });
          if (!res.ok) {
            failed += 1;
            continue;
          }
          if (order.id != null) {
            // Use shop-isolated delete for multi-tenancy
            await deletePendingOrder(shopId, order.id);
          }
          success += 1;
        } catch (err) {
          failed += 1;
        }
      }

      refreshPendingCount();

      if (failed === 0) {
        const msg = `Synced ${success} pending ${success === 1 ? "order" : "orders"}.`;
        setCheckoutMessage(msg);
        toast({ type: 'success', title: 'Sync complete', message: msg });
      } else {
        const msg = `Synced ${success}, but ${failed} order(s) failed. Please retry.`;
        setCheckoutError(msg);
        toast({ type: 'error', title: 'Partial sync', message: msg });
      }
    } catch (err: any) {
      const errMsg = err?.message ?? "Failed to sync pending orders";
      setCheckoutError(errMsg);
      toast({ type: 'error', title: 'Sync error', message: errMsg });
    } finally {
      setIsSyncingOffline(false);
    }
  }, [refreshPendingCount, shopId, token, toast]);

  // Setup POS keyboard shortcuts
  usePOSKeyboardShortcuts({
    onCheckout: handleCheckout,
    onHoldSale: handleHoldSale,
    onClearCart: handleClearCart,
    onApplyDiscount: () => {
      if (cartItems.length > 0) {
        const firstItem = cartItems[0];
        itemDiscount.open(firstItem.productId, firstItem.name, firstItem.unitPrice, firstItem.discount || 0);
      }
    },
    onOpenScanner: () => setIsScannerOpen(true),
    enabled: !isCheckoutMode && !showMpesaFlow && !isCheckingOut,
  });

  return (
    <main className="bg-background flex flex-col min-h-screen">
      <ToastContainer toasts={toasts} onDismiss={dismiss} />
      
      {/* Quantity Pad Modal */}
      <QuantityPadModal
        isOpen={quantityPad.isOpen}
        productName={quantityPad.productName}
        currentQuantity={quantityPad.currentQuantity}
        onConfirm={(quantity) => {
          // Update cart item quantity
          setCartItems((prev) =>
            prev.map((item) =>
              item.productId === quantityPad.productId
                ? { ...item, quantity }
                : item
            )
          );
          quantityPad.close();
          toast({ type: 'success', title: 'Quantity updated', message: `Set to ${quantity}` });
        }}
        onCancel={quantityPad.close}
      />

      {/* Item Discount Modal */}
      <ItemDiscountModal
        isOpen={itemDiscount.isOpen}
        itemName={itemDiscount.itemName}
        itemPrice={itemDiscount.itemPrice}
        currentDiscount={itemDiscount.currentDiscount}
        onConfirm={(discountAmount, discountType) => {
          // Update cart item discount
          setCartItems((prev) =>
            prev.map((item) =>
              item.productId === itemDiscount.itemId
                ? { ...item, discount: discountAmount, discountType }
                : item
            )
          );
          itemDiscount.close();
          toast({ type: 'success', title: 'Discount applied', message: `${formatCurrency(discountAmount)} discount` });
        }}
        onCancel={itemDiscount.close}
      />

      {/* Payment Confirmation Modal */}
      <PaymentConfirmationModal
        isOpen={showPaymentConfirmation}
        data={selectedPaymentMethod && checkoutQuote ? {
          paymentMethod: selectedPaymentMethod,
          paymentMethodLabel: paymentOptions.find(o => o.id === selectedPaymentMethod)?.label || selectedPaymentMethod,
          subtotal,
          tax,
          // POS-CURRENCY-CHECKOUT-P0: the confirmation shows the FROZEN quote,
          // never a live recomputation that could desync from the cart.
          total: checkoutQuote.total,
          amountTendered: selectedPaymentMethod === 'cash' ? amountTendered : undefined,
          change: selectedPaymentMethod === 'cash' ? Math.max(0, amountTendered - checkoutQuote.total) : undefined,
          customerName: customerName || undefined,
          itemCount: checkoutQuote.itemCount,
        } : null}
        isProcessing={isCheckingOut}
        onConfirm={handleConfirmPayment}
        onCancel={airtelUnresolved ? () => {} : resetCheckout}
        formatCurrency={formatCurrency}
      />

      {/* Transaction Feedback */}
      <TransactionFeedback
        type={feedbackType}
        message={feedbackMessage}
        onComplete={() => setFeedbackType(null)}
      />

      {/* Success Animation */}
      <SuccessAnimation
        isVisible={showSuccessAnimation}
        message="Payment Complete!"
        onComplete={() => setShowSuccessAnimation(false)}
      />
      
      {reviewOrders.length > 0 && !showMpesaFlow && (
        <section aria-label="M-Pesa orders to check" className="border-b border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <p className="font-medium">Check these M-Pesa orders before collecting another payment.</p>
          <div className="max-h-32 overflow-y-auto">
            {reviewOrders.map(id => (
              <div key={id} className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs">{id}</span>
                <button type="button" className="min-h-10 font-medium underline" onClick={() => void checkSavedMpesaOrder(id)}>
                  Check order
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Header - Ultra compact on mobile */}
      <header className="sticky top-16 lg:top-0 z-40 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 py-1.5 lg:py-2">
        <div className="w-full px-2 lg:px-4">
          <div className="flex items-center justify-between gap-2 text-xs">
            {/* Left: Shop name */}
            <div className="flex-1 min-w-0 flex items-center gap-1.5">
              <ShoppingCart className="h-4 w-4 flex-shrink-0 text-primary" />
              <span className="font-semibold text-sm truncate">
                {shop?.name || 'SmartDuka POS'}
              </span>
            </div>

            {/* Desktop: Shift Info Bar */}
            <div className="hidden lg:flex items-center gap-2 text-muted-foreground">
              <span>{currentTime || "Loading..."}</span>
              <div className="flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 text-xs">
                <span className="text-slate-600 dark:text-slate-400">{cashierName}</span>
                <span className="text-slate-400">•</span>
                <span className="text-slate-600 dark:text-slate-400">Sales: <span className="font-semibold text-green-600 dark:text-green-400">{formatCurrency(totalSalesAmount)}</span></span>
                <span className="text-slate-400">•</span>
                <span className="text-slate-600 dark:text-slate-400">Txns: <span className="font-semibold">{transactionHistory.length}</span></span>
              </div>
            </div>

            {/* Right: Minimal on mobile */}
            <div className="flex items-center gap-1.5 flex-shrink-0">
              {/* POS-first tools: always visible; never obscure product cards. */}
              <button
                type="button"
                onClick={() => setIsScannerOpen(true)}
                disabled={isCheckoutMode || isCheckingOut}
                className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-bold text-primary-foreground disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                aria-label="Scan product barcode or QR code"
              >
                <ScanLine aria-hidden="true" className="h-4 w-4" />
                <span>Scan</span>
              </button>
              <button
                type="button"
                onClick={() => setIsReceiptsHistoryOpen(true)}
                disabled={isCheckoutMode || isCheckingOut}
                className="relative inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg border border-border px-2 text-xs font-semibold disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                aria-label={`Session receipts history, ${receiptsHistory.length} receipts`}
              >
                <History aria-hidden="true" className="h-4 w-4" />
                <span className="hidden sm:inline">Receipts</span>
                {receiptsHistory.length > 0 && (
                  <span aria-hidden="true" className="absolute -right-1 -top-1 rounded-full bg-primary px-1 text-[10px] text-primary-foreground">
                    {receiptsHistory.length > 99 ? '99+' : receiptsHistory.length}
                  </span>
                )}
              </button>

              {/* Pending count badge */}
              {pendingCount > 0 && (
                <div className="flex items-center gap-0.5 rounded-full border border-dashed border-orange-400 bg-orange-50 dark:bg-orange-950/30 px-1.5 py-0.5 text-xs text-orange-600 dark:text-orange-400">
                  <RefreshCw className="h-2.5 w-2.5 animate-spin" />
                  <span>{pendingCount}</span>
                </div>
              )}

              {/* Logout Button */}
              <Button
                variant="ghost"
                size="sm"
                onClick={logout}
                className="text-destructive hover:text-destructive hover:bg-destructive/10 h-7 lg:h-8 px-2"
                title="Logout"
              >
                <LogOut className="h-4 w-4" />
                <span className="hidden lg:inline ml-1">Logout</span>
              </Button>
            </div>
          </div>
        </div>
      </header>

      {/* Scanner Bar removed - using modal-based BarcodeScannerZXing instead */}

      {/* Main content - Responsive grid (hidden during checkout) */}
      {!isCheckoutMode && (
      <div className="flex-1 w-full px-2 lg:px-4 py-2 lg:py-4 pb-24 lg:pb-4 overflow-hidden">
        <div className="grid gap-2 lg:gap-4 grid-cols-1 lg:grid-cols-[1fr_380px] xl:grid-cols-[1fr_420px] h-[calc(100vh-140px)] lg:h-[calc(100vh-100px)]">
          <section className="space-y-2 lg:space-y-3 overflow-hidden flex flex-col">
            <Card className="border-dashed lg:border-solid flex-1 flex flex-col overflow-hidden">
              <CardHeader className="p-2 lg:p-4 pb-0">
                {/* Search Bar - Compact on mobile */}
                <div className="flex items-center gap-2 rounded-full border bg-slate-50 dark:bg-slate-900/50 px-3 py-2">
                  <Search className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                  <Input
                    ref={searchInputRef}
                    placeholder="Search products..."
                    className="border-0 bg-transparent px-0 shadow-none focus-visible:ring-0 text-sm"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    aria-label="Search products"
                  />
                  {q && (
                    <button
                      onClick={() => setQ('')}
                      className="p-1 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-full"
                    >
                      <X className="h-3.5 w-3.5 text-muted-foreground" />
                    </button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="p-2 lg:pt-4 lg:px-4 flex-1 overflow-hidden flex flex-col">
                <Tabs value={tab} onValueChange={setTab} className="flex-1 flex flex-col overflow-hidden">
                  <TabsList className="w-full justify-start overflow-x-auto scrollbar-hide mb-2">
                    {categoryTabs.map((category) => (
                      <TabsTrigger 
                        key={category.id} 
                        value={category.id} 
                        className="px-3 lg:px-5 text-xs lg:text-sm whitespace-nowrap"
                      >
                        {category.label}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                  {categoryTabs.map((category) => (
                    <TabsContent key={category.id} value={category.id} className="flex-1 overflow-hidden mt-0 lg:mt-2">
                      <POSProductsListView
                        products={products}
                        onAddToCart={handleAddToCart}
                        isLoading={loading}
                        error={error || undefined}
                        formatCurrency={formatCurrency}
                        maxHeight="h-full"
                        cartQuantities={cartQuantities}
                      />
                    </TabsContent>
                  ))}
                </Tabs>
              </CardContent>
            </Card>

            {/* Recently Used Products - REMOVED */}

            {/* Favorite Products */}
            {favorites.length > 0 && (
              <FavoriteProducts
                products={favorites}
                onProductClick={(product) => {
                  const prod = products.find((p) => p._id === product._id);
                  if (prod) handleAddToCart(prod);
                }}
                onRemove={removeFromFavorites}
                onClear={clearFavorites}
              />
            )}

          </section>

          {/* Cart section - Hidden on mobile, shown on desktop */}
          <section className="hidden lg:flex flex-col overflow-y-auto h-full gap-1">
            {/* Cart Component - Fixed height, scrollable items */}
            <POSCartCompact
              cartItems={cartItems}
              subtotal={subtotal}
              totalDiscount={totalDiscount}
              tax={tax}
              total={total}
              customerName={customerName}
              isCheckingOut={isCheckingOut}
              checkoutMessage={checkoutMessage}
              checkoutError={checkoutError}
              formatCurrency={formatCurrency}
              shopSettings={shopSettings}
              selectedCustomer={selectedCustomer}
              loyaltyPointsToRedeem={loyaltyPointsToRedeem}
              onCustomerNameChange={setCustomerName}
              onSelectCustomer={setSelectedCustomer}
              onPointsRedemption={setLoyaltyPointsToRedeem}
              onRemoveItem={handleRemoveItem}
              onCheckout={handleCheckout}
            />

            {/* Held Sales - Clean card below cart */}
            {showHeldSales && heldSales.length > 0 && (
              <Card className="border-dashed flex-shrink-0">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Held Sales ({heldSales.length})</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {heldSales.map((sale) => (
                    <div
                      key={sale.id}
                      className="rounded-md border border-dashed px-3 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex-1 min-w-0">
                          <p className="font-medium truncate">{sale.customerName || 'Walk-in'}</p>
                          <p className="text-muted-foreground text-xs">{sale.items.reduce((sum, item) => sum + item.quantity, 0)} items • {formatCurrency(sale.total)}</p>
                        </div>
                        <div className="flex gap-1 flex-shrink-0">
                          <Button
                            size="sm"
                            variant="default"
                            onClick={() => handleResumeSale(sale.id!)}
                            className="h-8 px-2 text-xs"
                          >
                            Resume
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleDeleteHeldSale(sale.id!)}
                            className="h-8 w-8 p-0"
                          >
                            ×
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

            {/* Offline Queue - Clean card, scrollable if >5 items */}
            <Card className="border-dashed flex-1 flex flex-col overflow-hidden min-h-0">
              <CardHeader className="py-2 px-4 flex-shrink-0">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-xs">Offline Queue</CardTitle>
                  {pendingCount > 0 && (
                    <Badge variant="destructive" className="text-xs">{pendingCount} pending</Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent className="flex-1 overflow-y-auto min-h-0 space-y-1 px-3 py-2">
                {pendingCount === 0 ? (
                  <div className="flex items-center justify-center h-full text-xs text-muted-foreground">
                    <p>All orders synced</p>
                  </div>
                ) : (
                  <>
                    <div className="flex gap-2 pb-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isSyncingOffline}
                        onClick={handleSyncPending}
                        className="flex-1 h-8 text-xs"
                        aria-label="Sync pending orders"
                      >
                        {isSyncingOffline ? 'Syncing...' : 'Sync All'}
                      </Button>
                    </div>
                    {pendingOrders.map((order) => (
                      <div
                        key={order.id ?? order.createdAt}
                        className="rounded-md border border-dashed px-2 py-1.5 text-xs bg-red-50 dark:bg-red-950/30"
                      >
                        <div className="flex items-center justify-between gap-1 mb-0.5">
                          <div className="flex-1 min-w-0">
                            <p className="font-medium truncate text-xs">{order.customerName || 'Walk-in'}</p>
                            <p className="text-muted-foreground text-xs">{order.items.reduce((sum, item) => sum + item.quantity, 0)} items • {formatCurrency(order.total)}</p>
                          </div>
                        </div>
                        <div className="flex gap-0.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              if (order.id != null) {
                                await db.pendingOrders.delete(order.id);
                                refreshPendingCount();
                                toast({ type: 'info', title: 'Order cancelled' });
                              }
                            }}
                            className="flex-1 h-6 text-xs"
                          >
                            Cancel
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={async () => {
                              if (order.id != null) {
                                try {
                                  if (!token) {
                                    throw new Error('Authentication token not available. Please log in again.');
                                  }
                                  const payload = { ...order.payload, status: "completed", isOffline: false };
                                  const res = await fetch(`${config.apiUrl}/sales/checkout`, {
                                    method: "POST",
                                    headers: { 
                                      "Content-Type": "application/json",
                                      "Authorization": `Bearer ${token}`,
                                    },
                                    body: JSON.stringify(payload),
                                  });
                                  if (res.ok) {
                                    await db.pendingOrders.delete(order.id);
                                    refreshPendingCount();
                                    toast({ type: 'success', title: 'Order synced' });
                                  } else {
                                    toast({ type: 'error', title: 'Sync failed', message: `Status ${res.status}` });
                                  }
                                } catch (err: any) {
                                  toast({ type: 'error', title: 'Sync error', message: err?.message });
                                }
                              }
                            }}
                            className="flex-1 h-6 text-xs"
                          >
                            Retry
                          </Button>
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </CardContent>
            </Card>

          </section>
        </div>
      </div>
      )}

      {/* Barcode Scanner Modal */}
      <BarcodeScannerUnified
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScan={handleBarcodeScanned}
      />

      {/* Receipt Preview Modal */}
      <ReceiptPreviewModal
        isOpen={showReceiptPreview}
        receipt={lastReceipt}
        formatCurrency={formatCurrency}
        onPrint={() => {
          setIsReceiptOpen(true);
          setShowReceiptPreview(false);
          resetCheckout();
        }}
        onClose={() => {
          setShowReceiptPreview(false);
          resetCheckout();
        }}
      />

      {/* Receipt Modal */}
      <ReceiptModal
        isOpen={isReceiptOpen}
        onClose={() => setIsReceiptOpen(false)}
        receipt={lastReceipt}
      />

      {/* Receipts History Modal */}
      <ReceiptsHistoryModal
        isOpen={isReceiptsHistoryOpen}
        onClose={() => setIsReceiptsHistoryOpen(false)}
        receipts={receiptsHistory}
        formatMoney={formatCurrency}
      />

      {/* Payment Method Selection Modal - Shows after clicking Checkout */}
      <PaymentMethodModal
        isOpen={showPaymentMethodModal}
        total={total}
        itemCount={cartItems.reduce((sum, item) => sum + item.quantity, 0)}
        customerName={customerName || undefined}
        mpesaConfigStatus={mpesaConfigStatus}
        stripeConnectReady={stripeConnectReady}
        airtelTill={airtelSetup && airtelSetup.shopId === shop?.id && !pendingOrderId && !loyaltyPointsToRedeem &&
          (typeof navigator === 'undefined' || navigator.onLine) ? airtelSetup.till : undefined}
        shopCurrency={shop?.currency}
        onConfirm={handlePaymentMethodConfirm}
        onCancel={() => setShowPaymentMethodModal(false)}
        onPrepareCardOrder={prepareCardOrder}
      />

      {/* M-Pesa Payment Flow Modal */}
      <MpesaPaymentFlowEnhanced
        isOpen={showMpesaFlow}
        orderId={pendingOrderId || ''}
        amount={mpesaAmount ?? total}
        formatCurrency={formatCurrency}
        customerName={customerName || undefined}
        phoneNumber={mpesaPhoneNumber || undefined}
        onSuccess={handleMpesaSuccess}
        onCancel={handleMpesaCancel}
        onLeavePending={leaveMpesaPending}
        onBack={() => {
          handleMpesaCancel();
          setShowPaymentMethodModal(true);
        }}
      />

      {/* Keyboard Shortcuts Help Modal */}
      <KeyboardShortcutsHelp
        isOpen={showShortcutsHelp}
        onClose={() => setShowShortcutsHelp(false)}
      />

      {/* Mobile Cart Sheet */}
      <POSMobileCartSheet
        isOpen={showMobileCart}
        onClose={() => setShowMobileCart(false)}
        formatCurrency={formatCurrency}
        cartItems={cartItems}
        subtotal={subtotal}
        totalDiscount={totalDiscount}
        tax={tax}
        total={total}
        customerName={customerName}
        isCheckingOut={isCheckingOut}
        onCustomerNameChange={setCustomerName}
        onRemoveItem={handleRemoveItem}
        onUpdateQuantity={handleUpdateQuantity}
        onCheckout={handleCheckout}
        selectedCustomer={selectedCustomer}
        loyaltyPointsToRedeem={loyaltyPointsToRedeem}
        onSelectCustomer={setSelectedCustomer}
        onPointsRedemption={setLoyaltyPointsToRedeem}
        onClearCart={() => {
          setCartItems([]);
          setCustomerName('');
          toast({ type: 'info', title: 'Cart cleared' });
        }}
        productStocks={productStocks}
      />

      {/* Fixed Bottom Checkout Bar */}
      <POSCheckoutBar
        cartItemsCount={cartItems.length}
        cartTotal={total}
        isCheckingOut={isCheckingOut}
        receiptsCount={receiptsHistory.length}
        onHoldSale={handleHoldSale}
        onClearCart={handleClearCart}
        onApplyDiscount={() => {
          if (cartItems.length > 0) {
            const firstItem = cartItems[0];
            itemDiscount.open(firstItem.productId, firstItem.name, firstItem.unitPrice, firstItem.discount || 0);
          }
        }}
        onAddManualItem={() => {
          // TODO: Implement manual item addition
          toast({ type: 'info', title: 'Manual item', message: 'Feature coming soon' });
        }}
        onOpenScanner={() => setIsScannerOpen(true)}
        onCheckout={() => {
          // On mobile, open cart sheet first; on desktop, go straight to checkout
          if (window.innerWidth < 1024) {
            setShowMobileCart(true);
          } else {
            handleCheckout();
          }
        }}
        onOpenReceiptsHistory={() => setIsReceiptsHistoryOpen(true)}
        formatCurrency={formatCurrency}
      />
    </main>
  );
}

export default function POSPage() {
  return (
    <AuthGuard>
      <ShiftGuard>
        <POSContent />
      </ShiftGuard>
    </AuthGuard>
  );
}
