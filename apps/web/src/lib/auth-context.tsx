'use client';

import { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import { activityTracker } from './activity-tracker';
import { statusManager } from './status-manager';
import { config } from './config';
import { clearSessionDataPreservingPendingOrders } from './db';
import { clearAllCache } from './data-cache';
import { hotDataManager } from './hot-data-manager';
import { recordShopLogin, getPreferredShop, getRecentShops, getDeviceId, type RecentShop } from './device-memory';
import { storeToken, storeShop, storeUser, clearSession, validateSessionIntegrity, shouldRefreshToken, refreshToken as refreshAuthToken, storeCsrfToken, getCsrfToken, resetRefreshAttempts, syncWorkspaceRoutingCookie, signOutCurrentSession } from './secure-session';

import { canAttemptSessionRecovery, sameRenewedSession, classifySessionRecovery } from './retail-session-policy';
import { decodeWorkspaceClaims, RegistrationResultError, type RegistrationDestination, registrationDestination } from './registration-handoff';

export type AuthUser = {
  sub: string;
  email: string;
  name?: string;
  role: 'admin' | 'cashier' | 'super_admin';
  shopId?: string;
};

export type Shop = {
  id: string;
  name: string;
  status: 'pending' | 'verified' | 'active' | 'suspended' | 'rejected';
  email?: string;
  rejectionReason?: string;
  currency?: string;
};

// Demo mode key for localStorage
const DEMO_MODE_KEY = 'smartduka:demo_mode';

type AuthContextType = {
  user: AuthUser | null;
  shop: Shop | null;
  token: string | null;
  loading: boolean;
  isAuthenticated: boolean;
  isDemoMode: boolean;
  isShopPending: boolean;
  login: (email: string, password: string, role?: 'admin' | 'cashier' | 'super_admin', shopId?: string, personalDevice?: boolean) => Promise<void>;
  loginWithPin: (pin: string, shopId: string) => Promise<void>;
  loginWithGoogle: () => void;
  registerShopWithGoogle: (onboardingProof: string, shopData: any) => Promise<RegistrationDestination>;
  setAuthFromTokens: (tokens: { accessToken: string; csrfToken?: string; sessionId?: string; expiresIn?: number }, userData: any, shopData: any) => void;
  logout: () => void;
  registerShop: (shopData: any, adminData: any) => Promise<RegistrationDestination>;
  enterDemoMode: (forceShop?: Shop) => void;
  exitDemoMode: () => void;
  hasRole: (role: 'admin' | 'cashier' | 'super_admin') => boolean;
  isAdmin: () => boolean;
  isCashier: () => boolean;
  isSuperAdmin: () => boolean;
  refreshShop: () => Promise<Shop | null>;
  updateShop: (shopData: Partial<Shop>) => void;
};

export type GoogleProfile = {
  googleId: string;
  email: string;
  name: string;
  avatarUrl?: string;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [shop, setShop] = useState<Shop | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [sessionRecoveryPending, setSessionRecoveryPending] = useState(false);
  const [sessionRecoveryAttempt, setSessionRecoveryAttempt] = useState(0);
  const recoveryBusy = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    
    let cancelled = false;
    const finishRecovery = () => {
      if (cancelled) return;
      setSessionRecoveryPending(false);
      setLoading(false);
    };
    const initializeSession = async () => {
      recoveryBusy.current = true;
      let storedToken = window.localStorage.getItem('smartduka:token');
      const storedShop = window.localStorage.getItem('smartduka:shop');
      const storedDemoMode = window.localStorage.getItem(DEMO_MODE_KEY);
      
      if (storedToken) {
        try {
          // Validate session integrity
          const integrity = validateSessionIntegrity();
          if (!integrity.valid) {
            console.warn('Session integrity check failed:', integrity.reason);
            clearSession();
            finishRecovery();
            return;
          }
          
          let decoded = decodeWorkspaceClaims(storedToken);
          
          // Check if token is expired
          const isExpired = decoded.exp && Date.now() >= decoded.exp * 1000;
          if (isExpired) {
            const lastActivity=window.localStorage.getItem('smartduka:lastActivity');
            if(!canAttemptSessionRecovery(decoded,lastActivity,Date.now())){
              clearSession();finishRecovery();return;
            }
            const renewed=await refreshAuthToken();
            if (cancelled) return;
            // A temporary failure is not proof of revocation. Keep the workspace
            // blocked until a fresh token for the same server session is available.
            const current=window.localStorage.getItem('smartduka:token');
            if (!renewed || current!==renewed.accessToken) {
              let currentClaims=null;
              try { if(current && current!==storedToken) currentClaims=decodeWorkspaceClaims(current); } catch { /* malformed replacement cannot resume */ }
              const disposition=classifySessionRecovery(storedToken,current,decoded,currentClaims,Date.now());
              if (disposition==='retry') {
                setSessionRecoveryPending(true);
                return;
              }
              if (disposition!=='resume' || !current) {finishRecovery();return;}
              storedToken=current;
            } else {
              storedToken=renewed.accessToken;
            }
            decoded=decodeWorkspaceClaims(storedToken);
          }
          
          setUser(decoded);
          setToken(storedToken);
          
          syncWorkspaceRoutingCookie(storedToken);

          // Initialize activity tracking, status manager, and hot data
          activityTracker.setToken(storedToken, decoded.role);
          statusManager.initialize(storedToken, decoded.sub, decoded.shopId);
          hotDataManager.initialize(storedToken);
          
          if (storedShop) {
            const parsedShop = JSON.parse(storedShop);
            if (parsedShop) {
              setShop(parsedShop);
              // Restore demo mode only if shop is still pending
              if (storedDemoMode === 'true' && parsedShop.status === 'pending') {
                setIsDemoMode(true);
              }
            }
          }
          
          // Check if token should be refreshed (less than 5 minutes remaining)
          if (shouldRefreshToken(storedToken)) {
            const refreshResult = await refreshAuthToken();
            if (cancelled) return;
            if (refreshResult && window.localStorage.getItem('smartduka:token')===refreshResult.accessToken) {
              setToken(refreshResult.accessToken);
              const newDecoded = decodeWorkspaceClaims(refreshResult.accessToken);
              setUser(newDecoded);
              // Update status manager with new token
              statusManager.updateToken(refreshResult.accessToken);
            }
          }
        } catch (err) {
          if (cancelled) return;
          console.error('Session initialization error:', err);
          clearSession();
        }
      }
      finishRecovery();
    };
    
    void initializeSession().finally(() => { if(!cancelled) recoveryBusy.current=false; });
    return () => { cancelled = true; recoveryBusy.current=false; };
  }, [sessionRecoveryAttempt]);

  // Mobile browsers suspend timers while backgrounded. Retry only while a
  // previous credential is present and let the server decide whether it lives.
  useEffect(() => {
    if (!sessionRecoveryPending) return;
    const retry = () => { if (!recoveryBusy.current && navigator.onLine !== false && document.visibilityState === 'visible') setSessionRecoveryAttempt(n => n+1); };
    const timer = window.setInterval(retry, 10000);
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', retry);
    return () => { window.clearInterval(timer); window.removeEventListener('online',retry); document.removeEventListener('visibilitychange',retry); };
  }, [sessionRecoveryPending, sessionRecoveryAttempt]);

  // Proactive token refresh - check every 2 minutes for 15-minute tokens
  useEffect(() => {
    if (!token) return;

    const checkAndRefresh = async () => {
      if (document.visibilityState === 'hidden') return;
      if (shouldRefreshToken(token)) {
        console.log('[Auth] Token expiring soon, refreshing...');
        const refreshResult = await refreshAuthToken();
        if (refreshResult && window.localStorage.getItem('smartduka:token')===refreshResult.accessToken) {
          setToken(refreshResult.accessToken);
          const newDecoded = decodeWorkspaceClaims(refreshResult.accessToken);
          setUser(newDecoded);
          // Update status manager with new token
          statusManager.updateToken(refreshResult.accessToken);
          console.log('[Auth] Token refreshed successfully');
        } else {
          console.warn('[Auth] Token refresh failed');
        }
      }
    };

    // Check every 2 minutes
    const interval = setInterval(checkAndRefresh, 2 * 60 * 1000);
    
    window.addEventListener('online',checkAndRefresh);
    window.addEventListener('pageshow',checkAndRefresh);
    document.addEventListener('visibilitychange',checkAndRefresh);
    return () => {clearInterval(interval);window.removeEventListener('online',checkAndRefresh);window.removeEventListener('pageshow',checkAndRefresh);document.removeEventListener('visibilitychange',checkAndRefresh);};
  }, [token]);

  // Listen for token-refreshed events from session expiry warning component
  useEffect(() => {
    const handleTokenRefreshed = (event: CustomEvent<{ accessToken: string; csrfToken: string }>) => {
      const { accessToken } = event.detail;
      if (accessToken && window.localStorage.getItem('smartduka:token')===accessToken) {
        console.log('[Auth] Token refreshed via session extension');
        setToken(accessToken);
        try {
          const newDecoded = decodeWorkspaceClaims(accessToken);
          setUser(newDecoded);
          // Update status manager with new token
          statusManager.updateToken(accessToken);
          // Update activity tracker
          activityTracker.setToken(accessToken, newDecoded.role);
          // Update hot data manager with new token
          hotDataManager.updateToken(accessToken);
        } catch (err) {
          console.error('[Auth] Failed to decode refreshed token:', err);
        }
      }
    };

    window.addEventListener('token-refreshed', handleTokenRefreshed as EventListener);
    return () => {
      window.removeEventListener('token-refreshed', handleTokenRefreshed as EventListener);
    };
  }, []);

  // Other tabs may renew or sign out. Never adopt another user's workspace.
  useEffect(()=>{
    if(!token)return;
    const onStorage=(event:StorageEvent)=>{
      if(event.key!=='smartduka:token'&&event.key!==null)return;
      const current=window.localStorage.getItem('smartduka:token');
      if(current===token)return;
      if(current&&sameRenewedSession(decodeWorkspaceClaims(token),decodeWorkspaceClaims(current),Date.now())){
        const decoded=decodeWorkspaceClaims(current);
        setToken(current);setUser(decoded);
        statusManager.updateToken(current);activityTracker.setToken(current,decoded.role);hotDataManager.updateToken(current);
      }else{
        setToken(null);setUser(null);setShop(null);setIsDemoMode(false);
        statusManager.cleanup();hotDataManager.cleanup();
        window.location.replace('/login');
      }
    };
    const safe=(event:StorageEvent)=>{try{onStorage(event);}catch{setToken(null);setUser(null);setShop(null);window.location.replace('/login');}};
    window.addEventListener('storage',safe);
    return()=>window.removeEventListener('storage',safe);
  },[token]);

  const login = async (email: string, password: string, role?: 'admin' | 'cashier' | 'super_admin', shopId?: string, personalDevice?: boolean) => {
    const res = await fetch(`${config.apiUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include', // Important: receive httpOnly cookies
      body: JSON.stringify({ 
        email, 
        password,
        role,
        shopId,
        deviceId: getDeviceId(),
        ...(personalDevice === true ? {personalDevice:true} : {}),
      }),
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    if (!res.ok) {
      throw new Error(data.message || 'Login failed');
    }

    // Handle email verification requirement (OTP)
    if (data.requiresEmailVerification) {
      const otpError = new Error('EMAIL_VERIFICATION_REQUIRED') as any;
      otpError.requiresEmailVerification = true;
      otpError.email = data.email;
      otpError.userName = data.userName;
      otpError.shopName = data.shopName;
      throw otpError;
    }

    const { tokens, user: userData, shop: shopData } = data;
    
    // Get access token from response (also set as httpOnly cookie by server)
    const authToken = tokens?.accessToken;
    if (!authToken) throw new Error('No token received');
    
    const decoded = decodeWorkspaceClaims(authToken);
    setUser(decoded);
    setToken(authToken);
    setShop(shopData);
    
    // Use secure session storage - include refresh token for cross-origin fallback
    storeToken(authToken, tokens?.sessionId, tokens?.expiresIn, tokens?.refreshToken);
    storeShop(shopData);
    storeUser(userData);
    resetRefreshAttempts(); // Reset refresh counter on successful login
    
    // Store CSRF token for future requests
    if (tokens?.csrfToken) {
      storeCsrfToken(tokens.csrfToken);
    }
    
    // Record shop login for device memory (with role)
    if (shopData) {
      recordShopLogin(
        { id: shopData.id, name: shopData.name },
        { email: userData.email, name: userData.name, role: decoded.role }
      );
    }
    
    // Initialize activity tracking, status manager, and hot data
    activityTracker.setToken(authToken, decoded.role);
    statusManager.initialize(authToken, decoded.sub, decoded.shopId);
    hotDataManager.initialize(authToken);
    
    // Track login activity
    await activityTracker.track('login', { email: userData.email });
  };

  // Both verification methods establish the same browser session before
  // routing. The API cookie may be scoped to a different origin.
  const finishRegistration = async (path: string, body: object): Promise<RegistrationDestination> => {
    const res = await fetch(`${config.apiUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25000),
    }).catch(() => { throw new RegistrationResultError('unconfirmed'); });
    if (!res.ok) throw new RegistrationResultError(res.status >= 500 || res.status === 408 || res.status === 409 ? 'unconfirmed' : 'rejected');
    try {
      const { tokens, user: userData, shop: shopInfo } = await res.json();
      const accessToken = tokens?.accessToken;
      if (typeof accessToken !== 'string') return '/login';
      const decoded = decodeWorkspaceClaims(accessToken);
      const destination = registrationDestination(decoded.role, decoded.shopId, shopInfo);
      if (destination === '/login') return destination;

      storeToken(accessToken, tokens.sessionId, tokens.expiresIn, tokens.refreshToken);
      storeShop(shopInfo);
      storeUser(userData);
      resetRefreshAttempts();
      if (tokens.csrfToken) storeCsrfToken(tokens.csrfToken);
      syncWorkspaceRoutingCookie(accessToken);
      setUser(decoded);
      setToken(accessToken);
      setShop(shopInfo);
      return destination;
    } catch {
      // The server reported success. Never ask the owner to create it again.
      return '/login';
    }
  };

  const registerShop = async (shopData: any, adminData: any) => {
    // Normalize optional fields before sending
    const normalizedShop = { ...shopData } as any;
    if (typeof normalizedShop.kraPin === 'string') {
      const v = normalizedShop.kraPin.trim();
      if (!v) {
        delete normalizedShop.kraPin; // omit empty
      } else {
        normalizedShop.kraPin = v.toUpperCase();
      }
    }
    
    // Remove confirmPassword - it's only for frontend validation
    const { confirmPassword, ...adminPayload } = adminData;
    
    return finishRegistration('/auth/register-shop', { shop: normalizedShop, admin: adminPayload });
  };

  const logout = async () => {
    // Initiate revocation before clearing the session; the helper clears local
    // credentials synchronously so an in-flight refresh cannot restore them.
    const revocation=signOutCurrentSession();
    setUser(null);setShop(null);setToken(null);setIsDemoMode(false);
    // Track logout activity
    activityTracker.track('logout', {});
    
    // Cleanup status manager
    statusManager.cleanup();
    
    // CASHIER-P0 F-09: clear session-bound local data but PRESERVE unsynced
    // offline orders. The previous behaviour (clearAllLocalData) destroyed
    // queued sales that had never reached the server — permanent revenue
    // loss on logout or inactivity logout. Pending orders are shopId-keyed
    // (tenant-isolated) and idempotency-keyed (no duplicate on replay), so
    // preserving them is safe; the POS syncs them after re-login.
    // Products/metadata caches are cleared (re-fetchable).
    try {
      await clearSessionDataPreservingPendingOrders();
    } catch (err) {
      console.warn('Failed to clear local data on logout:', err);
    }
    
    // Clear all cached data (dashboard, POS, user data)
    try {
      clearAllCache();
    } catch (err) {
      console.warn('Failed to clear cache on logout:', err);
    }
    
    // Cleanup hot data manager
    try {
      hotDataManager.cleanup();
    } catch (err) {
      console.warn('Failed to cleanup hot data on logout:', err);
    }

    // Clear subscription cache specifically
    try {
      window.localStorage.removeItem('smartduka:cache:subscription');
      window.localStorage.removeItem('smartduka:cache:plans');
      window.localStorage.removeItem('smartduka:cache:invoices');
      window.localStorage.removeItem('smartduka:cache:pending_invoices');
    } catch (err) {
      console.warn('Failed to clear subscription cache:', err);
    }
    
    // Clear state immediately
    setUser(null);
    setShop(null);
    setToken(null);
    setIsDemoMode(false);
    
    // Use secure session clear (handles localStorage, cookie, and session meta)
    clearSession();
    window.localStorage.removeItem(DEMO_MODE_KEY);

    // Clear auth cookie explicitly
    document.cookie = 'smartduka_token=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
    
    // Force reload to clear any in-memory state and ensure clean redirect
    // Use replace to prevent back button returning to protected page
    const revoked=await revocation;
    window.location.replace(revoked?'/login':'/login?reason=local-signout');
  };

  // Demo mode functions
  const enterDemoMode = (forceShop?: Shop) => {
    const targetShop = forceShop || shop;
    if (targetShop?.status === 'pending') {
      setIsDemoMode(true);
      window.localStorage.setItem(DEMO_MODE_KEY, 'true');
    }
  };

  const exitDemoMode = () => {
    setIsDemoMode(false);
    window.localStorage.removeItem(DEMO_MODE_KEY);
  };

  // Check if shop is pending verification
  const isShopPending = shop?.status === 'pending';

  const hasRole = (role: 'admin' | 'cashier' | 'super_admin'): boolean => {
    return user?.role === role;
  };

  const isAdmin = (): boolean => {
    return user?.role === 'admin';
  };

  const isCashier = (): boolean => {
    return user?.role === 'cashier';
  };

  const isSuperAdmin = (): boolean => {
    return user?.role === 'super_admin';
  };

  const loginWithPin = async (pin: string, shopId: string) => {
    const res = await fetch(`${config.apiUrl}/auth/login-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ pin, shopId }),
    });

    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    if (!res.ok) {
      throw new Error(data.message || 'Invalid PIN or Shop ID');
    }
    const { tokens, user: userData, shop: shopInfo } = data;

    const authToken = tokens?.accessToken;
    if (!authToken) throw new Error('No token received');

    const decoded = decodeWorkspaceClaims(authToken);
    setUser(decoded);
    setToken(authToken);
    setShop(shopInfo);

    // Include refresh token for cross-origin fallback
    storeToken(authToken, tokens?.sessionId, tokens?.expiresIn, tokens?.refreshToken);
    storeShop(shopInfo);
    storeUser(userData);
    resetRefreshAttempts(); // Reset refresh counter on successful login
    
    if (tokens?.csrfToken) {
      storeCsrfToken(tokens.csrfToken);
    }

    // Initialize activity tracking and status manager
    activityTracker.setToken(authToken, decoded.role);
    statusManager.initialize(authToken, decoded.sub, decoded.shopId);

    // Track login activity
    await activityTracker.track('login_pin', { method: 'PIN' });
  };

  // Google OAuth login - redirects to backend which handles Google OAuth flow
  const loginWithGoogle = () => {
    window.location.href = `${config.apiUrl}/auth/google`;
  };

  // Register shop with Google profile (for new users coming from Google OAuth)
  const registerShopWithGoogle = (onboardingProof: string, shopData: any) =>
    finishRegistration('/auth/register-shop-google', { onboardingProof, shop: shopData });

  const setAuthFromTokens = (
    tokens: { accessToken: string; refreshToken?: string; csrfToken?: string; sessionId?: string; expiresIn?: number },
    userData: any,
    shopData: any
  ) => {
    const authToken = tokens.accessToken;
    if (!authToken) return;

    const decoded = decodeWorkspaceClaims(authToken);
    setUser(decoded);
    setToken(authToken);
    
    const shopInfo: Shop = {
      id: shopData?.id || decoded.shopId,
      name: shopData?.name || 'Shop',
      status: shopData?.status || 'active',
      currency: shopData?.currency || 'KES',
    };
    setShop(shopInfo);

    // Store tokens including refresh token fallback for cross-origin scenarios
    storeToken(authToken, tokens.sessionId, tokens.expiresIn, tokens.refreshToken);
    storeShop(shopInfo);
    storeUser(userData);
    resetRefreshAttempts(); // Reset refresh counter on successful login
    
    if (tokens.csrfToken) {
      storeCsrfToken(tokens.csrfToken);
    }

    // Initialize activity tracking and status manager
    activityTracker.setToken(authToken, decoded.role);
    statusManager.initialize(authToken, decoded.sub, decoded.shopId);
  };

  const isAuthenticated = !!user && !!token;

  /**
   * Refresh shop data from the server
   * Useful after verification, subscription changes, etc.
   */
  const refreshShop = async (): Promise<Shop | null> => {
    if (!token || !shop?.id) return null;
    
    try {
      const res = await fetch(`${config.apiUrl}/shops/my-shop`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      });

      if (res.ok) {
        const text = await res.text();
        if (!text) return shop; // Return current shop if empty response
        const updatedShop = JSON.parse(text);
        const newShop: Shop = {
          id: updatedShop._id || updatedShop.id,
          name: updatedShop.name,
          status: updatedShop.status,
          email: updatedShop.email,
          rejectionReason: updatedShop.rejectionReason,
          currency: updatedShop.currency || 'KES',
        };
        
        setShop(newShop);
        window.localStorage.setItem('smartduka:shop', JSON.stringify(newShop));
        
        // Exit demo mode if shop is now active
        if (newShop.status === 'active' && isDemoMode) {
          setIsDemoMode(false);
          window.localStorage.removeItem(DEMO_MODE_KEY);
        }
        
        return newShop;
      }
      return null;
    } catch (err) {
      console.error('Failed to refresh shop:', err);
      return null;
    }
  };

  /**
   * Update shop data locally (for optimistic updates)
   */
  const updateShop = (shopData: Partial<Shop>) => {
    if (!shop) return;
    
    const updatedShop = { ...shop, ...shopData };
    setShop(updatedShop);
    window.localStorage.setItem('smartduka:shop', JSON.stringify(updatedShop));
  };

  return (
    <AuthContext.Provider value={{ 
      user, 
      shop, 
      token, 
      loading, 
      isAuthenticated,
      isDemoMode,
      isShopPending: isShopPending || false,
      login, 
      loginWithPin,
      loginWithGoogle,
      registerShopWithGoogle,
      setAuthFromTokens,
      logout, 
      registerShop,
      enterDemoMode,
      exitDemoMode,
      hasRole,
      isAdmin,
      isCashier,
      isSuperAdmin,
      refreshShop,
      updateShop,
    }}>
      {sessionRecoveryPending ? (
        <main className="flex min-h-screen items-center justify-center p-6" aria-busy="true">
          <div className="w-full max-w-sm space-y-4 text-center">
            <h1 className="text-xl font-semibold">Restoring your workspace</h1>
            <p role="status" className="text-sm text-muted-foreground">Your session could not be refreshed yet. Reconnect or retry to securely resume.</p>
            <button type="button" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground" onClick={() => { if(!recoveryBusy.current) setSessionRecoveryAttempt(n => n+1); }}>Retry connection</button>
            <button type="button" className="block w-full text-sm underline" onClick={async () => { const revoked=await signOutCurrentSession(); window.location.replace(revoked?'/login':'/login?reason=local-signout'); }}>Sign out</button>
          </div>
        </main>
      ) : children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
}
