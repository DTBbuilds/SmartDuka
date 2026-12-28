'use client';

import { useState, useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { POSHomeBottomNav } from './pos-home-ui';
import { AdminSidebar } from './admin-sidebar';
import { AdminMobileNav } from './admin-mobile-nav';
import { cn } from '@smartduka/ui';

// Routes that should NOT show the admin sidebar
const PUBLIC_ROUTES = [
  '/login',
  '/register',
  '/onboarding',
  '/auth',
  '/super-admin',
  '/cashier',
];

interface AdminLayoutProps {
  children: React.ReactNode;
}

export function AdminLayout({ children }: AdminLayoutProps) {
  const pathname = usePathname();
  const { user, isDemoMode, loading } = useAuth();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  // The sidebar and content offset must change together, including across tabs.
  useEffect(() => {
    const key = 'smartduka:sidebar-collapsed';
    const sync = () => {
      try { setSidebarCollapsed(localStorage.getItem(key) === 'true'); }
      catch { /* Keep the in-memory preference if storage is unavailable. */ }
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) sync();
    };
    sync();
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  function toggleSidebar() {
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    try { localStorage.setItem('smartduka:sidebar-collapsed', String(next)); }
    catch { /* The toggle still works for this session. */ }
  }

  // Check if current route is a public route (no sidebar)
  const isPublicRoute = PUBLIC_ROUTES.some(route => pathname?.startsWith(route));
  
  // Also check for root landing page when not logged in
  const isLandingPage = pathname === '/' && !user;

  // Wait for auth to load before deciding layout
  if (loading) {
    return <>{children}</>;
  }

  // Don't show admin layout on public routes or landing page
  if (isPublicRoute || isLandingPage) {
    return <>{children}</>;
  }

  const isAdmin = user?.role === 'admin';

  // Show admin layout for all admin users
  // The sidebar provides navigation for all admin functions
  const showAdminLayout = isAdmin;

  // For non-admin users, just render children without sidebar
  if (user?.role === 'cashier' && pathname === '/pos') {
    return <div className="workspace-with-dock">{children}<POSHomeBottomNav role="cashier" posHref="/pos" /></div>;
  }

  if (!showAdminLayout) {
    return <>{children}</>;
  }

  return (
    <div className="workspace-with-dock min-h-screen bg-background">
      {/* Desktop Sidebar */}
      <AdminSidebar isCollapsed={sidebarCollapsed} onToggle={toggleSidebar} />

      {/* Mobile Navigation */}
      <AdminMobileNav />

      {/* Main Content Area */}
      <main id="workspace-content"
        className={cn(
          pathname === '/pos' ? 'min-h-0 motion-safe:transition-[margin-left] duration-200' : 'min-h-screen motion-safe:transition-[margin-left] duration-200',
          sidebarCollapsed ? 'lg:ml-16' : 'lg:ml-64',
          'pt-16 lg:pt-0', // Top padding for mobile nav
          pathname === '/pos' && isDemoMode && '[--pos-top-space:7rem]',
          isDemoMode && 'pt-28 lg:pt-12 lg:[--admin-top:3rem]' // Extra padding for demo banner
        )}
      >
        {children}
      </main>
    </div>
  );
}
