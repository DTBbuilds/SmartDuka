'use client';

import { config } from './config';
import { sameRenewedSession, isPersonalSessionClaim } from './retail-session-policy';
import { getDeviceId, getDeviceFingerprint } from './device-memory';

/**
 * Secure Session Manager
 * Handles token storage, validation, and security measures
 * 
 * SECURITY NOTES:
 * - Access tokens are stored in httpOnly cookies (set by server) - NOT accessible by JS
 * - We also store in localStorage for client-side token expiry checks
 * - CSRF tokens are stored in regular cookies (readable by JS)
 * - Legacy cross-origin deployments also store a refresh-token fallback in localStorage.
 *   Remove that fallback after same-site cookie-only authentication is verified.
 */

const TOKEN_KEY = 'smartduka:token';
const SHOP_KEY = 'smartduka:shop';
const USER_KEY = 'smartduka:user';
const SESSION_META_KEY = 'smartduka:session_meta';
const CSRF_TOKEN_KEY = 'smartduka:csrf';
const REFRESH_TOKEN_KEY = 'smartduka:refresh_fallback'; // Fallback for cross-origin issues

export interface SessionMeta {
  createdAt: number;
  lastActivityAt: number;
  deviceId: string;
  deviceFingerprint: string;
  ipHash?: string;
  refreshCount: number;
  sessionId?: string;
  expiresAt?: number;
}

/**
 * Store auth tokens securely
 * Access token stored in localStorage for client-side expiry checks
 * httpOnly cookies are set by the server - we don't set them here
 */
export function storeToken(token: string, sessionId?: string, expiresIn?: number, refreshToken?: string): void {
  if (typeof window === 'undefined') return;
  
  // Store access token in localStorage for client-side access
  // The actual secure token is in httpOnly cookie set by server
  // Publish the access token only after its refresh credential and metadata.
  // The storage event is used by other tabs to observe a coherent session.
  
  const previousToken=getToken();
  const sameSession=!!previousToken&&sameRenewedSession(parseToken(previousToken),parseToken(token),Date.now());
  if(!sameSession)localStorage.setItem('smartduka:lastActivity',String(Date.now()));
  // Store refresh token as fallback for cross-origin cookie issues
  // This is less secure but necessary when cookies don't work
  if (isPersonalSessionClaim(parseToken(token))) {
    localStorage.removeItem(REFRESH_TOKEN_KEY);
  } else if (refreshToken) {
    localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
  } else if(!sameSession) {
    localStorage.removeItem(REFRESH_TOKEN_KEY);
  }
  
  // Store session metadata
  const meta: SessionMeta = {
    createdAt: Date.now(),
    lastActivityAt: Date.now(),
    deviceId: getDeviceId(),
    deviceFingerprint: getDeviceFingerprint(),
    refreshCount: 0,
    sessionId,
    expiresAt: expiresIn ? Date.now() + (expiresIn * 1000) : undefined,
  };
  localStorage.setItem(SESSION_META_KEY, JSON.stringify(meta));
  localStorage.setItem(TOKEN_KEY, token);
  // Every successful sign-in or renewal must establish the first-party route marker.
  syncWorkspaceRoutingCookie(token);
}

/** First-party route marker used by the Next.js proxy. The API continues
 * to verify the session and authorize every protected request. */
export function syncWorkspaceRoutingCookie(accessToken: string): void {
  if (typeof window === 'undefined') return;
  const cookieFlags = [
    `smartduka_token=${accessToken}`, 'path=/', `max-age=${7 * 24 * 60 * 60}`, 'SameSite=Lax',
  ];
  if (window.location.protocol === 'https:') cookieFlags.push('Secure');
  document.cookie = cookieFlags.join('; ');
}

/**
 * Store CSRF token (readable by JS for inclusion in headers)
 */
export function storeCsrfToken(csrfToken: string): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(CSRF_TOKEN_KEY, csrfToken);
}

/**
 * Get CSRF token for API requests
 */
export function getCsrfToken(): string | null {
  if (typeof window === 'undefined') return null;
  
  // Try localStorage first
  const stored = localStorage.getItem(CSRF_TOKEN_KEY);
  if (stored) return stored;
  
  // Fallback to cookie
  const cookies = document.cookie.split(';');
  for (const cookie of cookies) {
    const [name, value] = cookie.trim().split('=');
    if (name === 'smartduka_csrf') {
      return value;
    }
  }
  return null;
}

/**
 * Get stored token
 */
export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(TOKEN_KEY);
}

/**
 * Store user data
 */
export function storeUser(user: any): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

/**
 * Get stored user
 */
export function getUser(): any | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = localStorage.getItem(USER_KEY);
    return stored ? JSON.parse(stored) : null;
  } catch {
    return null;
  }
}

/**
 * Store shop data
 */
export function storeShop(shop: any): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(SHOP_KEY, JSON.stringify(shop));
}

/**
 * Get stored shop
 */
