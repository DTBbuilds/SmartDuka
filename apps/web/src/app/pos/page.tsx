"use client";

import { airtelShopScope } from "@/lib/airtel-shop-scope";
import { catalogueScope, catalogueKey, makeCatalogueSnapshot, readCatalogueSnapshot, filterCatalogue, type CatalogueSnapshot } from "@/lib/offline-catalogue";
import { prepareOfflineCash, offlineCashStockAllowed } from "@/lib/offline-cash-preparation";
import {sameOutboxScope,validOutboxPayload,canonicalCashProof,classifyOutboxResponse,eligibleOutbox,type CashOutboxScope} from "@/lib/cash-outbox";
import {LockKeyhole} from 'lucide-react';
import {clearSession,getToken,getCsrfToken} from '@/lib/secure-session';
import {decodeWorkspaceClaims} from '@/lib/registration-handoff';
import {REGISTER_LOCK_KEY,REGISTER_DRAFT_KEY,validDraftLines,readRegisterDraft,sameRegisterScope,resolveDraftLines,canPreserveRegisterDraft,type RegisterScope} from '@/lib/register-lock-state';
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
import { db, getPendingOrdersByShop, persistCashOutbox,claimCashOutbox,completeCashOutbox,releaseCashOutbox,type PendingOrder } from "@/lib/db";
import Link from "next/link";
import { FIRST_PRODUCT_PATH } from "@/lib/first-product-setup";
import { useAuth } from "@/lib/auth-context";
import { useBranch } from "@/lib/branch-context";
import { config } from "@/lib/config";
import { useToast } from "@/lib/use-toast";
import { ToastContainer } from "@/components/toast-container";
import { BarcodeScannerUnified } from "@/components/barcode-scanner-unified";
import { parsePOSScanPayload } from "@/lib/pos-scan-payload";
import { RECEIPT_STYLE_ENDPOINT, RECEIPT_STYLE_UPDATED, type ReceiptStyle } from "@/lib/retail-receipt";
import { ReceiptModal } from "@/components/receipt-modal";
import { ReceiptData } from "@/lib/receipt-generator";
import { provisionalCashReceipt, type ProvisionalCashReceipt } from "@/lib/provisional-cash-receipt";
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogHeader } from "@smartduka/ui";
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
import { mpesaCheckoutBlock, type AirtelCheckoutStatus, type MpesaCheckoutStatus } from "@/lib/pos-payment-options";
import { MpesaPaymentFlowEnhanced } from "@/components/mpesa-payment-flow-enhanced";
import { KeyboardShortcutsHelp } from "@/components/keyboard-shortcuts-help";
import { useBarcodeScanner } from "@/hooks/use-barcode-scanner";
import { smartCache } from "@/lib/smart-cache-manager";
import { usePOSProducts } from "@/hooks/use-smart-cache";
import { POSStockReview } from "@/components/pos-stock-review";
import { POSCheckoutStatus } from "@/components/pos-checkout-status";
import { checkoutIssue, PosCheckoutError, PosSettingsError, readPosSettings, settingsIssues, type SettingsFailure } from "@/lib/pos-checkout-errors";
import { validateCheckoutSession, probeSupportsQuoteIntegrity, type CheckoutQuote } from "@/lib/checkout-session";
import { CustomerSelect } from "@/components/pos/customer-select";
import { CustomerWithLoyalty } from "@/hooks/use-customers";

type Product = {
  sku?: string;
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
  sku?: string;
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  discount?: number; // discount amount in Ksh
  discountType?: 'fixed' | 'percentage';
  image?: string;
};

function receiptOrderItems(items: Array<CartItem & { lineTotal?: number }> | undefined, cart: CartItem[]): ReceiptData['items'] {
  if (!Array.isArray(items) || !items.length) return cart.map(({ name, quantity, unitPrice, sku }) => ({ name, quantity, unitPrice, sku }));
  const skuByProduct = new Map(cart.map(item => [item.productId, item.sku]));
  return items.map(({ productId, name, quantity, unitPrice, lineTotal }) =>
    ({ name, quantity, unitPrice, lineTotal, sku: skuByProduct.get(productId) }));
}

type PendingOrderRow = {
  id?: number;
  createdAt: number;
  items: CartItem[];
  total: number;
  customerName?: string;
  customer?: CustomerWithLoyalty;
  heldShopId?: string;
  notes?: string;
  // Full stored checkout payload — replayed as-is on manual retry so the
  // original idempotencyKey is preserved.
  payload?: PendingOrder["payload"];
  outbox?:PendingOrder['outbox'];
};

const paymentOptions = [
  { id: 'airtel_money', label: 'Airtel Money', icon: Smartphone },
  { id: 'pochi_la_biashara',label:'Pochi la Biashara',icon:Smartphone },
  { id: "mpesa", label: "M-Pesa STK", icon: Smartphone },
  { id: "send_money", label: "Send Money", icon: Smartphone },
  { id: "cash", label: "Cash", icon: HandCoins },
  { id: "card", label: "Card", icon: CreditCard },
  { id: "qr", label: "Pay by QR", icon: QrCode },
];

