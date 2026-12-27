'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/lib/auth-context';
import { useBranch } from '@/lib/branch-context';
import { config } from '@/lib/config';
import { formatMoney } from '@/lib/currency';
import { AuthGuard } from '@/components/auth-guard';
import { shouldShowFirstProductOnboarding } from '@/lib/pos-home-logic';
import { parseOwnerDailySummary, type OwnerDailySummary } from '@/lib/owner-daily-summary';
import { FIRST_PRODUCT_PATH } from '@/lib/first-product-setup';
import { WorkspaceGuide } from '@/components/workspace-guide';
import { BusinessSetupJourney } from '@/components/business-setup-journey';
import { OwnerActionCentre } from '@/components/owner-action-centre';
import { DashboardStockAlerts } from '@/components/dashboard-stock-alerts';
import { DashboardReadError, readDashboardJson } from '@/lib/dashboard-reads';
import { parseOwnerActions, type OwnerActions } from '@/lib/owner-actions';
import { parseSetupJourney, type SetupJourney } from '@/lib/setup-journey';
import { BranchSelectionModal, useBranchSelectionRequired } from '@/components/branch-selection-modal';
import {
  POSHomeHero, POSHomeMetric, POSHomeQuickActions,
  POSHomeNotice, POSHomeBottomNav,
} from '@/components/pos-home-ui';
import {
  BarChart3, Building2, Clock3, MapPin, Wallet,
  Package, ReceiptText, ShoppingCart, Users, WifiOff,
} from 'lucide-react';

type InventoryStats = {
  totalProducts: number;
  lowStockProducts: number;
  activeProducts: number;
};
type PaymentPause = {
  paused: boolean;
  mode?: string;
};