export function getShop(): any | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = localStorage.getItem(SHOP_KEY);
    return stored ? JSON.parse(stored) : null;
  } catch {
    return null;
  }
}

/**
 * Update last activity timestamp
 */
export function updateActivity(): void {
  if (typeof window === 'undefined') return;
  
  try {
    const stored = localStorage.getItem(SESSION_META_KEY);
    if (stored) {
      const meta: SessionMeta = JSON.parse(stored);
      meta.lastActivityAt = Date.now();
      localStorage.setItem(SESSION_META_KEY, JSON.stringify(meta));
    }
  } catch {
    // Ignore errors
  }
}

/**
 * Get session metadata
 */
export function getSessionMeta(): SessionMeta | null {
  if (typeof window === 'undefined') return null;
  
  try {
    const stored = localStorage.getItem(SESSION_META_KEY);
    return stored ? JSON.parse(stored) : null;
  } catch {
    return null;
  }
}

/**
 * Validate session integrity
 * Checks if session appears to be from the same device
 */
export function validateSessionIntegrity(): { valid: boolean; reason?: string } {
  const meta = getSessionMeta();
  if (!meta) {
    return { valid: true }; // No meta means new session
  }
  
  const currentFingerprint = getDeviceFingerprint();
  const currentDeviceId = getDeviceId();
  
  // Check device ID matches
  if (meta.deviceId !== currentDeviceId) {
    return { valid: false, reason: 'device_mismatch' };
  }
  
  // Check fingerprint (allow some variance for browser updates)
  // For now, we just log if different but don't invalidate
  if (meta.deviceFingerprint !== currentFingerprint) {
    console.warn('Device fingerprint changed - possible browser update or suspicious activity');
  }
  
  return { valid: true };
}

/**
 * Parse JWT token payload
 */
export function parseToken(token: string): any | null {
  try {
    const payload = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')), c=>c.charCodeAt(0))));
    return payload;
  } catch {
    return null;
  }
}

/**
 * Check if token is expired
 */
export function isTokenExpired(token: string): boolean {
  const payload = parseToken(token);
  if (!payload?.exp) return true;
  return Date.now() >= payload.exp * 1000;
}

/**
 * Get time until token expires (in seconds)
 */
export function getTokenExpiryTime(token: string): number | null {
  const payload = parseToken(token);
  if (!payload?.exp) return null;
  return Math.max(0, Math.floor((payload.exp * 1000 - Date.now()) / 1000));
}

/**
 * Check if token should be refreshed
 * With 15-minute access tokens, refresh when less than 5 minutes remaining
 * This gives buffer time for the refresh request
 */
export function shouldRefreshToken(token: string): boolean {
  const expiryTime = getTokenExpiryTime(token);
  if (expiryTime === null) return true;
  return expiryTime < 300; // Less than 5 minutes (300 seconds)
}

/**
 * Check if token is about to expire (less than 2 minutes)
 * Used for urgent refresh before API calls
 */
export function isTokenAboutToExpire(token: string): boolean {
  const expiryTime = getTokenExpiryTime(token);
  if (expiryTime === null) return true;
  return expiryTime < 120; // Less than 2 minutes
}

// Single-flight refresh prevents multiple same-tab consumers from racing token rotation.
// Web Locks serialize cooperating tabs; the server fences all refresh requests.
let refreshAttempts=0;
let lastRefreshAttempt=0;
const REFRESH_COOLDOWN_MS=5000;
let refreshInFlight:Promise<{accessToken:string;csrfToken:string}|null>|null=null;

