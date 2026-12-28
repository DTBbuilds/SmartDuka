import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Response, Request } from 'express';
import { PERSONAL_REFRESH_COOKIE } from '../persistent-session-policy';

/**
 * Secure Cookie Service
 * Handles httpOnly cookie management for tokens
 */
@Injectable()
export class CookieService {
  private readonly isProduction: boolean;
  private readonly cookieDomain: string | undefined;
  private readonly isCrossOrigin: boolean;

  // Cookie names
  static readonly ACCESS_TOKEN_COOKIE = 'smartduka_access';
  static readonly REFRESH_TOKEN_COOKIE = 'smartduka_refresh';
  static readonly CSRF_TOKEN_COOKIE = 'smartduka_csrf';
  static readonly OAUTH_BIND_COOKIE = 'oauth_bind';

  // Cookie expiry times
  private readonly ACCESS_TOKEN_MAX_AGE = 30 * 60 * 1000; // 30 minutes
  private readonly REFRESH_TOKEN_MAX_AGE = 30 * 24 * 60 * 60 * 1000; // 30 days

  constructor(private readonly configService: ConfigService) {
    this.isProduction = configService.get('NODE_ENV') === 'production';
    this.cookieDomain = this.isProduction 
      ? configService.get('COOKIE_DOMAIN') 
      : undefined;
    // In production with no shared domain, we need sameSite=none + secure
    // In development, we use sameSite=lax which works for same-site (localhost)
    this.isCrossOrigin = this.isProduction && !this.cookieDomain;
  }

  /**
   * Set access token as httpOnly cookie
   */
  setAccessTokenCookie(res: Response, token: string): void {
    res.cookie(CookieService.ACCESS_TOKEN_COOKIE, token, {
      httpOnly: true,
      secure: this.isProduction,
      // In dev: 'lax' works for localhost cross-port requests
      // In prod with cross-origin: 'none' + secure required
      sameSite: this.isCrossOrigin ? 'none' : 'lax',
      maxAge: this.ACCESS_TOKEN_MAX_AGE,
      path: '/',
      domain: this.cookieDomain,
    });
  }

  /**
   * Set refresh token as httpOnly cookie
   * In development, use root path for cross-port compatibility
   * In production, restrict to auth endpoints
   */
  setRefreshTokenCookie(res: Response, token: string): void {
    res.cookie(CookieService.REFRESH_TOKEN_COOKIE, token, {
      httpOnly: true,
      secure: this.isProduction,
      // IMPORTANT: In development, use 'lax' not 'strict'
      // 'strict' blocks cookies on cross-origin requests even on localhost
      // 'lax' allows cookies for same-site navigation and top-level GET
      // In prod with cross-origin: 'none' + secure required
      sameSite: this.isCrossOrigin ? 'none' : 'lax',
      maxAge: this.REFRESH_TOKEN_MAX_AGE,
      // In development, use root path for cross-port cookie sharing
      // In production, restrict to auth endpoints for security
      path: this.isProduction ? '/api/v1/auth' : '/',
      domain: this.cookieDomain,
    });
  }

  /**
   * Set CSRF token cookie (readable by JavaScript for inclusion in headers)
   */
  setCsrfTokenCookie(res: Response, token: string): void {
    res.cookie(CookieService.CSRF_TOKEN_COOKIE, token, {
      httpOnly: false, // Must be readable by JavaScript
      secure: this.isProduction,
      sameSite: this.isCrossOrigin ? 'none' : 'lax',
      maxAge: this.ACCESS_TOKEN_MAX_AGE,
      path: '/',
      domain: this.cookieDomain,
    });
  }

