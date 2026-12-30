"use client";

import { ReactNode, useEffect } from "react";
import { usePathname } from "next/navigation";
import { AuthProvider, useAuth } from "@/lib/auth-context";
import { BranchProvider } from "@/lib/branch-context";
import { LoadingProvider } from "@/contexts/loading-context";
import { ThemeProvider } from "@/components/theme-provider";
import { KeyboardShortcutsProvider } from "@/hooks/use-keyboard-shortcuts-settings";
import { NavbarEnhancedV2 } from "./navbar-enhanced-v2";
import { AdminLayout } from "./admin-layout";
import { DemoModeBanner, DemoModeIndicator } from "./demo-mode-banner";
import { PWAInstallPrompt } from "./pwa-install-prompt";
import { SessionExpiryWarning } from "./session-expiry-warning";
import { InactivityWarning } from "./inactivity-warning";
import { BackendStatusOverlay } from "./backend-status-overlay";
import { connectionMonitor } from "@/lib/connection-monitor";
import { tabVisibilityManager } from "@/lib/tab-visibility";
import { inactivityManager } from "@/lib/inactivity-manager";
import { useMobileKeyboard } from "@/lib/use-mobile-keyboard";
import { websocketClient } from "@/lib/websocket-client";
import "@/lib/i18n";

function SystemMonitors() {
  // Initialize mobile keyboard handling for better UX on mobile devices
  useMobileKeyboard();

  useEffect(() => {
    // Register on every online entry route, not only after opening POS.
    // Never unregister the worker or clear IndexedDB during an update.
    if ('serviceWorker' in navigator && window.isSecureContext) {
      void navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })
        .catch(() => { console.warn('SmartDuka offline preparation unavailable'); });
    }

    // Initialize connection monitoring
    connectionMonitor.startMonitoring();
    
    // Initialize tab visibility handling
    tabVisibilityManager.initialize();
    
    // Initialize inactivity tracking for auto-logout
    inactivityManager.initialize();

    // Initialize WebSocket client for real-time updates
    // The websocketClient is already initialized on import, but we can trigger reconnection
    // if the user logs in after the initial page load
    const reconnectWebSocket = () => {
      websocketClient.reconnect();
    };

    // Listen for auth changes to reconnect WebSocket
    window.addEventListener('storage', (e) => {
      if (e.key === 'smartduka:token' && e.newValue) {
        reconnectWebSocket();
      }
    });

    return () => {
      connectionMonitor.stopMonitoring();
      tabVisibilityManager.cleanup();
      inactivityManager.cleanup();
      websocketClient.disconnect();
    };
  }, []);

  return null;
}

// Public pages and authentication screens must remain usable during API outages.
function WorkspaceConnectionStatus() {
  const pathname = usePathname();
  const { user, loading } = useAuth();
  const publicRoute = !pathname || pathname === '/' || ['/login', '/register', '/auth', '/pricing', '/support', '/privacy', '/terms', '/onboarding'].some(route => pathname.startsWith(route));
  if (loading || !user || publicRoute) return null;
  return <BackendStatusOverlay mode="banner" />;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <AuthProvider>
      <BranchProvider>
        <LoadingProvider>
          <KeyboardShortcutsProvider>
            <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
              <SystemMonitors />
              <DemoModeBanner />
              <NavbarEnhancedV2 />
              <AdminLayout>
                <div className="demo-mode-wrapper">
                  {children}
                </div>
              </AdminLayout>
              <DemoModeIndicator />
              <SessionExpiryWarning />
              <InactivityWarning />
              <WorkspaceConnectionStatus />
              <PWAInstallPrompt />
            </ThemeProvider>
          </KeyboardShortcutsProvider>
        </LoadingProvider>
      </BranchProvider>
    </AuthProvider>
  );
}
