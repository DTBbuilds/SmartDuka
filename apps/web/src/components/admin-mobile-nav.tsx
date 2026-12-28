'use client';

import { SmartDukaLogo } from '@/components/brand/smartduka-logo';
import { useEffect, useState } from 'react';
import { guardRegisterLink, POSHomeBottomNav } from './pos-home-ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ShoppingCart,
  Package,
  BarChart3,
  Settings,
  LogOut,
  User,
  Home,
  Users,
  Truck,
  ShoppingBag,
  TrendingUp,
  CreditCard,
  Grid3x3,
  Menu,
  X,
  Boxes,
  Receipt,
  FlaskConical,
  CircleHelp,
  Target,
  Building2,
  ArrowLeftRight,
  Activity,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { Button } from '@smartduka/ui';
import { useAuth } from '@/lib/auth-context';
import { useBranch } from '@/lib/branch-context';
import { cn } from '@smartduka/ui';
import { useInboxUnreadCount } from './inbox-notification-badge';
import { ThemeToggle } from './theme-toggle';
import { BranchSelector } from './branch-selector';

interface NavItem {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
}

interface NavSection {
  title: string;
  items: NavItem[];
  defaultOpen?: boolean;
}

// Navigation sections matching desktop sidebar
const mobileNavSections: NavSection[] = [
  {
    title: 'Main',
    defaultOpen: true,
    items: [
      { name: 'Dashboard', href: '/admin', icon: Home },
      { name: 'Point of Sale', href: '/pos', icon: ShoppingCart },
    ],
  },
  {
    title: 'Inventory',
    defaultOpen: true,
    items: [
      { name: 'Products', href: '/admin/products', icon: Package },
      { name: 'Categories', href: '/admin/categories', icon: Boxes },
      { name: 'Stock Adjustments', href: '/stock/adjustments', icon: Grid3x3 },
      { name: 'Stock Transfers', href: '/admin/stock-transfers', icon: ArrowLeftRight },
    ],
  },
  {
    title: 'Branches',
    items: [
      { name: 'All Branches', href: '/admin/branches', icon: Building2 },
      { name: 'Staff Assignment', href: '/admin/staff-assignment', icon: Users },
      { name: 'Staff Monitoring', href: '/admin/staff-monitoring', icon: Activity },
    ],
  },
  {
    title: 'Sales & Customers',
    defaultOpen: true,
    items: [
      { name: 'Customers', href: '/customers', icon: Users },
      { name: 'Deni · Balances', href: '/admin/customer-balances', icon: Receipt },
      { name: 'Orders', href: '/orders', icon: Receipt },
      { name: 'Payments', href: '/payments', icon: CreditCard },
    ],
  },
  {
    title: 'Procurement',
    items: [
      { name: 'Suppliers', href: '/admin/suppliers', icon: Truck },
      { name: 'Purchases', href: '/purchases', icon: ShoppingBag },
    ],
  },
  {
    title: 'Analytics',
    items: [
      { name: 'Overview', href: '/admin/analytics', icon: BarChart3 },
      { name: 'Sales', href: '/admin/analytics/sales', icon: TrendingUp },
      { name: 'Profit', href: '/admin/analytics/profit', icon: Target },
      { name: 'Orders', href: '/admin/analytics/orders', icon: Receipt },
      { name: 'Inventory', href: '/admin/analytics/inventory', icon: Package },
      { name: 'Payments', href: '/admin/analytics/payments', icon: CreditCard },
    ],
  },
];

// Bottom navigation items (Subscription removed - now in Settings)
const bottomNavItems: NavItem[] = [
  { name: 'Help & support', href: '/inbox', icon: CircleHelp },
  { name: 'Settings', href: '/settings', icon: Settings },
];