  /**
   * OAUTH-COOKIE-FIX1: browser-binding cookie for the OAuth ticket
   * handoff (the exchange must come from the same browser that received
   * the OAuth redirect). HttpOnly + short-lived; the nonce is validated
   * server-side against the hashed ticket payload.
   *
   * Cross-origin deployment (API on a different site than the frontend):
   * SameSite=None + Secure is required or the browser drops the cookie —
   * but third-party-cookie-blocking browsers (Safari ITP, Brave, Chrome
   * incognito) will still not SEND it. Same-site deployment (API under
   * the frontend's registrable domain, COOKIE_DOMAIN set): SameSite=Lax
   * is sent by every browser and is strictly safer.
   */
  setOAuthBindingCookie(res: Response, nonce: string, maxAge = 120_000): void {
    res.cookie(CookieService.OAUTH_BIND_COOKIE, nonce, {
      httpOnly: true,
      secure: this.isProduction,
      sameSite: this.isCrossOrigin ? 'none' : 'lax',
      maxAge,
      path: '/',
      domain: this.cookieDomain,
    });
  }

  /**
   * Set all auth cookies at once
   */
  setAuthCookies(
    res: Response,
    accessToken: string,
    refreshToken: string,
    csrfToken: string,
    personalRefreshSeconds?: number,
  ): void {
    this.setAccessTokenCookie(res, accessToken);
    if (personalRefreshSeconds !== undefined) {
      res.cookie(PERSONAL_REFRESH_COOKIE,refreshToken,{httpOnly:true,secure:true,sameSite:'strict',path:'/api/v1/auth',maxAge:Math.min(this.REFRESH_TOKEN_MAX_AGE,Math.max(0,personalRefreshSeconds*1000))});
      res.clearCookie(CookieService.REFRESH_TOKEN_COOKIE,{httpOnly:true,secure:this.isProduction,sameSite:this.isCrossOrigin?'none':'lax',path:this.isProduction?'/api/v1/auth':'/',domain:this.cookieDomain});
    } else {
      this.setRefreshTokenCookie(res, refreshToken);
    }
    this.setCsrfTokenCookie(res, csrfToken);
  }

  clearPersonalRefreshCookie(res: Response): void {
    res.clearCookie(PERSONAL_REFRESH_COOKIE,{httpOnly:true,secure:true,sameSite:'strict',path:'/api/v1/auth'});
  }

  /**
   * Clear all auth cookies
   */
  clearAuthCookies(res: Response): void {
    const clearOptions: {
      httpOnly: boolean;
      secure: boolean;
      sameSite: 'none' | 'lax' | 'strict';
      path: string;
      domain: string | undefined;
    } = {
      httpOnly: true,
      secure: this.isProduction,
      sameSite: this.isCrossOrigin ? 'none' : 'lax',
      path: '/',
      domain: this.cookieDomain,
    };

    this.clearPersonalRefreshCookie(res);
    res.clearCookie(CookieService.ACCESS_TOKEN_COOKIE, clearOptions);
    res.clearCookie(CookieService.REFRESH_TOKEN_COOKIE, {
      ...clearOptions,
      sameSite: (this.isCrossOrigin ? 'none' : 'lax') as 'none' | 'lax',
      path: this.isProduction ? '/api/v1/auth' : '/',
    });
    res.clearCookie(CookieService.CSRF_TOKEN_COOKIE, {
      ...clearOptions,
      httpOnly: false,
    });
  }

  /**
   * Get access token from cookie
   */
  getAccessToken(req: Request): string | undefined {
    return req.cookies?.[CookieService.ACCESS_TOKEN_COOKIE];
  }

  /**
   * Get refresh token from cookie
   */
  getRefreshToken(req: Request): string | undefined {
    return req.cookies?.[CookieService.REFRESH_TOKEN_COOKIE];
  }

  /**
   * Get CSRF token from cookie
   */
  getCsrfToken(req: Request): string | undefined {
    return req.cookies?.[CookieService.CSRF_TOKEN_COOKIE];
  }

  /**
   * Validate CSRF token from header matches cookie
   */
  validateCsrfToken(req: Request): boolean {
    const cookieToken = this.getCsrfToken(req);
    const headerToken = req.headers['x-csrf-token'] as string;
    
    if (!cookieToken || !headerToken) {
      return false;
    }
    
    return cookieToken === headerToken;
  }
}