function POSContent() {
  const [products, setProducts] = useState<Product[]>([]);
  const [offlineCatalogue, setOfflineCatalogue] = useState<{ expiresAt: number } | null>(null);
  const [offlinePreparedUntil, setOfflinePreparedUntil] = useState<number | null>(null);
  const liveCatalogueRef = useRef<{ token: string; snapshot: CatalogueSnapshot } | null>(null);
  const cashCapabilityRef = useRef<{ token: string; verifiedAt: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [emptyCatalogue, setEmptyCatalogue] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [tab, setTab] = useState("all");
  const [categories, setCategories] = useState<Category[]>([]);
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [checkoutMessage, setCheckoutMessage] = useState<string | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [stockReview, setStockReview] = useState<{ scope: string; limits: Record<string, number>; checking: boolean } | null>(null);
  const [catalogueRevision, setCatalogueRevision] = useState(0);
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [outboxReviewCount,setOutboxReviewCount]=useState(0);
  const [cashOutboxCapability,setCashOutboxCapability]=useState<string|null>(null);
  const syncingRef=useRef(false);
  const confirmingRef=useRef(false);
  const [isSyncingOffline, setIsSyncingOffline] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [orderNotes, setOrderNotes] = useState("");
  const [customerDialogOpen, setCustomerDialogOpen] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerWithLoyalty | null>(null);
  const [loyaltyPointsToRedeem, setLoyaltyPointsToRedeem] = useState(0);
  const [cashierId, setCashierId] = useState("local-cashier");
  const [cashierName, setCashierName] = useState("Offline Cashier");
  const [pendingOrders, setPendingOrders] = useState<PendingOrderRow[]>([]);
  const [localReceipt, setLocalReceipt] = useState<{token:string;receipt:ProvisionalCashReceipt} | null>(null);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<{ shopId: string; receipt: ReceiptData } | null>(null);
  const [currentTime, setCurrentTime] = useState<string>("");
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<string | null>(null);
  const [amountTendered, setAmountTendered] = useState(0);
  const [showPaymentConfirmation, setShowPaymentConfirmation] = useState(false);
  const [checkoutStep, setCheckoutStep] = useState(0);
  const [heldSales, setHeldSales] = useState<PendingOrderRow[]>([]);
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
  // QUALITY-CORE1: checkout is blocked until tax settings have resolved —
  // an unresolved/null settings state must never present a pre-tax total.
  const [settingsRequest, setSettingsRequest] = useState(0);
  const [settings, setSettings] = useState<{ shopId: string; token: string; request: number; data?: any; failure?: SettingsFailure } | null>(null);
  // POS-CURRENCY-CHECKOUT-P0: the canonical checkout quote, captured when the
  // cashier starts checkout and validated at every subsequent step. Cart,
  // payment modal, confirmation and submission must all agree with it.
  const [checkoutQuote, setCheckoutQuote] = useState<CheckoutQuote | null>(null);
  // POS-CURRENCY-CHECKOUT-P0: true only when the API advertises the
  // quote-integrity surface; gates the expectedTotal field so a web-first
  // deploy degrades gracefully against the old API.
  const [apiSupportsQuoteIntegrity, setApiSupportsQuoteIntegrity] = useState(false);
  const [airtelSetup, setAirtelSetup] = useState<{ shopId: string; till: string } | null>(null);
  const [airtelProbe, setAirtelProbe] = useState<{ shopId: string; token: string; request: number; available: boolean } | null>(null);
  const [pochiProbe,setPochiProbe]=useState<{shopId:string;token:string;request:number;available:boolean}|null>(null);
  const airtelAttempt = useRef<{ reference: string; till: string; submitted: boolean; shopId: string; method?:string; token?:string } | null>(null);
  const [airtelUnresolved, setAirtelUnresolved] = useState(false);
  const [businessTypeConfig, setBusinessTypeConfig] = useState<any>(null);
  const [orderType, setOrderType] = useState<string>('standard');
  const [tableNumber, setTableNumber] = useState<string>('');
  const [receiptHistoryState, setReceiptHistoryState] = useState<{ shopId: string; records: StoredReceipt[] }>();
  const [receiptStyleState, setReceiptStyleState] = useState<{ shopId: string; token: string; style: ReceiptStyle }>();
  const [isReceiptsHistoryOpen, setIsReceiptsHistoryOpen] = useState(false);
  const [showPaymentMethodModal, setShowPaymentMethodModal] = useState(false);
  const [showMpesaFlow, setShowMpesaFlow] = useState(false);
  const [mpesaPhoneNumber, setMpesaPhoneNumber] = useState('');
  // QUALITY-CORE1 R1: the STK push amount is the SERVER-DERIVED allocation
  // from the checkout response — never the client-quoted total.
  const [mpesaAmount, setMpesaAmount] = useState<number | null>(null);
  const [pendingOrderId, setPendingOrderId] = useState<string | null>(null);
  const [paymentStatus, setPaymentStatus] = useState<{
    shopId: string; token: string; request: number;
    mpesa: MpesaCheckoutStatus | null; stripe: boolean | undefined;
  } | null>(null);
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
  const formatCurrency = useCallback((value: number) => formatMoney(value, shop?.currency), [shop?.currency]);
  const { currentBranch, loading:branchLoading } = useBranch();
  const { toasts, toast, dismiss } = useToast();
  const { favorites, toggleFavorite, removeFavorite: removeFromFavorites, clearAll: clearFavorites } = useFavoriteProducts();
  const quantityPad = useQuantityPad();
  const itemDiscount = useItemDiscount();
  const stockSync = useStockSync(config.apiUrl, token);

  // State for keyboard shortcuts help
  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);
  const [selectedCartIndex, setSelectedCartIndex] = useState<number>(-1);

  // Setup keyboard shortcuts
  useKeyboardShortcuts(customerDialogOpen ? [] : [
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
        if (showPaymentMethodModal || showMpesaFlow || showPaymentConfirmation) {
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

  // Set current time on client to avoid hydration mismatch
  useEffect(() => {
    setCurrentTime(new Date().toLocaleString("en-KE"));
  }, []);

  // Get shopId from user context for multi-tenant isolation (moved up for receipts persistence)
  const shopId = user?.shopId || (shop as any)?._id || shop?.id || '';
  const [lockCapability,setLockCapability]=useState<string|null>(null);
  const [lockBusy,setLockBusy]=useState(false);
  const [draftAvailable,setDraftAvailable]=useState(false);
  const lockTransition=useRef(false);
  const currentRegisterScope=():RegisterScope|null=>{
    if(!token||!user||user.role!=='cashier'||!shopId||branchLoading)return null;
    try{
      const claims=decodeWorkspaceClaims(token);
      return typeof claims.sessionId==='string'&&claims.shopId===shopId&&claims.sub===user.sub
        ?{userId:user.sub,shopId,branchId:currentBranch?._id??null,sessionId:claims.sessionId}:null;
    }catch{return null;}
  };
  useEffect(()=>{
    setLockCapability(null);
    if(!token||user?.role!=='cashier'||!shopId)return;
    const ctrl=new AbortController();
    fetch(config.apiUrl+'/auth/register-lock-availability',{headers:{Authorization:'Bearer '+token},signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(8000)]),cache:'no-store'})
      .then(async r=>{const data=r.ok?await r.json():null;if(!ctrl.signal.aborted&&data?.available===true)setLockCapability(token);}).catch(()=>{});
    return()=>ctrl.abort();
  },[token,user?.role,shopId]);
  useEffect(()=>{
    try{
      const scope=currentRegisterScope(),draft=readRegisterDraft(sessionStorage.getItem(REGISTER_DRAFT_KEY));
      setDraftAvailable(!!scope&&!!draft&&sameRegisterScope(scope,draft.scope)&&draft.lines.length>0);
    }catch{setDraftAvailable(false);}
  },[token,user?.sub,shopId,currentBranch?._id,branchLoading]);
  const outboxScope=useMemo<CashOutboxScope|null>(()=>{
    if(!user?.sub||!token||!shopId||user.shopId!==shopId||branchLoading)return null;
    try{
      const claims=decodeWorkspaceClaims(token),branchId=String(claims.branchId??'');
      if(claims.sub!==user.sub||claims.shopId!==shopId||!Number.isFinite(claims.exp)||claims.exp*1000<=Date.now()||!['cashier','admin'].includes(claims.role)||String(currentBranch?._id??'')!==branchId)return null;
      return {shopId,userId:user.sub,branchId};
    }catch{return null;}
  },[user?.sub,user?.shopId,token,shopId,branchLoading,currentBranch?._id]);
  const outboxScopeRef=useRef(outboxScope);
  outboxScopeRef.current=outboxScope;
  const inventoryScope = `${shopId}:${currentBranch?._id ?? ''}`;
  const currentInventoryScope = useRef(inventoryScope);
  useEffect(() => { currentInventoryScope.current = inventoryScope; }, [inventoryScope]);
  const currentStockReview = stockReview?.scope === inventoryScope ? stockReview : null;
  const activeSettings = settings && settings.shopId === shopId && settings.token === token && settings.request === settingsRequest ? settings : null;
  const shopSettings = activeSettings?.data ?? null;
  const settingsReady = !!shopSettings && !!token && !offlineCatalogue;
  const currentPaymentStatus = paymentStatus && paymentStatus.shopId === shopId && paymentStatus.token === token &&
    paymentStatus.request === settingsRequest ? paymentStatus : null;
  const mpesaConfigStatus = currentPaymentStatus?.mpesa;
  const stripeConnectReady = currentPaymentStatus?.stripe;
  const airtelShopId = airtelShopScope(user?.shopId, shop);
  const airtelTillConfigured = typeof shopSettings?.airtelMoneyTill === 'string' && /^[0-9]{5,12}$/.test(shopSettings.airtelMoneyTill);
  const currentAirtelProbe = airtelProbe && airtelProbe.shopId === shopId && airtelProbe.token === token &&
    airtelProbe.request === settingsRequest ? airtelProbe : null;
  const airtelStatus: AirtelCheckoutStatus = !airtelShopId ? 'unavailable' : !shopSettings ? 'checking' : !airtelTillConfigured ? 'setup' :
    !currentAirtelProbe ? 'checking' : currentAirtelProbe.available ? 'ready' : 'unavailable';
  const pochiDestination=typeof shopSettings?.pochiBusinessPhone==='string'&&/^\+254[17]\d{8}$/.test(shopSettings.pochiBusinessPhone)?shopSettings.pochiBusinessPhone:undefined;
  const currentPochiProbe=pochiProbe&&pochiProbe.shopId===shopId&&pochiProbe.token===token&&pochiProbe.request===settingsRequest?pochiProbe:null;
  const pochiStatus:AirtelCheckoutStatus=!airtelShopId?'unavailable':!shopSettings?'checking':!pochiDestination?'setup':!currentPochiProbe?'checking':currentPochiProbe.available?'ready':'unavailable';
  const settingsFailure = !token ? 'session' : !shopId ? 'access' : activeSettings?.failure;
  const retrySettings = () => setSettingsRequest((current) => current + 1);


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

  const receiptsHistory = receiptHistoryState && receiptHistoryState.shopId === shopId ? receiptHistoryState.records : [];
  const receiptStyle = receiptStyleState && receiptStyleState.shopId === shopId && receiptStyleState.token === token
    ? receiptStyleState.style : undefined;

  useEffect(() => {
    if (!shopId || !token) return;
    const controller = new AbortController();
    let request = 0;
    const load = async () => {
      const revision = ++request;
      try {
        const res = await fetch(`${config.apiUrl}${RECEIPT_STYLE_ENDPOINT}`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
          cache: 'no-store',
        });
        if (!res.ok) return;
        const style = await res.json();
        if (style && !controller.signal.aborted && request === revision) {
          setReceiptStyleState({ shopId, token, style });
        }
      } catch { /* Receipt styling is optional and never blocks a sale. */ }
    };
    const refresh = () => { void load(); };
    refresh();
    window.addEventListener(RECEIPT_STYLE_UPDATED, refresh);
    window.addEventListener('focus', refresh);
    return () => {
      controller.abort();
      window.removeEventListener(RECEIPT_STYLE_UPDATED, refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [shopId, token]);

  useEffect(() => {
    if (!shopId) return;
    let records: StoredReceipt[] = [];
    try {
      const parsed = JSON.parse(localStorage.getItem(`receipts-history-${shopId}`) || '[]');
      const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
      if (Array.isArray(parsed)) records = parsed.filter((r: StoredReceipt) =>
        r && typeof r.orderNumber === 'string' && Array.isArray(r.items) && new Date(r.date).getTime() > sevenDaysAgo);
    } catch { /* Start with an empty local history if storage is unavailable. */ }
    setReceiptHistoryState({ shopId, records });
  }, [shopId]);

  useEffect(() => {
    if (!shopId || !receiptHistoryState || receiptHistoryState.shopId !== shopId) return;
    try {
      localStorage.setItem(`receipts-history-${shopId}`, JSON.stringify(receiptHistoryState.records.slice(0, 50)));
    } catch { /* Storage unavailable. The receipt is still reachable in this session. */ }
  }, [receiptHistoryState, shopId]);

  const rememberReceipt = (receipt: StoredReceipt) => {
    setReceiptHistoryState(prev => ({
      shopId,
      records: [receipt, ...(prev && prev.shopId === shopId ? prev.records : [])].slice(0, 50),
    }));
  };

  const categoryTabs = useMemo(
    () => [
      { id: "all", label: "All" },
      ...categories.map((category) => ({ id: category._id, label: category.name })),
    ],
    [categories],
  );

  const refreshPendingCount = useCallback(async () => {
    if(typeof window==='undefined'||!shopId)return;
    const scope=outboxScope;
    try{
      const rows=await getPendingOrdersByShop(shopId);
      if(outboxScopeRef.current!==scope)return;
      const visible=scope?rows.filter(r=>sameOutboxScope(r,scope)&&validOutboxPayload(r.payload,scope)):[];
      setPendingCount(visible.length);
      setOutboxReviewCount(rows.length-visible.length);
      setPendingOrders(visible.sort((a,b)=>b.createdAt-a.createdAt).map(order=>({
        id:order.id,createdAt:order.createdAt,items:order.payload.items,total:order.payload.expectedTotal!,
        payload:order.payload,outbox:order.outbox,
      })));
    }catch{
      setCheckoutError('Local sales storage could not be read. Do not clear browser data; existing sales may need recovery.');
    }
  },[shopId,outboxScope]);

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
      if (!token || !shopId) { setLoading(false); return; }
      let scope: ReturnType<typeof catalogueScope> = null;
      let expiry = 0;
      try {
        const claims = decodeWorkspaceClaims(token);
        if (!branchLoading && user?.sub) scope = catalogueScope(claims, shopId, user.sub, String(currentBranch?._id ?? ''));
        expiry = claims.exp * 1000;
      } catch { /* no local restoration for an invalid session */ }
      try {
        setLoading(true);
        setError(null);
        const params = new URLSearchParams();
        params.set("status", "active");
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
        const res = await fetch(url, { signal: controller.signal, headers, cache: "no-store" });
        if (!res.ok) throw new Error(`Failed to load products (${res.status})`);
        const prodText = await res.text();
        const data = prodText ? JSON.parse(prodText) : [];
        const normalized = (Array.isArray(data) ? data : []).map((product: any) => ({
          _id: product._id ?? product.id,
          name: product.name,
          price: product.price ?? 0,
          stock: Number.isFinite(product.checkoutStock) ? product.checkoutStock : product.stock,
          categoryId: product.categoryId,
          updatedAt: product.updatedAt,
          barcode: product.barcode,
          sku: product.sku,
          image: product.image || undefined,
        }));
        if (controller.signal.aborted || getToken() !== token) return;
        setOfflineCatalogue(null);
        setOfflinePreparedUntil(null);
        setEmptyCatalogue(Array.isArray(data) && data.length === 0 && !q && tab === "all");
        setProducts(normalized);
        if (scope && Array.isArray(data) && !q && tab === 'all') {
          const snapshot = makeCatalogueSnapshot(scope, normalized, expiry);
          if (snapshot) {
            liveCatalogueRef.current = { token, snapshot };
            void db.metadata.put({ key: catalogueKey(scope), shopId, value: JSON.stringify(snapshot), updatedAt: snapshot.savedAt }).catch(() => {});
          }
        }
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
        if (controller.signal.aborted || getToken() !== token) return;
        // Never treat a server rejection as permission to use local data.
        if (scope && e instanceof TypeError && navigator.onLine === false) {
          // Only live, in-memory owner preparation permits offline selling.
          // Search/category changes must not accidentally downgrade that register
          // to the persisted, display-only catalogue. Never restore authority
          // from IndexedDB, even if the stored catalogue is identical.
          const live = liveCatalogueRef.current, capability = cashCapabilityRef.current;
          try {
            const prepared = live?.token === token && capability?.token === token &&
              prepareOfflineCash(scope, live.snapshot, decodeWorkspaceClaims(token), capability.verifiedAt);
            if (prepared) {
              setOfflineCatalogue(null);
              setOfflinePreparedUntil(prepared.expiresAt);
              setProducts(filterCatalogue(prepared.catalogue, q, tab));
              setEmptyCatalogue(false);
              return;
            }
          } catch { /* no valid live preparation */ }
          setOfflinePreparedUntil(null);
          try {
            const stored = await db.metadata.get(catalogueKey(scope));
            const snapshot = readCatalogueSnapshot(stored?.value, scope);
            if (controller.signal.aborted || getToken() !== token) return;
            if (snapshot) {
              setOfflineCatalogue({ expiresAt: snapshot.expiresAt });
              setProducts(filterCatalogue(snapshot, q, tab));
              setEmptyCatalogue(false);
              return;
            }
          } catch { /* storage unavailable; preserve queued sales */ }
        }
        // An explicit server rejection or failed online refresh invalidates the
        // in-memory stock evidence; never fall back to it for offline checkout.
        liveCatalogueRef.current = null;
        setOfflinePreparedUntil(null);
        setProducts([]);
        setError('Unable to load products. Reconnect and try again.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    run();
    return () => controller.abort();
  }, [q, tab, currentBranch?._id, token, shopId, user?.sub, branchLoading, catalogueRevision]);

  // Tax is required. Business profile, Airtel readiness and capability probing
  // are separate and must never invalidate a good tax response.
  useEffect(() => {
    const controller = new AbortController();
    setAirtelSetup(null);
    setAirtelProbe(null);
    setPochiProbe(null);
    setBusinessTypeConfig(null);
    setOrderType('standard');
    setApiSupportsQuoteIntegrity(false);
    setCashOutboxCapability(null);
    cashCapabilityRef.current = null;
    const load = async () => {
      if (!shopId || !token) return;
      const base = config.apiUrl;
      const scope = { shopId, token, request: settingsRequest };
      const headers = { Authorization: `Bearer ${token}` };
      const fetchSetting = (path: string) => fetch(`${base}${path}`, {
        headers, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]), cache: 'no-store',
      });
      const path = `/shop-settings/${encodeURIComponent(shopId)}`;
      let data;
      try {
        data = await readPosSettings(await fetchSetting(path));
      } catch (error) {
        if (!controller.signal.aborted) {
          setSettings({ ...scope, failure: error instanceof PosSettingsError ? error.reason : 'unavailable' });
        }
        return;
      }
      if (controller.signal.aborted) return;

      // Do not open checkout while a new server's quote capability is still
      // being determined. Older APIs remain compatible when it is absent.
      try {
        const cap = await fetchSetting('/sales/checkout-capabilities');
        if (!controller.signal.aborted) setApiSupportsQuoteIntegrity(probeSupportsQuoteIntegrity(cap.status));
      } catch { /* old/offline API: omit the unsupported field */ }
      if (controller.signal.aborted) return;
      setSettings({ ...scope, data });
      void fetchSetting('/sales/cash-outbox-availability').then(async res=>{const body=res.ok?await res.json():null;if(!controller.signal.aborted&&body?.available===true){setCashOutboxCapability(token);cashCapabilityRef.current={token,verifiedAt:Date.now()};}}).catch(()=>{});

      void fetchSetting(`${path}/business-type-config`).then(async (res) => {
        const bt = res.ok ? await res.json() : null;
        if (controller.signal.aborted || !bt) return;
        setBusinessTypeConfig(bt);
        if (bt.posConfig?.defaultOrderType) setOrderType(bt.posConfig.defaultOrderType);
      }).catch(() => { /* optional profile */ });

      if(airtelShopId===shopId&&/^\+254[17]\d{8}$/.test(data.pochiBusinessPhone||'')){
        void fetchSetting('/sales/manual-pochi-availability').then(async res=>{const body=res.ok?await res.json():null;if(!controller.signal.aborted)setPochiProbe({...scope,available:body?.available===true});}).catch(()=>{if(!controller.signal.aborted)setPochiProbe({...scope,available:false});});
      }
      if (airtelShopId === shopId && /^[0-9]{5,12}$/.test(data.airtelMoneyTill || '')) {
        void fetchSetting('/sales/manual-airtel-availability').then(async (res) => {
          const body = res.ok ? await res.json() : null;
          if (controller.signal.aborted) return;
          const available = body?.available === true;
          setAirtelProbe({ ...scope, available });
          if (available) setAirtelSetup({ shopId, till: data.airtelMoneyTill });
        }).catch(() => {
          if (!controller.signal.aborted) setAirtelProbe({ ...scope, available: false });
        });
      }
    };
    void load();
    return () => controller.abort();
  }, [shopId, airtelShopId, token, settingsRequest]);

  useEffect(() => {
    if (!shopId || !token) return;
    const controller = new AbortController();
    const scope = { shopId, token, request: settingsRequest };
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
    const read = async (path: string, authenticated = true) => {
      const response = await fetch(config.apiUrl + path, {
        headers: authenticated ? { Authorization: 'Bearer ' + token } : undefined,
        signal, cache: 'no-store',
      });
      return response.ok ? response.json() : null;
    };
    const patch = (update: { mpesa: MpesaCheckoutStatus | null } | { stripe: boolean | undefined }) => {
      if (controller.signal.aborted) return;
      setPaymentStatus((previous) => ({
        ...scope,
        mpesa: null,
        stripe: undefined,
        ...(previous && previous.shopId === shopId && previous.token === token && previous.request === settingsRequest ? previous : {}),
        ...update,
      }));
    };
    if (shop?.currency === 'KES') {
      void read('/payments/mpesa/config/status').then(async (data) => {
        if (typeof data?.isConfigured !== 'boolean' || typeof data?.isEnabled !== 'boolean' || typeof data?.isVerified !== 'boolean') return;
        // Older API versions have no shop-scoped field. Only use the global
        // flag where it decisively applies to this shop (not a limited rollout).
        if (data.isConfigured && data.isEnabled && data.isVerified && typeof data.initiationAllowed !== 'boolean') {
          const pause = await read('/payments/mpesa/pause-status', false).catch(() => null);
          data.initiationAllowed = pause?.mode === 'canary' ? undefined :
            typeof pause?.paused === 'boolean' ? !pause.paused : undefined;
        }
        patch({ mpesa: data });
      }).catch(() => { /* unconfirmed; do not open the payment form */ });
    }
    void read('/stripe/connect/status').then((data) => {
      if (typeof data?.isCardReady === 'boolean') patch({ stripe: data.isCardReady });
    }).catch(() => { /* availability remains unknown instead of assuming setup is missing */ });
    return () => controller.abort();
  }, [shopId, shop?.currency, token, settingsRequest]);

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

  const payable = round2(Math.max(0, total - loyaltyPointsToRedeem));
  const unitsInCart = cartItems.reduce((count, item) => count + item.quantity, 0);

  // Create a map of productId -> quantity in cart for real-time stock display
  const cartQuantities = useMemo(() => {
    const quantities: Record<string, number> = {};
    cartItems.forEach(item => {
      quantities[item.productId] = item.quantity;
    });
    return quantities;
  }, [cartItems]);

  // Keep server-rejected quantities even when a product is no longer in
  // the current search/category. A later catalogue response can't override them.
  const productStocks = useMemo(() => {
    const stocks: Record<string, number> = { ...currentStockReview?.limits };
    for (const product of products) {
      if (product.stock !== undefined) {
        stocks[product._id] = Math.min(stocks[product._id] ?? Infinity, product.stock);
      }
    }
    return stocks;
  }, [products, currentStockReview]);
  const stockReviewLines = cartItems.flatMap(item => {
    const available = productStocks[item.productId];
    return available !== undefined && item.quantity > available ? [{ ...item, available: Math.floor(available) }] : [];
  });
  const stockCheckoutBlocked = stockReviewLines.length > 0 || !!currentStockReview?.checking;

  const refreshCatalogue = () => { liveCatalogueRef.current = null; setCatalogueRevision((revision) => revision + 1); };
  useEffect(() => {
    const reconnect = () => {
      liveCatalogueRef.current = null;
      cashCapabilityRef.current = null;
      setOfflinePreparedUntil(null);
      setCatalogueRevision(n => n + 1);
      setSettingsRequest(n => n + 1);
    };
    const disconnect = () => setCatalogueRevision(n => n + 1);
    window.addEventListener('online', reconnect);
    window.addEventListener('offline', disconnect);
    return () => { window.removeEventListener('online', reconnect); window.removeEventListener('offline', disconnect); };
  }, []);
  useEffect(() => {
    setProducts([]);
    setOfflineCatalogue(null);
    setOfflinePreparedUntil(null);
    setLocalReceipt(null);
    liveCatalogueRef.current = null;
    cashCapabilityRef.current = null;
  }, [shopId, user?.sub, currentBranch?._id, token]);
  useEffect(() => {
    if (offlinePreparedUntil === null) return;
    const timer = window.setTimeout(() => {
      liveCatalogueRef.current = null;
      setOfflinePreparedUntil(null);
      setCatalogueRevision(n => n + 1);
    }, Math.max(0, offlinePreparedUntil - Date.now()));
    return () => window.clearTimeout(timer);
  }, [offlinePreparedUntil]);
  useEffect(() => {
    if (!offlineCatalogue) return;
    const timer = window.setTimeout(() => {
      setProducts([]);
      setError('Saved catalogue expired. Reconnect to refresh products.');
    }, Math.max(0, offlineCatalogue.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [offlineCatalogue]);

  const reviewRejectedStock = (error: unknown) => {
    if (!(error instanceof PosCheckoutError) || !error.stockFailure) return false;
    const ids = new Set(cartItems.map(item => item.productId));
    const limits = Object.fromEntries(error.stockIssues.filter(line => ids.has(line.productId))
      .map(line => [line.productId, Math.floor(line.available)]));
    setCheckoutError(null);
    setFeedbackType(null);
    setShowPaymentMethodModal(false);
    setShowPaymentConfirmation(false);
    setIsCheckoutMode(false);
    setSelectedPaymentMethod(null);
    setCheckoutQuote(null);
    setShowMobileCart(window.innerWidth < 1024);
    refreshCatalogue();

    if (Object.keys(limits).length || !token) {
      setStockReview({ scope: inventoryScope, limits, checking: false });
      return true;
    }

    // Older API releases send no line data. Refresh the cart by ID rather
    // than relying on products in the current page or current search.
    setStockReview({ scope: inventoryScope, limits, checking: true });
    void (async () => {
      const cart = cartItems.slice(0, 40);
      let found = false;
      for (let i = 0; i < cart.length; i += 5) {
        await Promise.all(cart.slice(i, i + 5).map(async (item) => {
          try {
            const response = await fetch(`${config.apiUrl}/inventory/products/${encodeURIComponent(item.productId)}`, {
              headers: { Authorization: `Bearer ${token}` }, cache: 'no-store',
              signal: AbortSignal.timeout(5000),
            });
            if (!response.ok) return;
            const product = await response.json();
            const cap = !product || product.deletedAt != null || product.status === 'inactive' ? 0 : product.stock;
            if (Number.isFinite(cap) && cap >= 0) {
              limits[item.productId] = Math.floor(cap);
              if (item.quantity > cap) found = true;
            }
          } catch { /* Never replace an unknown quantity with guessed stock. */ }
        }));
      }
      if (currentInventoryScope.current !== inventoryScope) return;
      setStockReview({ scope: inventoryScope, limits, checking: false });
      if (!found) setCheckoutError('Stock could not be confirmed for this sale. Review the cart and try again.');
    })();
    return true;
  };

  const handleAddToCart = useCallback((product: Product, options?: { fromBarcode?: boolean; showFeedback?: boolean }) => {
    const { fromBarcode = false, showFeedback = true } = options || {};
    
    // Use functional update to get current cart state and avoid stale closures
    if(lockTransition.current)return;
    if (offlineCatalogue) { toast({type:"info",title:"Saved catalogue",message:"Reconnect to confirm stock and prices before adding products."}); return; }
    setCartItems((prev) => {
      // Check current quantity in cart
      const existingItem = prev.find((item) => item.productId === product._id);
      const currentInCart = existingItem?.quantity || 0;
      const availableStock = Math.min(product.stock ?? 0, productStocks[product._id] ?? Infinity) - currentInCart;
      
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
          sku: product.sku,
          image: product.image,
        },
      ];
    });
  }, [toast, productStocks, offlineCatalogue]);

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
    enabled: !customerDialogOpen && !isScannerOpen && !showPaymentMethodModal && !showMpesaFlow, // Disable when modals are open
    onBarcodeScanned: handleBarcodeScanned,
    minLength: 4,
    maxLength: 50,
    scanTimeout: 150,
    allowAlphanumeric: true,
  });

  // Only already-open, recently verified owner registers may queue simple cash sales.
  // No cached credential or persisted catalogue can bootstrap this authority.
  const openProvisionalReceipt = async (id: number) => {
    const scope = outboxScope;
    if (!scope || !token || getToken() !== token) return;
    try {
      const row = await db.pendingOrders.get(id);
      if (getToken() !== token || outboxScopeRef.current !== scope) return;
      const receipt = row && provisionalCashReceipt(row,scope);
      if (receipt) setLocalReceipt({token,receipt});
      else toast({type:"info",title:"Provisional receipt unavailable",message:"Check the current order or reconciliation status. Older queued sales may not have a saved currency."});
    } catch {
      toast({type:"error",title:"Could not read local sale",message:"Do not clear app data. Reconnect and review pending sales."});
    }
  };
  const getOfflineCashPreparation = () => {
    const live = liveCatalogueRef.current, capability = cashCapabilityRef.current;
    if (!token || getToken() !== token || !outboxScope || !settingsReady || !apiSupportsQuoteIntegrity ||
      cashOutboxCapability !== token || live?.token !== token || capability?.token !== token ||
      user?.role !== 'admin' || shop?.status !== 'active' || selectedCustomer || customerName.trim() ||
      orderNotes.trim() || loyaltyPointsToRedeem || cartItems.some(i => !!i.discount) ||
      orderType !== 'standard' || tableNumber || pendingOrderId || airtelAttempt.current?.submitted) return null;
    try {
      const preparation = prepareOfflineCash(outboxScope,live.snapshot,decodeWorkspaceClaims(token),capability.verifiedAt);
      return preparation && offlineCashStockAllowed(preparation,outboxScope,cartItems,[]) ? preparation : null;
    } catch { return null; }
  };
  const offlineCashBlockedMessage = 'Offline cash checkout needs a recently verified owner register and current saved stock. Reconnect before taking payment.';
  // New checkout flow: clicking checkout opens payment method selection
  const handleCheckout = (): boolean => {
    if (lockTransition.current || customerDialogOpen || isCheckingOut) return false;
    if (airtelAttempt.current?.submitted && airtelAttempt.current.shopId === shopId) {
      setSelectedPaymentMethod(airtelAttempt.current.method||'airtel_money');
      setShowPaymentConfirmation(true);
      return true;
    }
    if (cartItems.length === 0) {
      toast({ type: 'info', title: 'Cart is empty', message: 'Add items before checkout' });
      return false;
    }
    if (navigator.onLine === false && !getOfflineCashPreparation()) { setCheckoutError(offlineCashBlockedMessage); return false; }
    if (stockCheckoutBlocked || !settingsReady) {
      if (typeof window !== 'undefined' && window.innerWidth < 1024) setShowMobileCart(true);
      return false;
    }
    if (!Number.isFinite(payable) || payable <= 0) {
      setCheckoutError('The sale total must be greater than zero. Review the items and discounts.');
      return false;
    }
    setCheckoutError(null);
    // POS-CURRENCY-CHECKOUT-P0: freeze the canonical quote for this checkout
    // session. Every later step validates against it.
    setCheckoutQuote({
      itemCount: unitsInCart,
      total: payable,
      currency: shop?.currency,
    });

    // Show payment method modal - user selects payment method after clicking checkout
    setShowPaymentMethodModal(true);
    return true;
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
    if (navigator.onLine === false) throw new Error("Card payments require an internet connection.");
    if (!settingsReady || !checkoutQuote || checkoutQuote.total !== payable) throw new PosCheckoutError(409, { code: 'POS_QUOTE_CHANGED' });
    const payableTotal = checkoutQuote.total;
    const payload: any = {
      items: cartItems.map((item) => ({
        productId: item.productId,
        name: item.name,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
      })),
      taxRate: shopSettings?.tax?.enabled ? shopSettings.tax.rate : 0,
      ...(apiSupportsQuoteIntegrity ? { expectedTotal: payableTotal } : {}),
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
      const problem = new PosCheckoutError(res.status, order);
      reviewRejectedStock(problem);
      throw problem;
    }

    const orderId = order._id || order.id;
    // QUALITY-CORE1 R1: the PaymentIntent amount must be the SERVER-DERIVED
    // stripe allocation from the checkout response — the client quote can
    // diverge (tax settings, loyalty, price changes) and the server rejects
    // initiation when the hint doesn't match the allocation.
    const serverAllocation = (order.payments ?? []).find(
      (p: any) => p.method === 'stripe',
    );
    const chargedAmount = serverAllocation?.amount;
    if (!orderId || typeof chargedAmount !== 'number' || !Number.isFinite(chargedAmount) || chargedAmount <= 0) {
      throw new PosCheckoutError(409);
    }
    setPendingOrderId(orderId);
    return {
      orderId,
      orderNumber: order.orderNumber,
      amountMinor: toCents(chargedAmount, shop?.currency),
      currency: getCurrencyConfig(shop?.currency).stripeCurrency,
    };
  };

  // Called when user selects a payment method from the modal
  const handlePaymentMethodConfirm = async (paymentMethod: string, cashAmountTendered?: number, referenceOrPhone?: string) => {
    setShowPaymentMethodModal(false);
    if (navigator.onLine === false && (paymentMethod !== "cash" || !getOfflineCashPreparation())) {
      setCheckoutError(paymentMethod === "cash" ? offlineCashBlockedMessage : "This payment method requires an internet connection.");
      return;
    }
    if (!settingsReady || !checkoutQuote || checkoutQuote.total !== payable) {
      toast({ type: 'error', ...checkoutIssue(new PosCheckoutError(409, { code: 'POS_QUOTE_CHANGED' })) });
      return;
    }
    if (paymentMethod === 'mpesa' && (shop?.currency !== 'KES' || mpesaCheckoutBlock(mpesaConfigStatus))) {
      setSelectedPaymentMethod(null);
      setCheckoutError('M-Pesa availability could not be confirmed. Refresh payment options before starting a payment.');
      return;
    }
    if (navigator.onLine === false && paymentMethod === 'cash') {
      const prep = getOfflineCashPreparation();
      const scope = outboxScope;
      try {
        if (!prep || !scope || !offlineCashStockAllowed(prep,scope,cartItems,await getPendingOrdersByShop(scope.shopId)) || getToken()!==token || outboxScopeRef.current!==scope) {
          setCheckoutError('Offline stock is insufficient or could not be verified. Reconnect before accepting cash.');
          return;
        }
      } catch {
        setCheckoutError('Local sales storage is unavailable. Do not clear app data; reconnect before accepting cash.');
        return;
      }
    }
    setSelectedPaymentMethod(paymentMethod);

    if(paymentMethod==='pochi_la_biashara'){
      if(pochiStatus!=='ready'||!pochiDestination||!airtelShopId||!token||!referenceOrPhone||pendingOrderId||loyaltyPointsToRedeem||navigator.onLine===false){setSelectedPaymentMethod(null);toast({type:'error',title:'Pochi recording unavailable',message:'Review existing payment evidence.'});return;}
      airtelAttempt.current={method:paymentMethod,reference:referenceOrPhone,till:pochiDestination,submitted:false,shopId:airtelShopId,token};
      setIsCheckoutMode(true);setCheckoutStep(1);setShowPaymentConfirmation(true);
    } else if (paymentMethod === 'airtel_money') {
      if (shop?.currency !== 'KES' || airtelStatus !== 'ready' || !airtelSetup || airtelSetup.shopId !== airtelShopId || !referenceOrPhone || pendingOrderId || loyaltyPointsToRedeem || navigator.onLine === false) {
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
          ...(apiSupportsQuoteIntegrity ? { expectedTotal: checkoutQuote.total } : {}),
          payments: [
            {
              method: 'mpesa',
              amount: checkoutQuote.total,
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
          throw new PosCheckoutError(res.status, order);
        }
        setPendingOrderId(order._id || order.id);
        // QUALITY-CORE1 R1: charge the server-derived allocation, not the
        // client quote — they differ whenever client tax settings, loyalty
        // redemption, or product prices diverged from server truth.
        const serverAllocation = (order.payments ?? []).find(
          (p: any) => p.method === 'mpesa',
        );
        setMpesaAmount(
          typeof serverAllocation?.amount === 'number'
            ? serverAllocation.amount
            : null,
        );
        setMpesaPhoneNumber(phoneNumber);
        setShowMpesaFlow(true);
        setIsCheckingOut(false);
        setFeedbackType(null);
      } catch (err: any) {
        setIsCheckingOut(false);
        if (reviewRejectedStock(err)) return;
        setCheckoutError(checkoutIssue(err).message);
        setFeedbackType(null);
        setShowMobileCart(window.innerWidth < 1024);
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
  const handleMpesaSuccess = async (receiptNumber: string) => {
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
      customerName: selectedCustomer?.name || customerName || undefined,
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
      date: canonicalOrder?.createdAt ? new Date(canonicalOrder.createdAt) : new Date(),
      style: receiptStyle,
      branchName: currentBranch?.name,
      taxInclusive: shopSettings?.tax?.inclusive === true,
      items: receiptOrderItems(canonicalOrder?.items, cartItems),
      subtotal: orderSubtotal,
      tax: orderTax,
      taxRate: shopSettings?.tax?.enabled ? shopSettings.tax.rate : 0,
      total: orderTotal,
      discount: canonicalOrder?.loyaltyDiscount,
      customerName: selectedCustomer?.name || customerName || undefined,
      cashierName,
      paymentMethod: methodKey === 'mpesa' ? 'mpesa' : 'card',
      mpesaReceiptNumber: methodKey === 'mpesa' ? providerRef : undefined,
      // Shop details from settings or defaults
      shopName: receiptSettings.shopName || shop?.name,
      shopAddress: receiptSettings.shopAddress,
      shopPhone: receiptSettings.shopPhone,
      shopEmail: receiptSettings.shopEmail,
      shopTaxPin: receiptSettings.shopTaxPin,
      footerMessage: receiptSettings.footerMessage || 'Thank you for your purchase!',
      currency: canonicalOrder?.currency || shop?.currency,
      // Loyalty points info
      loyaltyPointsRedeemed: loyaltyPointsToRedeem > 0 ? loyaltyPointsToRedeem : undefined,
      loyaltyDiscount: loyaltyPointsToRedeem > 0 ? loyaltyPointsToRedeem : undefined,
      loyaltyPointsBalance: mpesaLoyaltyBalance,
    };
    setLastReceipt({ shopId, receipt });
    
    // Add to receipts history
    const storedReceipt: StoredReceipt = {
      ...receipt,
      id: `receipt-${pendingOrderId || Date.now()}`,
    };
    rememberReceipt(storedReceipt);
    
    // Show receipt preview
    setShowReceiptPreview(true);
    
    toast({ type: 'success', title: 'Payment successful', message: providerRef ? `${methodLabel} reference: ${providerRef}` : `${methodLabel} payment confirmed` });
    
    // Refresh server stock after a recorded sale, never double-decrement locally.
    refreshCatalogue();
    setStockReview(null);
    // Clear only the completed sale, before a new cart can be started.
    setShowPaymentConfirmation(false);
    setIsCheckoutMode(false);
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
  };

  // Handle M-Pesa payment cancel
  const handleMpesaCancel = () => {
    setShowMpesaFlow(false);
    setPendingOrderId(null);
    setMpesaPhoneNumber('');
    setMpesaAmount(null);
    setCheckoutQuote(null);
    clearCheckoutIdempotencyKey();
    toast({ type: 'info', title: 'Payment cancelled', message: 'M-Pesa payment was cancelled' });
  };

  const handleConfirmPayment = async () => {
    if(lockTransition.current)return;
    const recordingPochi=selectedPaymentMethod==='pochi_la_biashara';
    const recordingAirtel = selectedPaymentMethod === 'airtel_money'||recordingPochi;
    if (isCheckingOut || (!recordingAirtel && airtelAttempt.current?.submitted && airtelAttempt.current.shopId === shopId)) return;
    if(confirmingRef.current)return;
    confirmingRef.current=true;
    let claimedCash:PendingOrder|undefined;
    let cashScope:CashOutboxScope|null=null;
    try {
      if (!token || !settingsReady || !checkoutQuote) {
        setIsCheckoutMode(false);
        setShowPaymentConfirmation(false);
        setCheckoutQuote(null);
        return;
      }

      // POS-CURRENCY-CHECKOUT-P0 — SUBMISSION GUARDS. Nothing is submitted,
      // queued, or cleared unless the checkout session is internally
      // consistent.
      const verdict = validateCheckoutSession({
        cartItemsCount: unitsInCart,
        cartTotal: payable,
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
        if (!attempt || attempt.shopId !== airtelShopId || pendingOrderId) throw new Error('Check the existing payment before taking another.');
        if (navigator.onLine === false) throw new Error('Reconnect, then record the same Airtel receipt. Do not take payment again.');
        if (loyaltyPointsToRedeem) throw new Error('Manual Airtel is not available with loyalty redemption.');
        paymentDetails.reference = attempt.reference;
        if(recordingPochi){
          if(attempt.method!=='pochi_la_biashara'||attempt.token!==token||pochiStatus!=='ready'||attempt.till!==pochiDestination)throw new Error('Pochi configuration or session changed. Review existing payment evidence.');
          paymentDetails.manualPochiDestination=attempt.till;
        }else{
          if(attempt.method==='pochi_la_biashara')throw new Error('Payment method changed.');
          paymentDetails.manualAirtelTill = attempt.till;
        }
        paymentDetails.cashierConfirmedReceipt = true;
        attempt.submitted = true;
      }

      // Add cash-specific details
      if (selectedPaymentMethod === 'cash') {
        paymentDetails.amountTendered = amountTendered;
        paymentDetails.change = Math.max(0, round2(amountTendered - payable));
      }
      
      // Add customer phone if available
      if (customerName) {
        paymentDetails.customerPhone = customerName; // Could be phone in some cases
      }

      // Apply loyalty discount to payment amount
      const finalTotal = payable;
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
        ...(apiSupportsQuoteIntegrity || recordingAirtel ? { expectedTotal: finalTotal } : {}),
        payments: [paymentDetails],
        status: "completed" as const,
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
      if(selectedPaymentMethod==='cash'&&cashOutboxCapability===token&&outboxScope&&apiSupportsQuoteIntegrity&&!selectedCustomer&&!customerName.trim()&&!orderNotes.trim()&&!loyaltyPointsToRedeem&&!cartItems.some(i=>!!i.discount)&&orderType==='standard'&&!tableNumber){
        cashScope=outboxScope;
        payload.cashOutbox=true;
        payload.cashOutboxBranchId=cashScope.branchId;
        payload.cashierId=cashScope.userId;
        payload.isOffline=navigator.onLine===false;
        // Commit immutable intent before any network submission.
        const preparation = payload.isOffline ? getOfflineCashPreparation() : undefined;
        if (payload.isOffline && !preparation) { setCheckoutError(offlineCashBlockedMessage); resetCheckout(); return; }
        try { claimedCash=await persistCashOutbox(cashScope,payload,preparation ?? undefined,shop?.currency); }
        catch (error) { if (payload.isOffline) { resetCheckout(); setCheckoutError("Cash sale not saved. Keep the cart and review any cash already received; reconnect before retrying."); return; } throw error; }
        if(getToken()!==token||outboxScopeRef.current!==cashScope||!navigator.onLine)throw new PosCheckoutError(0);
      }
      if (navigator.onLine === false && !claimedCash) { resetCheckout(); setCheckoutError("Sale not submitted. Reconnect before taking payment."); return; }
      const res = await fetch(`${config.apiUrl}/sales/checkout`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
        signal:AbortSignal.timeout(20000),
      }).catch(() => { throw new PosCheckoutError(0); });

      const responseText = await res.text();
      let order;
      try {
        order = responseText ? JSON.parse(responseText) : {};
      } catch {
        order = {};
      }

      if (!res.ok) throw new PosCheckoutError(res.status, order);
      if(claimedCash&&cashScope){
        if(!canonicalCashProof(claimedCash,cashScope,order)||!await completeCashOutbox(cashScope,claimedCash,order))throw new PosCheckoutError(409,{code:'POS_CASH_OUTBOX_REVIEW'});
        claimedCash=undefined;
      }
      if (!order?._id && !order?.id && !order?.orderNumber) throw new Error('Sale not confirmed');
      if (recordingAirtel) {
        if (order.paymentStatus !== 'paid' || !order.orderNumber || (recordingPochi&&(order.status!=='completed'||order.pochiCompletion!=='complete'))) {
          throw new Error('SmartDuka did not confirm the saved sale.');
        }
        airtelAttempt.current = null;
        setAirtelUnresolved(false);
      }
      setCheckoutStep(3);
      setFeedbackType('success');
      setFeedbackMessage('Payment processed successfully!');
      setCheckoutMessage(`Order ${order.orderNumber ?? "created"} completed successfully.`);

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
        customerName: selectedCustomer?.name || customerName || undefined,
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
        date: order.createdAt ? new Date(order.createdAt) : new Date(),
        style: receiptStyle,
        branchName: currentBranch?.name,
        taxInclusive: shopSettings?.tax?.inclusive === true,
        items: receiptOrderItems(order.items, cartItems),
        subtotal: order.subtotal ?? subtotal,
        tax: order.tax ?? tax,
        taxRate: shopSettings?.tax?.enabled ? shopSettings.tax.rate : 0,
        total: order.total ?? total,
        discount: order.loyaltyDiscount,
        customerName: selectedCustomer?.name || customerName || undefined,
        cashierName,
        paymentMethod: selectedPaymentMethod || 'cash',
        paymentReference: recordingAirtel ? order.payments?.[0]?.reference : undefined,
         pochiVerification: recordingPochi&&order.payments?.[0]?.pochiVerification==='merchant_confirmed'?'merchant_confirmed' as const:undefined,
        amountTendered: selectedPaymentMethod === 'cash' ? amountTendered : undefined,
        change: selectedPaymentMethod === 'cash' ? Math.max(0, amountTendered - (order.total ?? payable)) : undefined,
        // Shop details from settings or defaults
        shopName: receiptSettings.shopName || shop?.name,
        shopAddress: receiptSettings.shopAddress,
        shopPhone: receiptSettings.shopPhone,
        shopEmail: receiptSettings.shopEmail,
        shopTaxPin: receiptSettings.shopTaxPin,
        footerMessage: receiptSettings.footerMessage || 'Thank you for your purchase!',
        currency: order.currency || shop?.currency,
        // Loyalty points info
        loyaltyPointsEarned: loyaltyEarned > 0 ? loyaltyEarned : undefined,
        loyaltyPointsRedeemed: loyaltyPointsToRedeem > 0 ? loyaltyPointsToRedeem : undefined,
        loyaltyDiscount: loyaltyPointsToRedeem > 0 ? loyaltyPointsToRedeem : undefined,
        loyaltyPointsBalance: loyaltyBalance,
      };
      setLastReceipt({ shopId, receipt });
      
      // Add to receipts history
      const storedReceipt: StoredReceipt = {
        ...receipt,
        id: `receipt-${order.orderNumber || Date.now()}`,
      };
      rememberReceipt(storedReceipt);
      
      // Show receipt preview instead of auto-printing
      setShowReceiptPreview(true);
      
      refreshCatalogue();
      setStockReview(null);
      // Clear only the completed sale, before a new cart can be started.
      setShowPaymentConfirmation(false);
      setIsCheckoutMode(false);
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
    } catch (err: any) {
      if(claimedCash&&cashScope){
        const result=classifyOutboxResponse(err instanceof PosCheckoutError?err.status:0);
        try{await releaseCashOutbox(cashScope,claimedCash,result.state,result.reason);}catch{/* Durable row retained; lease will expire. */}
        if(getToken()===token&&outboxScopeRef.current===cashScope){
          setCartItems([]);setOrderNotes('');setCustomerName('');setSelectedCustomer(null);setLoyaltyPointsToRedeem(0);
          setSelectedPaymentMethod(null);setCheckoutQuote(null);setShowPaymentConfirmation(false);setIsCheckoutMode(false);
          clearCheckoutIdempotencyKey();setFeedbackType(null);setAmountTendered(0);
          setCheckoutMessage(result.state==='queued'?'Cash sale saved locally — awaiting server confirmation. Do not collect cash again.':'Cash sale preserved — reconciliation required. Do not collect cash again.');
          if (claimedCash.id != null) void openProvisionalReceipt(claimedCash.id);
          refreshPendingCount();
        }
        return;
      }
      if (recordingAirtel) {
        const definitive = !recordingPochi && err instanceof PosCheckoutError && err.status >= 400 && err.status < 500 && ![408, 429].includes(err.status);
        if (definitive && airtelAttempt.current) airtelAttempt.current.submitted = false;
        setAirtelUnresolved(!definitive && !!airtelAttempt.current?.submitted);
        const message = 'Sale not confirmed. Check Orders and the shop receipt before recording it again. Do not take payment again.';
        setCheckoutError(message);
        setCheckoutStep(1);
        setFeedbackType('error');
        setFeedbackMessage(message);
        toast({ type: 'error', title: recordingPochi?'Pochi receipt not confirmed':'Airtel receipt not confirmed', message });
        return;
      }
      if (reviewRejectedStock(err)) return;
      setIsCheckoutMode(false);
      setShowPaymentConfirmation(false);
      setSelectedPaymentMethod(null);
      setCheckoutQuote(null);
      if (token && err instanceof PosCheckoutError && err.taxFailure) {
        setSettings({ shopId, token, request: settingsRequest, failure: err.taxFailure });
      }
      const issue = checkoutIssue(err);
      // One persistent cart notice, not competing overlays above and below.
      if (!(err instanceof PosCheckoutError && err.taxFailure)) setCheckoutError(issue.message);
      setFeedbackType(null);
      setShowMobileCart(window.innerWidth < 1024);
    } finally {
      confirmingRef.current=false;
      setIsCheckingOut(false);
    }
  };

  // Reset checkout mode and related states.
  // POS-CURRENCY-CHECKOUT-P0: cancelling the checkout session must NOT
  // destroy the cart — the cashier may cancel to fix a customer name, swap
  // payment method, or correct tender. Cart clearing is an explicit action
  // (Clear button / F4) or a post-success/post-offline-queue step.
  const resetCheckout = () => {
    if (airtelAttempt.current?.submitted && airtelAttempt.current.shopId === shopId) return;
    airtelAttempt.current = null;
    setAirtelUnresolved(false);
    setIsCheckoutMode(false);
    setShowPaymentConfirmation(false);
    setCheckoutStep(0);
    setSelectedPaymentMethod(null);
    setAmountTendered(0);
    // Cancelling payment keeps the customer and redemption with the cart.
    setFeedbackType(null);
    setShowSuccessAnimation(false);
    setCheckoutQuote(null);
  };

  useEffect(() => {
    if (cartItems.length === 0) {
      setSelectedCustomer(null);
      setCustomerName('');
      setLoyaltyPointsToRedeem(0);
    }
  }, [cartItems.length]);

  useEffect(() => {
    if (loyaltyPointsToRedeem > 0 && total <= loyaltyPointsToRedeem) {
      setLoyaltyPointsToRedeem(0);
      if (cartItems.length) toast({ type: 'info', title: 'Points reset', message: 'The cart total changed. Choose points again before checkout.' });
    }
  }, [total, loyaltyPointsToRedeem, cartItems.length, toast]);

  const selectSaleCustomer = (customer: CustomerWithLoyalty | null) => {
    setSelectedCustomer(customer);
    setCustomerName('');
    setLoyaltyPointsToRedeem(0);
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
    const stock = productStocks[productId];
    if (stock !== undefined && quantity > stock) {
      setCheckoutError(`Only ${stock} available. Choose a lower quantity.`);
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
      customerName: selectedCustomer?.name || customerName || 'Walk-in',
      customer: selectedCustomer ?? undefined,
      heldShopId: shopId,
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
    if (!sale || sale.heldShopId !== shopId) return;

    if (cartItems.length > 0) {
      const confirmed = window.confirm(
        'Current cart has items. Resume will replace them. Continue?'
      );
      if (!confirmed) return;
    }

    setCartItems(sale.items);
    setCustomerName(sale.customer ? '' : sale.customerName || '');
    setSelectedCustomer(sale.customer ?? null);
    setLoyaltyPointsToRedeem(0);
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

  const handleSyncPending = useCallback(async()=>{
    const scope=outboxScope;
    if(!scope||!token||getToken()!==token||cashOutboxCapability!==token||!navigator.onLine||syncingRef.current||confirmingRef.current||lockTransition.current)return;
    syncingRef.current=true;setIsSyncingOffline(true);
    let success=0,review=0;
    try{
      const rows=(await getPendingOrdersByShop(scope.shopId)).filter(r=>eligibleOutbox(r,scope)).sort((a,b)=>a.createdAt-b.createdAt).slice(0,20);
      for(const row of rows){
        if(getToken()!==token||outboxScopeRef.current!==scope||!navigator.onLine||lockTransition.current||confirmingRef.current)break;
        if(row.id==null)continue;
        const claim=await claimCashOutbox(scope,row.id);
        if(!claim)continue;
        try{
          if(getToken()!==token||outboxScopeRef.current!==scope||lockTransition.current){await releaseCashOutbox(scope,claim,'queued','Workspace changed');break;}
          const res=await fetch(config.apiUrl+'/sales/checkout',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(claim.payload),signal:AbortSignal.timeout(20000),cache:'no-store'});
          const data=await res.json().catch(()=>null);
          if(res.ok&&canonicalCashProof(claim,scope,data)&&await completeCashOutbox(scope,claim,data)){success++;continue;}
          const outcome=res.ok?{state:'review' as const,reason:'Canonical sale confirmation missing'}:classifyOutboxResponse(res.status);
          await releaseCashOutbox(scope,claim,outcome.state,outcome.reason);
          if(outcome.state==='review')review++;
          if(!res.ok&&[401,403,429].includes(res.status))break;
        }catch{
          await releaseCashOutbox(scope,claim,'queued','Connection unavailable').catch(()=>{});
          break;
        }
      }
    }catch{if(getToken()===token)setCheckoutError('Offline sales could not be synchronised. Local records retained.');}
    finally{
      syncingRef.current=false;setIsSyncingOffline(false);
      if(getToken()===token&&outboxScopeRef.current===scope){
        await refreshPendingCount();
        if(success)setCheckoutMessage(`${success} cash sale(s) confirmed by SmartDuka.`);
        if(review)setCheckoutError(`${review} cash sale(s) require reconciliation. Do not collect cash again.`);
      }
    }
  },[outboxScope,token,cashOutboxCapability,refreshPendingCount]);
  useEffect(()=>{
    if(!outboxScope||!token||cashOutboxCapability!==token)return;
    const run=()=>{if(document.visibilityState==='visible')void handleSyncPending();};
    const workerMessage=(event:MessageEvent)=>{if(event.data?.type==='sync-requested')run();};
    window.addEventListener('online',run);window.addEventListener('focus',run);
    document.addEventListener('visibilitychange',run);
    navigator.serviceWorker?.addEventListener('message',workerMessage);
    const timer=setInterval(run,30000);run();
    return()=>{clearInterval(timer);window.removeEventListener('online',run);window.removeEventListener('focus',run);document.removeEventListener('visibilitychange',run);navigator.serviceWorker?.removeEventListener('message',workerMessage);};
  },[handleSyncPending,outboxScope,token,cashOutboxCapability]);

  const shopHeldSales = heldSales.filter(sale => sale.heldShopId === shopId);
  const shortcutsEnabled = !(customerDialogOpen || isCheckoutMode || isCheckingOut ||
    showPaymentMethodModal || showPaymentConfirmation || showMpesaFlow || showReceiptPreview ||
    isScannerOpen || isReceiptsHistoryOpen || showShortcutsHelp || showMobileCart ||
    quantityPad.isOpen || itemDiscount.isOpen || showSuccessAnimation);

  // Setup POS keyboard shortcuts
  usePOSKeyboardShortcuts({
    // Ctrl+Enter is already handled by POS_SHORTCUTS.CHECKOUT.
    onHoldSale: handleHoldSale,
    onClearCart: handleClearCart,
    onApplyDiscount: () => {
      if (cartItems.length > 0) {
        const firstItem = cartItems[0];
        itemDiscount.open(firstItem.productId, firstItem.name, firstItem.unitPrice, firstItem.discount || 0);
      }
    },
    onOpenScanner: () => setIsScannerOpen(true),
    enabled: shortcutsEnabled&&!lockBusy,
  });

  const lockSafe=canPreserveRegisterDraft({
    busy:!shortcutsEnabled||isSyncingOffline||isProcessingBarcode||branchLoading||loading||draftAvailable||lockBusy,
    paymentPending:!!pendingOrderId||!!airtelAttempt.current||!!checkoutIdempotencyKeyRef.current||!!selectedPaymentMethod||!!checkoutQuote,
    hasCustomer:!!selectedCustomer||!!customerName.trim(),
    hasDiscount:!!loyaltyPointsToRedeem||cartItems.some(i=>!!i.discount),
    hasHeldSales:heldSales.length>0,
    hasNotes:!!orderNotes.trim(),
    hasSpecialOrder:orderType!=='standard'||!!tableNumber,
  });
  const lockRegister=async()=>{
    const scope=currentRegisterScope();
    if(!scope||!token||lockCapability!==token||!lockSafe||lockTransition.current||!navigator.onLine)return;
    if(!window.confirm('Lock this register? The original cashier must enter their PIN to resume. Simple cart items will be saved for review.'))return;
    const lines=cartItems.map(({productId,quantity,unitPrice})=>({productId,quantity,unitPrice}));
    if(!validDraftLines(lines)){toast({type:'error',title:'Cannot preserve this cart',message:'Complete or clear the sale before locking.'});return;}
    try{sessionStorage.setItem(REGISTER_DRAFT_KEY,JSON.stringify({scope,lines,expiresAt:Date.now()+8*3600000}));}
    catch{toast({type:'error',title:'Register not locked',message:'Local draft storage is unavailable.'});return;}
    lockTransition.current=true;setLockBusy(true);
    try{
      const csrf=getCsrfToken();
      const res=await fetch(config.apiUrl+'/auth/register-lock',{method:'POST',credentials:'include',headers:{Authorization:'Bearer '+token,...(csrf?{'X-CSRF-Token':csrf}:{})},signal:AbortSignal.timeout(12000),cache:'no-store'});
      if(!res.ok)throw Error('Lock not confirmed');
      const result=await res.json(),expiresAt=Date.parse(result.expiresAt);
      if(getToken()!==token||typeof result.ticket!=='string'||!/^[a-f0-9]{64}$/.test(result.ticket)||!Number.isFinite(expiresAt)||expiresAt<=Date.now())throw Error('Lock not confirmed');
      sessionStorage.setItem(REGISTER_LOCK_KEY,JSON.stringify({scope,ticket:result.ticket,expiresAt}));
      sessionStorage.setItem(REGISTER_DRAFT_KEY,JSON.stringify({scope,lines,expiresAt}));
      clearSession();
      window.location.replace('/auth/register-unlock');
    }catch{
      // A timeout may have committed the lock. Do not resume taking sales
      // or retry the lock automatically. The offline outbox stays intact.
      if(getToken()===token)clearSession();
      window.location.replace('/login?reason=register-lock-unconfirmed');
    }
  };
  const restoreRegisterDraft=async()=>{
    if(lockTransition.current||cartItems.length||!token||!navigator.onLine)return;
    const scope=currentRegisterScope();
    try{
      const draft=readRegisterDraft(sessionStorage.getItem(REGISTER_DRAFT_KEY));
      if(!scope||!draft||!sameRegisterScope(scope,draft.scope))throw Error('Draft scope changed');
      lockTransition.current=true;setLockBusy(true);
      const params=new URLSearchParams({status:'active'});
      if(scope.branchId)params.set('branchId',scope.branchId);
      const res=await fetch(config.apiUrl+'/inventory/products?'+params,{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(10000)});
      if(!res.ok)throw Error('Catalogue unavailable');
      const data=await res.json();
      if(getToken()!==token||!Array.isArray(data))throw Error('Session or catalogue changed');
      const rows=data.map(p=>({_id:p._id??p.id,name:p.name,price:p.price,stock:Number.isFinite(p.checkoutStock)?p.checkoutStock:p.stock,sku:p.sku,image:p.image}));
      const restored=resolveDraftLines(draft.lines,rows);
      if(!restored)throw Error('Price or stock changed');
      sessionStorage.removeItem(REGISTER_DRAFT_KEY);
      setCartItems(restored);setDraftAvailable(false);
      toast({type:'success',title:'Cart restored',message:'Review the current total before checkout.'});
    }catch{toast({type:'error',title:'Cart requires review',message:'Current prices, stock or workspace could not be confirmed. Draft retained.'});}
    finally{lockTransition.current=false;setLockBusy(false);}
  };

  const stockReviewPanel = <POSStockReview lines={stockReviewLines}
    checking={currentStockReview?.checking}
    onAdjust={(productId, available) => {
      setCheckoutError(null);
      setCartItems(items => available === 0 ? items.filter(item => item.productId !== productId)
        : items.map(item => item.productId === productId ? { ...item, quantity: available } : item));
    }} />;

  const checkoutStatus = !settingsReady ? <POSCheckoutStatus
    loading={!settingsFailure && !offlineCatalogue}
    issue={offlineCatalogue ? {title:"Saved catalogue — viewing only",message:"Reconnect to confirm prices and stock before taking payment."} : settingsFailure ? settingsIssues[settingsFailure] : undefined}
    retry={settingsFailure && settingsFailure !== 'session' ? retrySettings : undefined}
    signIn={settingsFailure === 'session' ? logout : undefined}
  /> : null;

  return (
    <main data-register={isCheckingOut ? "processing" : cartItems.length ? "cart" : "empty"} className="pos-register-viewport bg-background flex min-w-0 flex-col lg:min-h-0 lg:h-[calc(100dvh-var(--admin-top,0px))]">

      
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
          customerName: selectedCustomer?.name || customerName || undefined,
          itemCount: checkoutQuote.itemCount,
        } : null}
        isProcessing={isCheckingOut}
        onConfirm={handleConfirmPayment}
        onCancel={airtelUnresolved ? () => {} : resetCheckout}
        formatCurrency={formatCurrency}
      />

      {/* Transaction Feedback */}
      <TransactionFeedback
        type={showPaymentConfirmation && feedbackType === "loading" ? null : feedbackType}
        message={feedbackMessage}
        onComplete={() => setFeedbackType(null)}
      />

      {/* Success Animation */}
      <SuccessAnimation
        isVisible={showSuccessAnimation}
        message="Payment Complete!"
        onComplete={() => setShowSuccessAnimation(false)}
      />
      
      {/* Header - Ultra compact on mobile */}
      <header className="shrink-0 relative lg:sticky lg:top-0 z-10 lg:z-40 border-b bg-background py-1.5 lg:py-2">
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

              {lockCapability===token&&token&&user?.role==='cashier'&&<button type="button" aria-label="Lock register" title={lockSafe?'Lock register':'Finish payment or complex sale first'} disabled={!lockSafe} onClick={()=>void lockRegister()} className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-lg border border-border px-2 text-xs font-semibold disabled:opacity-50"><LockKeyhole className="h-4 w-4"/><span className="hidden sm:inline">Lock</span></button>}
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
      <ToastContainer toasts={toasts} onDismiss={dismiss} inlineOnMobile />
      {offlinePreparedUntil !== null && <div role="status" className="border-b border-orange-300 bg-orange-50 px-3 py-2 text-sm text-orange-900 dark:bg-orange-950 dark:text-orange-100">Offline register — cash only, subject to saved stock and checkout verification. Sales require server confirmation after reconnecting. Keep this register open.</div>}
      {offlineCatalogue && <div role="status" className="border-b border-orange-300 bg-orange-50 px-3 py-2 text-sm text-orange-900 dark:bg-orange-950 dark:text-orange-100">Saved catalogue — stock and prices may be out of date. Viewing only until reconnected.</div>}
      {draftAvailable&&<div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/50 px-3 py-2 text-sm"><span className="flex-1">An unfinished cart is available. Confirm current prices and stock before resuming.</span><Button size="sm" disabled={lockBusy||cartItems.length>0} onClick={()=>void restoreRegisterDraft()}>Review and restore</Button><Button size="sm" variant="outline" disabled={lockBusy} onClick={()=>{sessionStorage.removeItem(REGISTER_DRAFT_KEY);setDraftAvailable(false);}}>Discard draft</Button></div>}
      {lockBusy&&<div className="fixed inset-0 z-[1000] flex items-center justify-center bg-background/95" role="status" aria-live="polite"><div className="rounded-xl border bg-card p-6 text-center shadow-sm"><LockKeyhole className="mx-auto mb-3 h-8 w-8 text-primary"/>Securing register workspace…</div></div>}

      {/* Scanner Bar removed - using modal-based BarcodeScannerZXing instead */}

      {/* Main content - Responsive grid (hidden during checkout) */}
      {!isCheckoutMode && (
      <div className="flex-1 min-h-0 w-full min-w-0 px-2 lg:px-4 py-2 lg:py-3 overflow-hidden">
        <div className="grid gap-2 lg:gap-4 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px] xl:grid-cols-[minmax(0,1fr)_420px] grid-rows-[minmax(0,1fr)] h-full min-h-0">
          <section className="min-h-0 min-w-0 gap-2 lg:gap-3 overflow-hidden flex flex-col">
            <Card className="min-h-0 min-w-0 flex-1 overflow-hidden border-0 shadow-none flex flex-col lg:border lg:shadow-sm">
              <CardHeader className="shrink-0 p-2 lg:p-4 pb-0">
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
              <CardContent className="p-2 lg:pt-4 lg:px-4 min-h-0 min-w-0 flex-1 overflow-hidden flex flex-col">
                <Tabs value={tab} onValueChange={setTab} className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
                  <TabsList aria-label="Product categories" data-pos-category-strip className="w-full min-w-0 shrink-0 h-auto min-h-12 lg:min-h-10 justify-start gap-1 overflow-x-auto overflow-y-hidden scrollbar-hide mb-2 touch-pan-x">
                    {categoryTabs.map((category) => (
                      <TabsTrigger 
                        key={category.id} 
                        value={category.id} 
                        className="shrink-0 min-h-10 lg:min-h-8 px-3 lg:px-5 text-xs lg:text-sm whitespace-nowrap"
                      >
                        {category.label}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                  {categoryTabs.map((category) => (
                    <TabsContent key={category.id} value={category.id} className="flex-1 min-h-0 min-w-0 overflow-hidden mt-0 lg:mt-2">
                      {!loading && !error && emptyCatalogue && !q && tab === "all" ? (
                        <div className="h-full overflow-y-auto px-4 py-10 text-center">
                          <h2 className="text-lg font-semibold">No active products here yet</h2>
                          {user?.role === "admin" ? (
                            <>
                              <p className="mt-2 text-sm text-muted-foreground">
                                Add a product or import a CSV to start selling.
                              </p>
                              <Link
                                href={FIRST_PRODUCT_PATH}
                                className="mt-5 inline-flex min-h-11 items-center rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                Add products
                              </Link>
                            </>
                          ) : (
                            <p className="mt-2 text-sm text-muted-foreground">
                              Ask your shop admin to add or activate products for this location.
                            </p>
                          )}
                        </div>
                      ) : (
                        <POSProductsListView
                          products={products.map(product => ({ ...product, stock: productStocks[product._id] ?? product.stock }))}
                          onAddToCart={handleAddToCart}
                          isLoading={loading}
                          error={error || undefined}
                          formatCurrency={formatCurrency}
                          maxHeight="h-full min-h-0"
                          cartQuantities={cartQuantities}
                        />
                      )}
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
            {stockReviewPanel}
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
              checkoutStatus={checkoutStatus}
              checkoutBlocked={!settingsReady || stockCheckoutBlocked}
              formatCurrency={formatCurrency}
              shopSettings={shopSettings}
              selectedCustomer={selectedCustomer}
              loyaltyPointsToRedeem={loyaltyPointsToRedeem}
              onCustomerNameChange={setCustomerName}
              onCustomerOpenChange={setCustomerDialogOpen}
              onSelectCustomer={selectSaleCustomer}
              onPointsRedemption={setLoyaltyPointsToRedeem}
              onRemoveItem={handleRemoveItem}
              onCheckout={handleCheckout}
            />

            {/* Held Sales - Clean card below cart */}
            {shopHeldSales.length > 0 && (
              <Card className="border-dashed flex-shrink-0">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Held Sales ({shopHeldSales.length})</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {shopHeldSales.map((sale) => (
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
                {outboxReviewCount>0&&<p role="status" className="text-xs text-muted-foreground">{outboxReviewCount} older or differently scoped sale(s) preserved for authorised review.</p>}
                {pendingCount === 0 ? (
                  <div className="flex items-center justify-center h-full text-xs text-muted-foreground">
                    <p>{outboxReviewCount?'Other or legacy local sales require authorised review.':'No pending sales for this workspace'}</p>
                  </div>
                ) : (
                  <>
                    <div className="flex gap-2 pb-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isSyncingOffline||cashOutboxCapability!==token||!outboxScope}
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
                        <p className="text-muted-foreground">{order.outbox?.state==='review'||(order.outbox?.attempts??0)>=12?'Reconciliation required':order.outbox?.state==='sending'?'Awaiting server confirmation':'Queued for automatic sync'}</p>
                        <p className="text-xs text-muted-foreground">{order.outbox?.reason}</p>
                        {order.id != null && order.outbox?.receiptCurrency && <Button type="button" size="sm" variant="outline" className="mt-2 min-h-10" onClick={() => void openProvisionalReceipt(order.id!)}>Provisional receipt</Button>}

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

      {localReceipt && token && localReceipt.token===token && outboxScope && (
        <Dialog open onOpenChange={open=>{if(!open)setLocalReceipt(null);}}>
          <DialogContent className="flex max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg flex-col overflow-hidden">
            <DialogHeader>
              <DialogTitle>Provisional cash receipt</DialogTitle>
              <DialogDescription>Saved locally. Not a final receipt or tax invoice.</DialogDescription>
            </DialogHeader>
            <pre className="min-h-0 overflow-auto whitespace-pre-wrap break-words rounded-lg border bg-muted/30 p-3 text-xs">{localReceipt.receipt.text}</pre>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={()=>{
                if(getToken()!==token)return;
                const url=URL.createObjectURL(new Blob([localReceipt.receipt.text],{type:'text/plain;charset=utf-8'}));
                const a=document.createElement('a');a.href=url;a.download=localReceipt.receipt.reference+'.txt';a.click();
                window.setTimeout(()=>URL.revokeObjectURL(url),1000);
              }}>Download text</Button>
              <Button onClick={()=>setLocalReceipt(null)}>Done</Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
      <ReceiptModal
        isOpen={showReceiptPreview}
        onClose={() => {
          setShowReceiptPreview(false);
          resetCheckout();
        }}
        receipt={lastReceipt && lastReceipt.shopId === shopId ? lastReceipt.receipt : null}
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
        total={checkoutQuote?.total ?? payable}
        itemCount={cartItems.reduce((sum, item) => sum + item.quantity, 0)}
        customerName={selectedCustomer?.name || customerName || undefined}
        mpesaConfigStatus={mpesaConfigStatus}
        stripeConnectReady={stripeConnectReady}
        airtelTill={airtelSetup && airtelSetup.shopId === airtelShopId && !pendingOrderId && !loyaltyPointsToRedeem &&
          (typeof navigator === 'undefined' || navigator.onLine) ? airtelSetup.till : undefined}
        airtelStatus={airtelStatus}
        pochiStatus={pochiStatus}
        pochiDestination={pochiDestination}
        pochiRestriction={pendingOrderId?'Review pending payment first.':loyaltyPointsToRedeem?'Pochi cannot be combined with loyalty redemption.':typeof navigator!=='undefined'&&!navigator.onLine?'Online recording required.':undefined}
        airtelRestriction={pendingOrderId ? 'Check the pending payment before accepting another payment for this sale.' :
          loyaltyPointsToRedeem ? 'This Airtel checkout cannot be combined with loyalty redemption.' :
          typeof navigator !== 'undefined' && navigator.onLine === false ? 'Reconnect before accepting Airtel Money.' : undefined}
        onRefreshMethods={retrySettings}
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
        customerName={selectedCustomer?.name || customerName || undefined}
        phoneNumber={mpesaPhoneNumber || undefined}
        onSuccess={handleMpesaSuccess}
        onCancel={handleMpesaCancel}
        onBack={() => {
          setShowMpesaFlow(false);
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
        checkoutStatus={checkoutStatus}
        stockReview={stockReviewPanel}
        checkoutError={checkoutError}
        checkoutBlocked={!settingsReady || stockCheckoutBlocked}
        selectedCustomer={selectedCustomer}
        loyaltyPointsToRedeem={loyaltyPointsToRedeem}
        onCustomerOpenChange={setCustomerDialogOpen}
        onSelectCustomer={selectSaleCustomer}
        onPointsRedemption={setLoyaltyPointsToRedeem}
        onClearCart={() => {
          setCartItems([]);
          setCustomerName('');
          setSelectedCustomer(null);
          setLoyaltyPointsToRedeem(0);
          toast({ type: 'info', title: 'Cart cleared' });
        }}
        productStocks={productStocks}
      />

      {/* Desktop actions occupy their own flex row. Only the mobile summary floats. */}
      <POSCheckoutBar
        shortcutsEnabled={shortcutsEnabled}
        cartItemsCount={unitsInCart}
        cartTotal={payable}
        checkoutBlocked={!settingsReady || stockCheckoutBlocked}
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