// Collapsible section component for mobile nav
function MobileNavSection({ 
  section, 
  isActive, 
  onNavigate,
  defaultOpen = false 
}: { 
  section: NavSection; 
  isActive: (href: string) => boolean;
  onNavigate: () => void;
  defaultOpen?: boolean;
}) {
  const [isExpanded, setIsExpanded] = useState(defaultOpen);

  return (
    <div className="mb-2">
      <button
        aria-expanded={isExpanded} onClick={() => setIsExpanded(!isExpanded)}
        className="flex items-center justify-between w-full min-h-11 px-3 py-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider hover:bg-accent/50 rounded-lg transition-colors"
      >
        {section.title}
        {isExpanded ? (
          <ChevronDown className="h-4 w-4" />
        ) : (
          <ChevronRight className="h-4 w-4" />
        )}
      </button>
      {isExpanded && (
        <div className="mt-1 space-y-1">
          {section.items.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href} replace aria-current={active?'page':undefined}
                onClick={onNavigate}
                className={cn(
                  'flex items-center gap-3 min-h-11 rounded-lg px-4 py-2.5 text-sm font-medium transition-colors',
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
                )}
              >
                <Icon className="h-5 w-5 flex-shrink-0" />
                <span className="truncate">{item.name}</span>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function AdminMobileNav() {
  const pathname = usePathname();
  const { user, logout, isDemoMode, shop } = useAuth();
  const { branches } = useBranch();
  const { unreadCount: inboxUnreadCount } = useInboxUnreadCount();
  const [isOpen, setIsOpen] = useState(false);
  const [query,setQuery] = useState('');
  const toggleMenu = () => {
    if (isOpen) {
      if (window.history.state?.workspaceMenu) window.history.back();
      else setIsOpen(false);
      return;
    }
    window.history.pushState({workspaceMenu:true}, '', window.location.href);
    setIsOpen(true);
  };
  useEffect(() => {
    const back = () => setIsOpen(Boolean(window.history.state?.workspaceMenu));
    window.addEventListener('popstate',back);
    return () => window.removeEventListener('popstate',back);
  }, []);
  useEffect(() => { setIsOpen(false); }, [pathname]);
  useEffect(() => {
    if (!isOpen) { setQuery(''); return; }
    const main = document.getElementById('workspace-content');
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    const desktop = window.matchMedia('(min-width: 1024px)');
    const close = () => {
      if (window.history.state?.workspaceMenu) window.history.back();
      else setIsOpen(false);
    };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    main?.setAttribute('inert','');
    document.body.style.overflow = 'hidden';
    document.getElementById('workspace-menu')?.focus({preventScroll:true});
    desktop.addEventListener('change', close);
    window.addEventListener('keydown',escape);
    return () => {
      main?.removeAttribute('inert');
      document.body.style.overflow = overflow;
      desktop.removeEventListener('change',close);
      window.removeEventListener('keydown',escape);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({preventScroll:true});
    };
  }, [isOpen]);

  if (!user || user.role !== 'admin') {
    return null;
  }

  const term = query.trim().toLowerCase();
  const sections = mobileNavSections.map(section=>({
    ...section, items:section.items.filter(item=>(section.title+' '+item.name).toLowerCase().includes(term))
  })).filter(section=>section.items.length);
  const current = [...mobileNavSections.flatMap(s=>s.items), ...bottomNavItems]
    .filter(item=>pathname===item.href || (item.href!=='/admin' && pathname?.startsWith(item.href+'/')))
    .sort((a,b)=>b.href.length-a.href.length)[0]?.href;
  const isActive = (href:string) => current === href;

  const handleNavigate = () => setIsOpen(false);

  return (
    <div className="lg:hidden" onClickCapture={e=>{if (!(e.target as Element).closest('.workspace-dock')) guardRegisterLink(e);}}>
      {/* Mobile Header Bar */}
      <header className="fixed top-0 left-0 right-0 z-50 h-16 bg-background border-b border-border lg:hidden">
        <div className="flex h-full items-center justify-between px-4">
          {/* Logo */}
          <div className="flex items-center gap-2">
            <Link href="/admin" replace={isOpen} onClick={handleNavigate} className="flex items-center gap-2">
              <SmartDukaLogo size="md" />
            </Link>
            {isDemoMode && (
              <div className="flex items-center gap-1">
                <span className="flex items-center gap-1 bg-amber-500 text-white text-xs font-bold px-2 py-0.5 rounded-full">
                  <FlaskConical className="h-3 w-3" />
                  Demo
                </span>
                <button
                  onClick={logout}
                  className="p-1 rounded-full bg-destructive/10 hover:bg-destructive/20 text-destructive transition-colors"
                  title="Logout"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Right Actions */}
          <div className="flex items-center gap-1">
            {/* Help Center: recognizable symbol and explicit label on touch screens. */}
            <Link
              href="/inbox" replace={isOpen} onClick={handleNavigate}
              className={cn("relative inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",isActive("/inbox")?"border-orange-300 bg-orange-100 text-orange-900 dark:border-orange-800 dark:bg-orange-950 dark:text-orange-200":"border-border text-foreground hover:bg-muted")}
              aria-label={`Help Center${inboxUnreadCount > 0 ? `, ${inboxUnreadCount} unread` : ''}`}
              aria-current={isActive("/inbox") ? "page" : undefined}
              title="Help Center"
            >
              <CircleHelp aria-hidden="true" className="h-5 w-5 shrink-0" />
              <span>Help</span>
              {inboxUnreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold px-1 shadow-sm">
                  {inboxUnreadCount > 99 ? '99+' : inboxUnreadCount}
                </span>
              )}
            </Link>

            {/* Menu Button */}
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleMenu}
              aria-label="Toggle menu"
              aria-expanded={isOpen}
            >
              {isOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </Button>
          </div>
        </div>
      </header>

      {/* Mobile Menu Overlay */}
      {isOpen && (
        <>
          <div id="workspace-menu" tabIndex={-1} role="region" aria-label="More tools"
            className="fixed top-16 inset-x-0 z-40 overflow-y-auto overscroll-contain bg-background outline-none">
            <nav aria-label="All shop tools" className="mx-auto max-w-xl p-3">
              <div className="mb-3 flex items-center gap-3">
                <h2 className="text-lg font-bold">More</h2>
                <input type="search" placeholder="Find a tool" aria-label="Find a tool" value={query}
                  onChange={e=>setQuery(e.target.value)} className="min-h-11 min-w-0 flex-1 rounded-xl border bg-muted/40 px-3 text-base"/>
              </div>
              {!sections.length && !bottomNavItems.some(i=>i.name.toLowerCase().includes(term)) && term && <p role="status" className="p-3 text-sm">No matching shop tools.</p>}
              {/* Branch Selector - Shows when multiple branches exist */}
              {branches.length > 1 && (
                <div className="mb-4 pb-3 border-b border-border">
                  <p className="px-3 mb-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                    Current Branch
                  </p>
                  <BranchSelector />
                </div>
              )}

              {/* Navigation Sections */}
              {sections.map((section) => (
                <MobileNavSection
                  key={section.title+Boolean(term)}
                  section={section}
                  isActive={isActive}
                  onNavigate={handleNavigate}
                  defaultOpen={!!term || section.defaultOpen || section.items.some(i=>isActive(i.href))}
                />
              ))}

              {/* Bottom Nav Items (Support, Settings) */}
              <div className="mt-4 pt-4 border-t border-border space-y-1">
                {bottomNavItems.filter(item=>item.name.toLowerCase().includes(term)).map((item) => {
                  const Icon = item.icon;
                  const active = isActive(item.href);
                  const isInbox = item.href === '/inbox';
                  const badgeCount = isInbox ? inboxUnreadCount : 0;
                  return (
                    <Link
                      key={item.href}
                      href={item.href} replace aria-current={active?'page':undefined}
                      onClick={handleNavigate}
                      className={cn(
                        'flex items-center gap-3 min-h-11 rounded-lg px-4 py-2.5 text-sm font-medium transition-colors',
                        active
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
                      )}
                    >
                      <Icon className="h-5 w-5 flex-shrink-0" />
                      <span className="truncate flex-1">{item.name}</span>
                      {badgeCount > 0 && (
                        <span className="bg-destructive text-destructive-foreground text-xs px-1.5 py-0.5 rounded-full min-w-[20px] text-center">
                          {badgeCount > 99 ? '99+' : badgeCount}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            </nav>

            {/* User Section */}
            <div className="p-4 border-t border-border mt-2">
              <div className="flex items-center gap-3 mb-4">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <User className="h-5 w-5" />
                </div>
                <div className="flex-1">
                  <p className="text-sm font-medium">
                    {user.name || user.email?.split('@')[0] || 'Admin'}
                  </p>
                  <p className="text-xs text-muted-foreground capitalize">
                    {user.role}
                  </p>
                </div>
                {/* Theme Toggle - Accessible on mobile */}
                <ThemeToggle className="flex-shrink-0" />
              </div>

              <Button
                variant="outline"
                className="w-full text-destructive hover:text-destructive hover:bg-destructive/10"
                onClick={() => {
                  logout();
                  setIsOpen(false);
                }}
              >
                <LogOut className="h-4 w-4 mr-2" />
                Logout
              </Button>
            </div>
          </div>
        </>
      )}
      <POSHomeBottomNav role="admin" posHref="/pos" menuOpen={isOpen} onMenu={toggleMenu} onNavigate={handleNavigate}/>
    </div>
  );
}