export function refreshToken():Promise<{accessToken:string;csrfToken:string}|null>{
 if(refreshInFlight)return refreshInFlight;
 const source=getToken();
 if(!source||typeof window==='undefined'||navigator.onLine===false)return Promise.resolve(null);
 const now=Date.now();
 const cooldown=Math.min(60000,REFRESH_COOLDOWN_MS*Math.max(1,refreshAttempts));
 if(now-lastRefreshAttempt<cooldown)return Promise.resolve(null);
 lastRefreshAttempt=now;refreshAttempts=Math.min(12,refreshAttempts+1);
 const run=async()=>{
  const latest=getToken();
  if(latest!==source){
   // Reuse a renewal from another tab, never a different account/session.
   return latest&&sameRenewedSession(parseToken(source),parseToken(latest),Date.now())
    ? {accessToken:latest,csrfToken:getCsrfToken()||''}:null;
  }
  return performRefresh(source);
 };
 const task=navigator.locks
  ? navigator.locks.request('smartduka-session-renewal',{signal:AbortSignal.timeout(18000)},run)
  : run();
 refreshInFlight=(async()=>await task)().catch(()=>null).finally(()=>{refreshInFlight=null;});
 return refreshInFlight;
}
async function performRefresh(source:string):Promise<{accessToken:string;csrfToken:string}|null>{
 try{
  const csrfToken=getCsrfToken();
  const claims=parseToken(source);
  const personal=isPersonalSessionClaim(claims);
  const fallback=personal?null:localStorage.getItem(REFRESH_TOKEN_KEY);
  const response=await fetch(`${config.apiUrl}/auth/refresh`,{
   method:'POST',credentials:'include',signal:AbortSignal.timeout(12000),
   headers:{'Content-Type':'application/json',...(csrfToken?{'X-CSRF-Token':csrfToken}:{}),...(fallback?{Authorization:`Bearer ${fallback}`}:{})},
   body:JSON.stringify({deviceId:getDeviceId(),deviceFingerprint:getDeviceFingerprint(),...(personal?{personalSessionId:claims.sessionId}:{refreshToken:fallback||undefined})}),
  });
  // A logout, login, or another tab's token update must never be overwritten.
  if(getToken()!==source)return null;
  if(response.status===401){clearSession();resetRefreshAttempts();return null;}
  // A concurrent request may have consumed the old credential. Do not
  // erase the other tab's session merely because this request lost the race.
  if(response.status===409)return null;
  if(!response.ok)return null; // network/server/rate-limit failure is not revocation
  const data=await response.json(), next=data.tokens?.accessToken;
  if(getToken()!==source)return null;
  if(typeof next!=='string'||!sameRenewedSession(parseToken(source),parseToken(next),Date.now())||personal!==isPersonalSessionClaim(parseToken(next))){
   clearSession();return null;
  }
  const previousMeta=getSessionMeta();
  if(data.tokens.csrfToken)storeCsrfToken(data.tokens.csrfToken);
  storeToken(next,data.tokens.sessionId,data.tokens.expiresIn,data.tokens.refreshToken);
  syncWorkspaceRoutingCookie(next);
  const meta=getSessionMeta();
  if(meta&&previousMeta){meta.createdAt=previousMeta.createdAt;meta.lastActivityAt=previousMeta.lastActivityAt;meta.refreshCount=previousMeta.refreshCount+1;localStorage.setItem(SESSION_META_KEY,JSON.stringify(meta));}
  resetRefreshAttempts();
  return {accessToken:next,csrfToken:data.tokens.csrfToken};
 }catch{return null;}
}

/**
 * Reset refresh attempt counter (call after successful login)
 */
export function resetRefreshAttempts(): void {
  refreshAttempts = 0;
  lastRefreshAttempt = 0;
}

/**
 * Clear all session data
 */
export function clearSession(): void {
  if (typeof window === 'undefined') return;
  
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  localStorage.removeItem(SHOP_KEY);
  localStorage.removeItem(SESSION_META_KEY);
  localStorage.removeItem(CSRF_TOKEN_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
  localStorage.removeItem('smartduka:lastActivity');
  
  // Clear client-side cookies (httpOnly cookies cleared by server on logout)
  document.cookie = 'smartduka_token=; path=/; max-age=0';
  document.cookie = 'smartduka_csrf=; path=/; max-age=0';
}

/** Local sign-out is immediate; online revocation uses the existing authenticated endpoint.
 * A network failure is not proof of server revocation.
 */
export async function signOutCurrentSession():Promise<boolean>{
 const source=getToken(), csrf=getCsrfToken();
 const claims=source?parseToken(source):null;
 const personal=isPersonalSessionClaim(claims);
 const deviceId=personal?getDeviceId():null;
 clearSession();
 if(!source||typeof window==='undefined')return false;
 try{
  if(personal){
   const response=await fetch(`${config.apiUrl}/auth/personal-logout`,{method:'POST',credentials:'include',keepalive:true,signal:AbortSignal.timeout(5000),headers:{'Content-Type':'application/json'},body:JSON.stringify({deviceId,personalSessionId:claims.sessionId})});
   return response.ok;
  }
  const response=await fetch(`${config.apiUrl}/auth/logout`,{
   method:'POST',credentials:'include',keepalive:true,signal:AbortSignal.timeout(5000),
   headers:{Authorization:`Bearer ${source}`,...(csrf?{'X-CSRF-Token':csrf}:{})},
  });
  return response.ok;
 }catch{return false;}
}

/**
 * Check for suspicious session activity
 */
export function detectSuspiciousActivity(): { suspicious: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const meta = getSessionMeta();
  
  if (!meta) {
    return { suspicious: false, reasons: [] };
  }
  
  // Check for rapid refresh attempts (more than 10 in session)
  if (meta.refreshCount > 10) {
    reasons.push('excessive_refresh_attempts');
  }
  
  // Check for device fingerprint mismatch
  if (meta.deviceFingerprint !== getDeviceFingerprint()) {
    reasons.push('fingerprint_mismatch');
  }
  
  // Check for device ID mismatch
  if (meta.deviceId !== getDeviceId()) {
    reasons.push('device_id_mismatch');
  }
  
  return {
    suspicious: reasons.length > 0,
    reasons,
  };
}
