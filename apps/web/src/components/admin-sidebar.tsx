'use client';

import { SmartDukaLogo } from '@/components/brand/smartduka-logo';
import { useState, useEffect, useRef } from 'react';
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
  PanelLeftClose,
  PanelLeft,
  Search, ChevronDown, X,
  Boxes,
  Receipt,
  FlaskConical,
  Target,
  Building2,
  ArrowLeftRight,
  Activity,
  CircleHelp,
} from 'lucide-react';
import { Button } from '@smartduka/ui';
import { useAuth } from '@/lib/auth-context';
import { useBranch } from '@/lib/branch-context';
import { cn } from '@smartduka/ui';
import { ThemeToggle } from './theme-toggle';
import { BranchSelector } from './branch-selector';
import { useInboxUnreadCount } from './inbox-notification-badge';

interface NavItem {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string | number;
}

interface NavSection {
  title: string;
  items: NavItem[];
}

// Navigation sections for admin
const adminNavSections: NavSection[] = [
  {
    title: 'Main',
    items: [
      { name: 'Dashboard', href: '/', icon: Home },
      { name: 'Point of Sale', href: '/pos', icon: ShoppingCart },
    ],
  },
  {
    title: 'Inventory',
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

// Bottom navigation items
const bottomNavItems: NavItem[] = [
  { name: 'Help', href: '/inbox', icon: CircleHelp },
  { name: 'Settings', href: '/settings', icon: Settings },
];

const destinations = [...adminNavSections.flatMap(group => group.items), ...bottomNavItems];

function currentDestination(path: string) {
  if (path === '/inventory' || path.startsWith('/inventory/')) return '/admin/products';
  return destinations.filter(({ href }) => path === href || (href !== '/' && path.startsWith(href + '/')))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
}

function filteredSections(term: string) {
  if (!term) return adminNavSections;
  const words = term.toLowerCase().split(/\s+/);
  return [...adminNavSections, { title: 'Help & settings', items: bottomNavItems }]
    .map(group => ({ ...group, items: group.items.filter(item => {
      const label = (group.title + ' ' + item.name).toLowerCase();
      return words.every(word => label.includes(word));
    }) }))
    .filter(group => group.items.length > 0);
}

export function AdminSidebar({ isCollapsed, onToggle }: { isCollapsed: boolean; onToggle: () => void }) {
  const pathname = usePathname() || '/';
  const { user, logout, isDemoMode, shop } = useAuth();
  const { branches } = useBranch();
  const { unreadCount: inboxUnreadCount } = useInboxUnreadCount();
  const [query, setQuery] = useState('');
  const [closed, setClosed] = useState<string[]>([]);
  const menu = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const showExpanded = !isCollapsed;
  const term = showExpanded ? query.trim() : '';
  const groups = filteredSections(term);
  const matches = groups.flatMap(group => group.items);
  const current = currentDestination(pathname);
  const isActive = (href: string) => href === current;
  const currentGroup = adminNavSections.find(group => group.items.some(item => item.href === current))?.title;
  const currentHidden = !!currentGroup && closed.includes(currentGroup);

  useEffect(() => {
    setQuery('');
    if (currentGroup) setClosed(prev => prev.filter(group => group !== currentGroup));
  }, [pathname, isCollapsed, currentGroup]);

  useEffect(() => {
    const panel = menu.current;
    if (!panel) return;
    if (term) panel.scrollTop = 0;
    else if (!currentHidden || isCollapsed) panel.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [current, term, isCollapsed, currentHidden]);

  if (!user || user.role !== 'admin') return null;
  const toggleLabel = isCollapsed ? 'Expand sidebar' : 'Collapse sidebar';
  return (
    <aside aria-label="Shop navigation"
      onKeyDown={event => {
        // Sidebar navigation must not clear or modify a POS cart.
        if (!/^F\d+$/.test(event.key)) event.stopPropagation();
      }}
      className={cn('fixed bottom-0 left-0 z-40 hidden flex-col border-r [@media(max-height:480px)]:overflow-y-auto bg-background lg:flex motion-safe:transition-[width] duration-200',
        isDemoMode ? 'top-12' : 'top-0', showExpanded ? 'w-64' : 'w-16')}
    >
      <div className={cn('flex h-16 shrink-0 items-center border-b px-3', showExpanded ? 'justify-between' : 'justify-center')}>
        {showExpanded && <Link href="/" aria-label="SmartDuka dashboard"><SmartDukaLogo size="sm" /></Link>}
        <Button variant="ghost" size="icon" className="h-9 w-9" onClick={onToggle}
          aria-label={toggleLabel} title={toggleLabel} aria-controls="shop-menu" aria-expanded={showExpanded}>
          {showExpanded ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeft className="h-4 w-4" />}
        </Button>
      </div>
      {isDemoMode && <div className="mx-2 mt-2 flex items-center justify-center gap-2 rounded-lg bg-amber-100 p-2 text-xs text-amber-900" title="Demo mode">
        <FlaskConical className="h-4 w-4 shrink-0" />
        {showExpanded && <span className="truncate">Demo · {shop?.name}</span>}
      </div>}
      {showExpanded && (
        <div className="relative mx-3 my-3">
          <Search aria-hidden="true" className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
          <input ref={search} type="text" aria-label="Search navigation" placeholder="Find a page…"
            value={query} onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              event.stopPropagation();
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Escape') setQuery('');
              if (term && event.key === 'Enter' && matches.length === 1) {
                event.preventDefault();
                menu.current?.querySelector('a')?.click();
              }
              else if (event.key === 'ArrowDown' || (event.key === 'Enter' && term)) {
                event.preventDefault();
                menu.current?.querySelector('a')?.focus();
              }
            }}
            className="h-10 w-full rounded-lg border bg-muted/30 px-9 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          {query && <button type="button" className="absolute right-1 top-1 grid h-8 w-8 place-items-center rounded-md hover:bg-muted"
            aria-label="Clear navigation search" onClick={() => { setQuery(''); search.current?.focus(); }}><X className="h-4 w-4" /></button>}
        </div>
      )}
      {/* Branch Selector - Shows when multiple branches exist */}
      {branches.length > 1 && (
        <div className="px-3 pb-3">
          <BranchSelector collapsed={!showExpanded} />
        </div>
      )}
      <nav ref={menu} id="shop-menu" aria-label="Shop pages"
        className="min-h-[6rem] flex-1 space-y-2 overflow-y-auto overscroll-contain px-2 pb-3 pt-1 [scrollbar-width:thin]"
        onKeyDown={event => {
          if (event.key === 'Escape' && term) {
            event.stopPropagation();
            setQuery('');
            search.current?.focus();
          }
        }}>
        {term && <p role="status" className="px-2 py-1 text-xs text-muted-foreground">
          {matches.length ? `${matches.length} matching ${matches.length === 1 ? 'page' : 'pages'}` : 'No matching pages. Try another search.'}
        </p>}
        {groups.map(section => {
          const canToggle = showExpanded && !term && section.title !== 'Main';
          const open = !canToggle || !closed.includes(section.title);
          const id = 'nav-' + section.title.toLowerCase().replace(/[^a-z]+/g, '-');
          return (
            <div key={section.title} className="border-t pt-2 first:border-0 first:pt-0">
              {canToggle ? (
                <button type="button" aria-controls={id} aria-expanded={open}
                  className="flex min-h-8 w-full items-center justify-between rounded-md px-3 text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset"
                  onClick={() => setClosed(prev => prev.includes(section.title) ? prev.filter(t => t !== section.title) : [...prev, section.title])}>
                  {section.title}
                  <ChevronDown aria-hidden="true" className={cn('h-4 w-4 motion-safe:transition-transform', !open && '-rotate-90')} />
                </button>
              ) : term ? <h3 className="px-3 py-1 text-xs font-semibold text-muted-foreground">{section.title}</h3> : null}
              <div id={id} hidden={!open} className="space-y-0.5">
                {section.items.map(item => {
                  const Icon = item.icon;
                  const label = section.title === 'Analytics' ? item.name + ' report' : item.name;
                  const active = isActive(item.href);
                  return (
                    <Link key={item.href} href={item.href} aria-current={active ? 'page' : undefined}
                      aria-label={label} title={showExpanded ? undefined : label}
                      onClick={() => { setQuery(''); setClosed(prev => prev.filter(title => title !== section.title)); }}
                      className={cn('flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                        active ? 'bg-orange-100 font-semibold text-orange-900 dark:bg-orange-950 dark:text-orange-200' : 'font-medium text-foreground/80 hover:bg-muted',
                        !showExpanded && 'justify-center px-1')}>
                      <Icon className={cn('h-4 w-4 shrink-0', active && 'text-orange-700 dark:text-orange-300')} />
                      {showExpanded && <span className="flex-1 truncate">{item.name}</span>}
                      {active && showExpanded && <span aria-hidden="true" className="h-4 w-1 rounded-full bg-orange-600" />}
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>
      <div className="shrink-0 border-t px-2 py-2">
        {!term && <div className={cn('grid gap-1', showExpanded && 'grid-cols-2')}>
          {bottomNavItems.map(({ name, href, icon: Icon }) => (
            <Link key={href} href={href} title={href === '/inbox' ? 'Help Center' : name} aria-label={href === '/inbox' ? `Help Center${inboxUnreadCount > 0 ? `, ${inboxUnreadCount} unread` : ''}` : name} aria-current={isActive(href) ? 'page' : undefined}
              className={cn('relative flex min-h-9 items-center justify-center gap-1 rounded-lg text-xs font-medium hover:bg-muted focus-visible:ring-2',
                isActive(href) && 'bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-200')}>
              <Icon className="h-4 w-4 shrink-0" />
              {showExpanded && name}
              {href === '/inbox' && inboxUnreadCount > 0 && <span className={cn('rounded-full bg-destructive text-[10px] text-destructive-foreground', showExpanded ? 'px-1' : 'absolute right-1 top-1 h-2 w-2')}>
                {showExpanded && (inboxUnreadCount > 99 ? '99+' : inboxUnreadCount)}
              </span>}
            </Link>
          ))}
        </div>}
        <div className={cn('mt-1 flex items-center gap-1 border-t pt-2', !showExpanded && 'flex-col')}>
          <Link href="/settings?tab=profile" title="My profile" aria-label="My profile"
            className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 hover:bg-muted focus-visible:ring-2">
            <User className="h-4 w-4 shrink-0 text-primary" />
            {showExpanded && <span className="truncate text-xs font-semibold">{user.email.split('@')[0]}<span className="block font-normal text-muted-foreground">Admin</span></span>}
          </Link>
          <ThemeToggle />
          <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0 text-destructive hover:bg-destructive/10"
            onClick={logout} aria-label="Log out" title="Log out"><LogOut className="h-4 w-4" /></Button>
        </div>
      </div>
    </aside>
  );
}