function AdminDashboardContent() {
  const { user, shop: profile, token, isDemoMode } = useAuth();
  // Restored shop profiles may have Mongo's _id instead of id. Never mix
  // records from a stale profile with a different authenticated shop.
  const ids = [user?.shopId, profile?.id, profile && '_id' in profile ? profile._id : undefined]
    .filter((id): id is string => typeof id === 'string' && !!id.trim())
    .map(id => id.trim());
  const shopId = new Set(ids).size === 1 ? ids[0] : '';
  const shop = profile && { ...profile, id: shopId };
  const { currentBranch, branches, loading: branchesLoading, error: branchesError, refreshBranches } = useBranch();
  const branchSelectionRequired = useBranchSelectionRequired();
  const [branchModalOpen, setBranchModalOpen] = useState(false);

  // Null means unknown/unavailable, never a fabricated business zero.
  const [sales, setSales] = useState<OwnerDailySummary | null>(null);
  const [inventory, setInventory] = useState<InventoryStats | null>(null);
  const [paymentPause, setPaymentPause] = useState<PaymentPause | null>(null);
  const [salesLoading, setSalesLoading] = useState(true);
  const [inventoryLoading, setInventoryLoading] = useState(true);
  const [salesError, setSalesError] = useState<'session' | 'scope' | 'unavailable' | null>(null);
  const [inventoryError, setInventoryError] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [isOnline, setIsOnline] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [journey, setJourney] = useState<SetupJourney | null>(null);
  const [journeyLoading, setJourneyLoading] = useState(true);
  const [journeyError, setJourneyError] = useState(false);
  useEffect(() => {
    setJourney(null);
    setJourneyError(false);
    if (!token || !shop?.id || !isOnline || isDemoMode) { setJourneyLoading(false); return; }
    const controller = new AbortController();
    setJourneyLoading(true);
    void readDashboardJson(`${config.apiUrl}/shops/setup-journey`, controller.signal, token)
      .then(parseSetupJourney)
      .then(value => { if (!controller.signal.aborted) setJourney(value); })
      .catch(() => { if (!controller.signal.aborted) setJourneyError(true); })
      .finally(() => { if (!controller.signal.aborted) setJourneyLoading(false); });
    return () => controller.abort();
  }, [token, shop?.id, shop?.status, refreshKey, isOnline, isDemoMode]);

  useEffect(() => {
    setIsOnline(navigator.onLine);
    const online = () => setIsOnline(true);
    const offline = () => setIsOnline(false);
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    return () => {
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
    };
  }, []);

  const branchId = currentBranch?._id;
  // Owner-level all-branches reads do not require branch discovery. Never
  // replace a selected branch's failed result with shop-wide figures.
  const allBranchesFallback = !!branchesError && !branchId;
  const reportingScopeReady = !branchesLoading &&
    (allBranchesFallback || (!branchesError && !branchSelectionRequired));
  const retry = useCallback(() => {
    if (branchesError) void refreshBranches();
    setRefreshKey((key) => key + 1);
  }, [branchesError, refreshBranches]);
  const actionScope = JSON.stringify([shop?.id,branchId]);
  const [actionSnapshot,setActionSnapshot] = useState<{scope:string;data:OwnerActions}|null>(null);
  const [actionLoading,setActionLoading] = useState(false);
  const [actionError,setActionError] = useState(false);
  useEffect(()=>{
    setActionSnapshot(null);setActionError(false);
    if(!token||!shop?.id||shop.status!=='active'||isDemoMode||!isOnline||!reportingScopeReady){setActionLoading(false);return;}
    const controller=new AbortController();setActionLoading(true);
    void readDashboardJson(config.apiUrl+'/shops/owner-actions'+(branchId?'?branchId='+encodeURIComponent(branchId):''),controller.signal,token)
      .then(value=>parseOwnerActions(value,branchId))
      .then(data=>{if(!controller.signal.aborted)setActionSnapshot({scope:actionScope,data});})
      .catch(()=>{if(!controller.signal.aborted)setActionError(true);})
      .finally(()=>{if(!controller.signal.aborted)setActionLoading(false);});
    return ()=>controller.abort();
  },[token,shop?.id,shop?.status,branchId,actionScope,isDemoMode,isOnline,reportingScopeReady,refreshKey]);

  useEffect(() => {
    setLastUpdated(null);
    setPaymentPause(null);
    if (!token || !shop?.id || isDemoMode || !isOnline) {
      setSalesError(!isOnline ? 'unavailable' : isDemoMode ? null : 'session');
      setInventoryError(!isOnline);
      setSales(null);
      setInventory(null);
      setSalesLoading(false);
      setInventoryLoading(false);
      return;
    }
    // One controller per dashboard load prevents stale branch responses.
    const controller = new AbortController();
    const signal = controller.signal;
    const api = config.apiUrl;
    setSales(null);
    setInventory(null);
    setSalesError(!branchesLoading && !reportingScopeReady && branchesError ? 'scope' : null);
    setInventoryError(false);
    setInventoryLoading(true);

    setLastUpdated(null);
    setSalesLoading(reportingScopeReady || branchesLoading);
    if (reportingScopeReady) {
      void readDashboardJson(
        `${api}/sales/owner-daily-summary${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`,
        signal, token,
      ).then((data) => {
        if (!signal.aborted) {
          const summary = parseOwnerDailySummary(data, branchId);
          setSales(summary);
          setLastUpdated(new Date(summary.asOf));
        }
      }).catch((error: unknown) => {
        if (!signal.aborted) {
          const status = error instanceof DashboardReadError ? error.status : null;
          setSalesError(status === 401 ? 'session' : status === 403 ? 'scope' : 'unavailable');
        }
      }).finally(() => { if (!signal.aborted) setSalesLoading(false); });
    }

    // Inventory stats are shop-wide. Do not label them as branch-specific.
    void readDashboardJson(`${api}/inventory/stats`, signal, token).then((value) => {
      const data = value as InventoryStats;
      if (!signal.aborted) {
        if (!Number.isFinite(data?.totalProducts) || !Number.isFinite(data?.lowStockProducts)) {
          throw new Error('Invalid inventory response');
        }
        setInventory(data);
      }
    }).catch(() => { if (!signal.aborted) setInventoryError(true); })
      .finally(() => { if (!signal.aborted) setInventoryLoading(false); });

    void readDashboardJson(`${api}/payments/mpesa/pause-status`, signal)
      .then((value) => {
        const data = value as PaymentPause;
        if (!signal.aborted) setPaymentPause(typeof data?.paused === 'boolean' ? data : null);
      })
      .catch(() => { if (!signal.aborted) setPaymentPause(null); });

    return () => controller.abort();
  }, [token, shop?.id, branchId, refreshKey, isDemoMode, isOnline, branchesLoading, reportingScopeReady, branchesError]);

  const productCount = inventory?.totalProducts;
  const isNewShop = shouldShowFirstProductOnboarding(productCount ?? null);
  const firstName = user?.name?.trim() || user?.email?.split('@')[0] || 'Admin';
  const money = (n: number | null | undefined): string | null =>
    typeof n === 'number' && Number.isFinite(n) && sales?.currency ? formatMoney(n, sales.currency) : null;

  const actions = [
    { label: 'Products', description: 'Manage inventory', href: '/admin/products', icon: Package },
    { label: 'Orders', description: 'Receipts and sales', href: '/orders', icon: ReceiptText },
    { label: 'Cashiers', description: 'Your team', href: '/admin/cashiers', icon: Users },
    { label: 'Reports', description: 'Sales insights', href: '/admin/analytics/sales', icon: BarChart3 },
  ];

  return (
    <main className="min-w-0 bg-background pb-[calc(6rem+env(safe-area-inset-bottom))] pt-4 sm:pt-6 lg:pb-10">
      <div className="container max-w-7xl space-y-5 px-3 sm:px-6">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {shop?.name || 'Your shop'} · {currentBranch?.name || 'All branches'}
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">Welcome, {firstName}</h1>
            <p className="mt-1 text-sm text-muted-foreground">Your business command centre</p>
          </div>
          {branches.length > 1 && (
            <button type="button" onClick={() => setBranchModalOpen(true)}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
              aria-label="Switch operating branch">
              <MapPin className="h-4 w-4" aria-hidden="true" /> {currentBranch?.name || 'Choose branch'}
            </button>
          )}
        </header>

        {!isOnline && (
          <POSHomeNotice title="You're offline" tone="warning">
            Dashboard numbers may be unavailable. Only previously supported offline POS operations can continue.
          </POSHomeNotice>
        )}
        {branchSelectionRequired && branches.length > 1 && !currentBranch && (
          <POSHomeNotice title="Choose a branch">
            Select a branch for branch-specific sales figures. <button type="button" onClick={() => setBranchModalOpen(true)} className="font-semibold underline underline-offset-2">Select branch</button>
          </POSHomeNotice>
        )}

        <section aria-labelledby="admin-metrics-title">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 id="admin-metrics-title" className="text-base font-bold">Business today</h2>
            {(salesError || inventoryError || branchesError) && (
              <button type="button" onClick={retry} className="min-h-11 rounded-lg px-2 text-sm font-semibold text-primary underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">Retry data</button>
            )}
          </div>
          <p className="mb-3 text-xs text-muted-foreground">{sales ? sales.date + ' · ' + sales.timezone : 'Shop-local business day'} · {currentBranch?.name || 'All branches'}. Figures reflect orders created today, not all payment events occurring today.</p>
          {salesError && <div className="mb-3"><POSHomeNotice title="Today’s figures couldn’t load" tone="warning">
            {salesError === 'session' ? 'We couldn’t verify your shop session. Sign out and sign back in if Retry doesn’t restore the figures.' :
              salesError === 'scope' ? 'Your session could not access this shop or branch. Check the selected branch and try again.' :
              'Retry data to check the sales records. Dashes mean unavailable, not zero.'}
          </POSHomeNotice></div>}
          {branchSelectionRequired && !allBranchesFallback && !salesError && <div className="mb-3"><POSHomeNotice title="Branch selection needed">Choose an operating branch to see its figures.</POSHomeNotice></div>}
          {allBranchesFallback && <div className="mb-3"><POSHomeNotice title="All-branches view">Branch selection could not load. These are shop-wide figures, not an individual branch report.</POSHomeNotice></div>}
          {!!branchesError && !!branchId && <div className="mb-3"><POSHomeNotice title="Branch figures unavailable" tone="warning">Retry data to confirm your branch. Its figures haven’t been replaced with shop-wide totals.</POSHomeNotice></div>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3">
            <POSHomeMetric label="Billed sales" description="Completed orders" value={money(sales?.billed)} loading={salesLoading} href="/admin/analytics/sales" />
            <POSHomeMetric label="Recorded payments" description="Completed tender on today's orders" value={money(sales?.collected)} loading={salesLoading} href="/admin/analytics/payments" />
            <POSHomeMetric label="Outstanding" description="Unpaid portion of completed orders" value={money(sales?.outstanding)} loading={salesLoading} href="/orders" />
            <POSHomeMetric label="Completed orders" value={sales?.completedOrders ?? null} loading={salesLoading} href="/admin/analytics/orders" />
            <POSHomeMetric label="Pending orders" value={sales?.pendingOrders ?? null} loading={salesLoading} href="/orders" />
            <POSHomeMetric label="Recorded refunds" description="Completed refunds on today's orders" value={money(sales?.refunds)} loading={salesLoading} href="/orders" />
          </div>
          {sales && sales.currency === null && <div className="mt-3"><POSHomeNotice title="Monetary figures unavailable" tone="warning">One or more orders have missing, mixed or invalid financial information. Review the order records before relying on monetary totals.</POSHomeNotice></div>}
        </section>

        <POSHomeHero
          eyebrow={isNewShop ? 'Getting started' : 'One-tap selling'}
          title={isNewShop ? 'Add your first product' : 'Start a new sale'}
          description={isNewShop
            ? 'Build your catalogue to get ready for checkout. Add a product with a price and stock information.'
            : 'Open your sales workspace to scan products, build a cart and check out.'}
          actionLabel={isNewShop ? 'Add first product' : 'Open POS'}
          actionHref={isNewShop ? FIRST_PRODUCT_PATH : '/pos'}
          icon={isNewShop ? Package : ShoppingCart}
          status={!isNewShop && lastUpdated ? 'Business information last updated ' + lastUpdated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : undefined}
        />

        <section aria-labelledby="admin-actions-title">
          <h2 id="admin-actions-title" className="mb-2 text-base font-bold">Quick actions</h2>
          <POSHomeQuickActions actions={actions} />
        </section>

        {!isDemoMode && shop?.status === 'active' && shop.id && token && <DashboardStockAlerts
          key={'stock:' + shop.id} shopId={shop.id} token={token} branchId={branchId} branchName={currentBranch?.name}
          online={isOnline} ready={reportingScopeReady} reload={refreshKey} retry={retry}
        />}

        {!isDemoMode && shop?.status === 'active' && <OwnerActionCentre data={actionSnapshot?.scope===actionScope && reportingScopeReady ? actionSnapshot.data : null} loading={actionLoading} error={actionError} online={isOnline} branchName={currentBranch?.name || 'All branches'} retry={retry} />}

        {!isDemoMode && shop?.id && user?.sub && <WorkspaceGuide key={'guide:' + shop.id + ':' + user.sub + ':' + shop.currency} shopId={shop.id} actor={user.sub} journey={journey} ready={!journeyLoading && !journeyError} online={isOnline} branchReady={!branchesLoading && !branchesError && !branchSelectionRequired}
          mobileMoney={user.role === 'admin' && shop.currency === 'KES'}
          mpesaPause={paymentPause?.mode === 'canary' && paymentPause.paused === true ? 'limited' :
            paymentPause?.paused === true ? 'paused' : paymentPause?.paused === false ? 'not-paused' : 'unknown'} />}
        <BusinessSetupJourney key={'setup:' + shop?.id} journey={journey} loading={journeyLoading} error={journeyError} retry={retry} branchReady={!branchesLoading && !branchSelectionRequired} online={isOnline} />

        {!isDemoMode && shop?.status === 'active' && <Link href="/admin/expenses" className="flex min-h-[72px] items-center gap-3 rounded-xl border border-border bg-card p-4 hover:border-primary/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"><span className="rounded-lg bg-primary/10 p-2 text-primary"><Wallet aria-hidden="true" className="h-5 w-5" /></span><span><span className="block text-sm font-semibold">Business expenses</span><span className="block text-xs text-muted-foreground">Record and review paid operating expenses · shop-wide</span></span></Link>}

        {!isDemoMode && shop?.status === 'active' && <Link href="/admin/customer-balances" className="flex min-h-[72px] items-center gap-3 rounded-xl border border-border bg-card p-4 hover:border-primary/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"><span className="rounded-lg bg-primary/10 p-2 text-primary"><ReceiptText aria-hidden="true" className="h-5 w-5" /></span><span><span className="block text-sm font-semibold">Customer balance review</span><span className="block text-xs text-muted-foreground">Review issued invoices and unresolved order payments · shop-wide</span></span></Link>}

        {!isDemoMode && shop?.status === 'active' && <Link href="/admin/supplier-purchases" className="flex min-h-[72px] items-center gap-3 rounded-xl border border-border bg-card p-4 hover:border-primary/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"><span className="rounded-lg bg-primary/10 p-2 text-primary"><ReceiptText aria-hidden="true" className="h-5 w-5" /></span><span><span className="block text-sm font-semibold">Supplier purchase review</span><span className="block text-xs text-muted-foreground">Review pending and received purchases · shop-wide</span></span></Link>}
        {!isDemoMode && shop?.status === 'active' && <Link href="/admin/cashbook" className="flex min-h-[72px] items-center gap-3 rounded-xl border border-border bg-card p-4 hover:border-primary/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"><span className="rounded-lg bg-primary/10 p-2 text-primary"><Wallet aria-hidden="true" className="h-5 w-5" /></span><span><span className="block text-sm font-semibold">Business cashbook</span><span className="block text-xs text-muted-foreground">Review dated receipts and outgoings · shop-wide</span></span></Link>}

        {!isDemoMode && shop?.status === 'active' && <Link href="/admin/profit-evidence" className="flex min-h-[72px] items-center gap-3 rounded-xl border border-border bg-card p-4 hover:border-primary/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"><span className="rounded-lg bg-primary/10 p-2 text-primary"><BarChart3 aria-hidden="true" className="h-5 w-5" /></span><span><span className="block text-sm font-semibold">Profitability review</span><span className="block text-xs text-muted-foreground">Review POS sale costs and recorded expenses · shop-wide</span></span></Link>}

        {!isDemoMode && shop?.status === 'active' && <Link href="/admin/replenishment" className="flex min-h-[72px] items-center gap-3 rounded-xl border border-border bg-card p-4 hover:border-primary/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"><span className="rounded-lg bg-primary/10 p-2 text-primary"><Package aria-hidden="true" className="h-5 w-5" /></span><span><span className="block text-sm font-semibold">Restock review</span><span className="block text-xs text-muted-foreground">Review stock thresholds and pending purchases</span></span></Link>}

        <section aria-labelledby="admin-operations-title" className="grid gap-3 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-4">
            <h2 id="admin-operations-title" className="text-base font-bold">Business settings and data</h2>
            <div className="mt-3 space-y-3 text-sm">
              <Link href="/admin/branches" className="flex min-h-11 items-center justify-between gap-2 rounded-lg hover:bg-accent/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
                <span className="flex items-center gap-2"><Building2 aria-hidden="true" className="h-4 w-4" /> Branch management</span>
                <span className="text-muted-foreground">Open</span>
              </Link>
              <div className="flex min-h-11 items-center justify-between gap-2">
                <span className="flex items-center gap-2"><Clock3 aria-hidden="true" className="h-4 w-4" /> Data status</span>
                <span className="text-muted-foreground">{salesError || inventoryError ? 'Needs attention' : lastUpdated ? 'Recently updated' : 'Loading'}</span>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            {isNewShop && (
              <POSHomeNotice title="First-sale setup">
                Once you've added products, return here to {shop?.currency === 'KES' ? 'set up payments or open your POS' : 'open your POS'}. Categories and reporting can be configured as you grow.
              </POSHomeNotice>
            )}
            {paymentPause?.paused === true ? (
              <POSHomeNotice title="M-Pesa payments paused" tone="warning">
                STK payment initiation is currently unavailable. Other payment methods may be available according to your shop configuration.
              </POSHomeNotice>
            ) : paymentPause === null ? (
              <POSHomeNotice title="M-Pesa status unavailable" tone="warning">
                We couldn't confirm M-Pesa availability. Do not assume it is enabled until its status has been verified.
              </POSHomeNotice>
            ) : (
              <POSHomeNotice title="Payment method availability">
                Review enabled payment methods in Settings before accepting a payment.
              </POSHomeNotice>
            )}
            <Link href="/orders" className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-semibold hover:bg-accent/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
              <ReceiptText aria-hidden="true" className="h-4 w-4" /> View order history
            </Link>
          </div>
        </section>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {!isOnline && <WifiOff aria-hidden="true" className="h-4 w-4" />}
          <span>Operations and totals reflect your authorized shop. Inventory totals are shop-wide.</span>
        </div>
      </div>

      <POSHomeBottomNav role="admin" posHref="/pos" />
      <BranchSelectionModal isOpen={branchModalOpen} onClose={() => setBranchModalOpen(false)}
        showAllBranchesOption={true} title="Select Operating Branch"
        description="Choose a branch to filter sales activity. Inventory totals remain shop-wide." />
    </main>
  );
}

export default function AdminPage() {
  return (
    <AuthGuard requiredRole="admin">
      <AdminDashboardContent />
    </AuthGuard>
  );
}
